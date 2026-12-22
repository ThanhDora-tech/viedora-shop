import { db } from './backend';
import { Prisma } from './.runtime/generated/client';
import { WalletRepository } from './.runtime/wallet.repository';

type Tx = Prisma.TransactionClient;
const delayMs = 72 * 60 * 60 * 1000;
const totals = ['shopId','grossAmount','commissionRate','commissionFee','taxRate','taxWithheld','netSellerAmount'] as const;
class Inconsistent extends Error {}

export async function lockCredit(tx:Tx,shopId:string) {
  await tx.credit.upsert({where:{shopId},create:{shopId},update:{}});
  await tx.$queryRaw`SELECT id FROM "prisma_probe"."Credit" WHERE "shopId"=${shopId} FOR UPDATE`;
  const credit=await tx.credit.findUniqueOrThrow({where:{shopId}});
  const rows=await tx.creditTransaction.groupBy({by:['type'],where:{creditId:credit.id},_sum:{amount:true}});
  const actual=rows.reduce((sum,row)=>sum+(row.type==='CREDIT'?1:-1)*(row._sum.amount??0),0);
  if(credit.balance!==actual) throw new Inconsistent('credit-ledger');
  return credit;
}

async function paidOrder(tx:Tx,orderId:string) {
  const order=await tx.order.findUnique({where:{id:orderId,status:'COMPLETED',paymentStatus:'SUCCESS',deletedAt:null}});
  if(!order || !await tx.paymentAllocation.count({where:{
    orderId,paymentId:order.paymentId,amount:order.grandTotal,status:'SUCCESS',
    payment:{userId:order.userId,method:order.paymentMethod,deletedAt:null},
  }})) throw new Inconsistent('order-payment');
  return order;
}

// The outbox acknowledgement and all effects share one PostgreSQL transaction.
export async function postCompletion(orderId:string) {
  try {
    return await db().$transaction(async tx=>{
      const locked=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "prisma_probe"."OutboxEvent"
        WHERE "eventType"='ORDER_COMPLETED' AND "aggregateId"=${orderId} AND status='PENDING'
        FOR UPDATE SKIP LOCKED`;
      if(!locked.length) return false;
      const event=await tx.outboxEvent.findUniqueOrThrow({where:{id:locked[0].id}});
      const p=event.payload as any;
      const order=await paidOrder(tx,orderId);
      // r71 predated the reward-rate snapshot and used the application default of 10%.
      const rate=p.rewardRate??10;
      const at=new Date(p.completedAt);
      if(p.orderId!==orderId || p.shopId!==order.shopId || p.grossAmount!==order.itemTotal ||
        !Number.isFinite(at.getTime()) || at.getTime()!==order.updatedAt.getTime() ||
        ![rate,p.commissionRate,p.taxRate].every(x=>Number.isFinite(x)&&x>=0&&x<=100) ||
        p.commissionFee!==Math.floor(order.itemTotal*p.commissionRate/100) ||
        p.taxWithheld!==Math.floor(order.itemTotal*p.taxRate/100) ||
        p.netSellerAmount!==Math.max(0,order.itemTotal-p.taxWithheld-p.commissionFee)) throw new Inconsistent('snapshot');
      const amounts={orderId,shopId:order.shopId,grossAmount:order.itemTotal,commissionRate:p.commissionRate,
        commissionFee:p.commissionFee,taxRate:p.taxRate,taxWithheld:p.taxWithheld,netSellerAmount:p.netSellerAmount};
      const ledger=await tx.platformLedger.upsert({where:{orderId},create:amounts,update:{}});
      const settlement=await tx.sellerSettlement.upsert({where:{orderId},update:{},create:{...amounts,
        completedAt:at,availableAt:new Date(at.getTime()+delayMs)}});
      if(totals.some(k=>ledger[k]!==amounts[k]||settlement[k]!==amounts[k]) ||
          settlement.completedAt.getTime()!==at.getTime() || settlement.availableAt.getTime()!==at.getTime()+delayMs)
        throw new Inconsistent('settlement');
      const reward=Math.floor(order.itemTotal*rate/100);
      if(reward>0) {
        await tx.$queryRaw`SELECT id FROM "prisma_probe"."Wallet" WHERE "userId"=${order.userId} FOR UPDATE`;
        const existing=await tx.walletTransaction.findUnique({where:{userId_source_referenceId:{
          userId:order.userId,source:'ORDER_REWARD',referenceId:orderId}}});
        if(existing && (existing.type!=='CREDIT'||existing.amount!==reward)) throw new Inconsistent('reward');
        if(!existing) await new WalletRepository({$transaction:(fn:any)=>fn(tx)} as any).adjust({
          userId:order.userId,type:'CREDIT',source:'ORDER_REWARD',referenceId:orderId,amount:reward,description:'Thưởng đơn hàng đã giao',
        } as any);
      }
      const items=await tx.orderItem.findMany({where:{orderId},select:{productId:true,shopId:true}});
      if(!items.length||items.some(i=>i.shopId!==order.shopId)) throw new Inconsistent('items');
      for(const productId of [...new Set(items.map(item=>item.productId))].sort()) {
        await tx.$queryRaw`SELECT id FROM "prisma_probe"."Product" WHERE id=${productId} FOR UPDATE`;
        const sold=await tx.orderItem.aggregate({where:{productId,shopId:order.shopId,
          order:{status:'COMPLETED',paymentStatus:'SUCCESS',deletedAt:null}},_sum:{quantity:true}});
        await tx.product.update({where:{id:productId,shopId:order.shopId},data:{soldCount:sold._sum.quantity??0}});
      }
      await tx.outboxEvent.update({where:{id:event.id},data:{status:'PUBLISHED',publishedAt:new Date(),
        attemptCount:{increment:1},lastError:null}});
      return true;
    },{timeout:20000});
  } catch(error) {
    await db().outboxEvent.updateMany({where:{aggregateId:orderId,eventType:'ORDER_COMPLETED',status:'PENDING'},
      data:{attemptCount:{increment:1},lastError:error instanceof Inconsistent?'CHECK_LEDGER':'RETRY'}});
    throw error;
  }
}

// Time comes from the server. A controllable clock is only accepted on a loopback database.
export async function settleOrder(orderId:string,testNow?:Date) {
  if(testNow && new URL(process.env.VIEDORA_PORTAL_DATABASE_URL!).hostname!=='127.0.0.1') throw Error('test clock disabled');
  const now=testNow??new Date();
  try {
    return await db().$transaction(async tx=>{
      const rows=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "prisma_probe"."SellerSettlement"
        WHERE "orderId"=${orderId} AND status='PENDING' AND "availableAt"<=${now} FOR UPDATE SKIP LOCKED`;
      if(!rows.length) return false;
      const s=await tx.sellerSettlement.findUniqueOrThrow({where:{id:rows[0].id}});
      const ledger=await tx.platformLedger.findUnique({where:{orderId}});
      const order=await paidOrder(tx,orderId);
      if(!ledger || totals.some(k=>s[k]!==ledger[k]) || s.shopId!==order.shopId || s.grossAmount!==order.itemTotal ||
         s.completedAt.getTime()!==order.updatedAt.getTime() || s.availableAt.getTime()!==s.completedAt.getTime()+delayMs ||
         s.netSellerAmount!==Math.max(0,s.grossAmount-s.commissionFee-s.taxWithheld))
        throw new Inconsistent('settlement');
      const credit=await lockCredit(tx,s.shopId);
      const existing=await tx.creditTransaction.findUnique({where:{shopId_source_referenceId:{
        shopId:s.shopId,source:'ORDER_REVENUE',referenceId:orderId}}});
      if(existing && (existing.creditId!==credit.id||existing.amount!==s.netSellerAmount||existing.type!=='CREDIT'))
        throw new Inconsistent('revenue');
      if(!existing && s.netSellerAmount>0) {
        const changed=await tx.credit.update({where:{id:credit.id},data:{balance:{increment:s.netSellerAmount}}});
        await tx.creditTransaction.create({data:{creditId:credit.id,shopId:s.shopId,type:'CREDIT',source:'ORDER_REVENUE',
          referenceId:orderId,amount:s.netSellerAmount,balanceAfter:changed.balance,description:'Đối soát đơn đã giao'}});
      }
      await tx.sellerSettlement.update({where:{id:s.id,status:'PENDING',version:s.version},data:{
        status:'SETTLED',settledAt:now,creditId:credit.id,version:{increment:1},attemptCount:{increment:1},lastError:null}});
      return true;
    },{timeout:15000});
  } catch(error) {
    if(error instanceof Inconsistent) await db().sellerSettlement.updateMany({where:{orderId,status:'PENDING'},
      data:{status:'HELD',heldAt:now,holdReason:'CHECK_LEDGER',lastError:'CHECK_LEDGER',version:{increment:1}}});
    throw error;
  }
}

export async function recoverLedger(deadline:number) {
  const result={checked:0,completed:0,pending:0,failed:0};
  const events=await db().outboxEvent.findMany({where:{eventType:'ORDER_COMPLETED',status:'PENDING',
    OR:[{lastError:null},{lastError:'RETRY'}]},orderBy:[{attemptCount:'asc'},{createdAt:'asc'}],take:4,select:{aggregateId:true}});
  const due=await db().sellerSettlement.findMany({where:{status:'PENDING',availableAt:{lte:new Date()}},
    orderBy:{availableAt:'asc'},take:4,select:{orderId:true}});
  const work=[...events.map(e=>()=>postCompletion(e.aggregateId)),...due.map(s=>()=>settleOrder(s.orderId))];
  for(const processOne of work) {
    if(Date.now()>=deadline) break;
    result.checked++;
    try { if(await processOne()) result.completed++; else result.pending++; }
    catch {result.failed++;}
  }
  return result;
}
