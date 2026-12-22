import { z } from 'zod';
import { ApiError, db, resolveSession, type Portal } from './backend';
import { lockCredit } from './ledger';
import {usage} from './media';
import type { Prisma } from './.runtime/generated/client';

const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('topup'),key:z.uuid(),amount:z.int().min(10000).max(10000000)}).strict(),
  z.object({action:z.literal('payout'),key:z.uuid(),amount:z.int().positive().max(2147483647)}).strict(),
  z.object({action:z.literal('decide'),id:z.uuid(),status:z.enum(['TRANSFERRED','REJECTED']),
    reason:z.string().trim().min(1).max(500).optional()}).strict(),
]);
const payoutView={id:true,amount:true,createdAt:true,status:true,rejectReason:true} as const;
type Actor=Awaited<ReturnType<typeof resolveSession>>;
async function seller(tx:Prisma.TransactionClient,actor:Actor) {
  const {shopId,merchantId}=actor.grant;
  if(!shopId||!merchantId)throw new ApiError(403,'shop');
  await tx.$queryRaw`SELECT id FROM "prisma_probe"."Merchant" WHERE id=${merchantId} FOR SHARE`;
  if(!await tx.shop.count({where:{id:shopId,merchantId,deletedAt:null,status:'ACTIVE',
      merchant:{canSell:true,approvalStatus:'APPROVED',deletedAt:null}}}))throw new ApiError(403,'shop');
  return shopId;
}

export async function finance(token:string|undefined,portal:Portal){
  const actor=await resolveSession(token,portal);
  if(portal==='customer') {
    const rows=await db().walletTransaction.findMany({where:{userId:actor.id},orderBy:{createdAt:'desc'},take:20,
      select:{type:true,source:true,amount:true,createdAt:true}});
    const wallet=await db().wallet.findUnique({where:{userId:actor.id}});
    const held=await db().portfolioResourceHold.aggregate({where:{kind:'WALLET',resource:actor.id,state:'HELD'},_sum:{amount:true}});
    const reserved=held._sum.amount??0;
    return {balance:(wallet?.balance??0)-reserved,held:reserved,rows};
  }
  if(portal==='seller')return db().$transaction(async tx=>{
    const shopId=await seller(tx,actor);
    const credit=await tx.credit.findUnique({where:{shopId}});
    const pending=await tx.sellerSettlement.aggregate({where:{shopId,status:'PENDING'},_sum:{netSellerAmount:true}});
    const held=await tx.payoutRequest.aggregate({where:{shopId,status:'PENDING'},_sum:{amount:true}});
    const canWithdraw=actor.kind==='member'&&(actor.grant.permissions as any[]).some(p=>p.path==='/finance'&&p.method==='POST');
    const rows=canWithdraw?await tx.payoutRequest.findMany({where:{shopId},select:payoutView,orderBy:{createdAt:'desc'},take:20}):[];
    return {balance:credit?.balance??0,pending:pending._sum.netSellerAmount??0,held:held._sum.amount??0,rows,canWithdraw};
  });
  if(portal!=='admin'||actor.kind!=='owner')throw new ApiError(403,'permission');
  const rows=await db().payoutRequest.findMany({where:{status:'PENDING',bankName:'Ngân hàng mẫu'},
    select:{...payoutView,shopId:true},orderBy:{createdAt:'asc'},take:30});
  const reports=await db().report.findMany({where:{deletedAt:null,status:'PENDING',targetType:'ORDER'},
    select:{id:true,description:true,category:true,targetId:true},orderBy:{createdAt:'asc'},take:30});
  const mismatches=await db().sellerSettlement.count({where:{status:'HELD',holdReason:'CHECK_LEDGER'}})
    +await db().outboxEvent.count({where:{eventType:'ORDER_COMPLETED',lastError:'CHECK_LEDGER'}});
  return {rows,mismatches,reports,media:await usage(db())};
}

export async function financeCommand(token:string|undefined,portal:Portal,input:unknown){
  if(process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')throw new ApiError(403,'sandbox');
  const parsed=command.safeParse(input);
  if(!parsed.success)throw new ApiError(400,'finance-input');
  const c=parsed.data;
  const path=portal==='admin'?'/operation':portal==='seller'?'/finance':'/checkout';
  const actor=await resolveSession(token,portal,path,'POST');
  if(c.action==='topup'&&portal==='customer')return db().$transaction(async tx=>{
    const wallet=await tx.wallet.upsert({where:{userId:actor.id},create:{userId:actor.id},update:{}});
    await tx.$queryRaw`SELECT id FROM "prisma_probe"."Wallet" WHERE id=${wallet.id} FOR UPDATE`;
    const ref='sandbox:'+c.key;
    const existing=await tx.walletTransaction.findUnique({where:{userId_source_referenceId:{userId:actor.id,source:'TOPUP',referenceId:ref}}});
    if(existing){
      if(existing.amount!==c.amount||existing.type!=='CREDIT') throw new ApiError(409,'topup-conflict');
      return {replayed:true,id:existing.id};
    }
    const updated=await tx.wallet.updateMany({where:{id:wallet.id,balance:{lte:2147483647-c.amount}},data:{balance:{increment:c.amount}}});
    if(updated.count!==1)throw new ApiError(409,'balance-limit');
    const balanceAfter=(await tx.wallet.findUniqueOrThrow({where:{id:wallet.id}})).balance;
    const entry=await tx.walletTransaction.create({data:{walletId:wallet.id,userId:actor.id,source:'TOPUP',
      type:'CREDIT',referenceId:ref,amount:c.amount,balanceAfter,description:'Nạp xu thử'}});
    return {replayed:false,id:entry.id};
  });
  if(c.action==='payout'&&portal==='seller'&&actor.kind==='member')return db().$transaction(async tx=>{
    const shopId=await seller(tx,actor);
    const credit=await lockCredit(tx,shopId);
    const existing=await tx.payoutRequest.findUnique({where:{id:c.key}});
    if(existing){
      if(existing.shopId!==shopId||existing.amount!==c.amount)throw new ApiError(409,'payout-conflict');
      return {replayed:true,id:c.key,status:existing.status};
    }
    if(credit.balance<c.amount)throw new ApiError(409,'balance');
    const changed=await tx.credit.update({where:{id:credit.id},data:{balance:{decrement:c.amount}}});
    await tx.payoutRequest.create({data:{id:c.key,shopId,creditId:credit.id,amount:c.amount,
      bankName:'Ngân hàng mẫu',accountNumber:'SAMPLE',accountHolder:'Cửa hàng mẫu'}});
    await tx.creditTransaction.create({data:{shopId,creditId:credit.id,source:'WITHDRAWAL',type:'DEBIT',
      referenceId:c.key,amount:c.amount,balanceAfter:changed.balance,description:'Giữ tiền chờ xử lý rút'}});
    return {replayed:false,id:c.key,status:'PENDING'};
  });
  if(c.action!=='decide'||portal!=='admin'||actor.kind!=='owner')throw new ApiError(403,'permission');
  if(c.status==='REJECTED'&&!c.reason)throw new ApiError(400,'reason');
  return db().$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "prisma_probe"."PayoutRequest" WHERE id=${c.id} FOR UPDATE`;
    const request=await tx.payoutRequest.findUnique({where:{id:c.id,bankName:'Ngân hàng mẫu',accountNumber:'SAMPLE'}});
    if(!request)throw new ApiError(404,'payout');
    if(request.status===c.status)return {id:c.id,replayed:true,status:c.status};
    if(request.status!=='PENDING')throw new ApiError(409,'payout-state');
    const credit=await lockCredit(tx,request.shopId);
    const hold=await tx.creditTransaction.findUnique({where:{shopId_source_referenceId:{
      shopId:request.shopId,source:'WITHDRAWAL',referenceId:c.id}}});
    if(!hold||hold.creditId!==credit.id||hold.type!=='DEBIT'||hold.amount!==request.amount)throw new ApiError(409,'hold');
    if(c.status==='REJECTED'){
      const updated=await tx.credit.update({where:{id:credit.id},data:{balance:{increment:hold.amount}}});
      await tx.creditTransaction.create({data:{shopId:request.shopId,creditId:credit.id,source:'REFUND',
        type:'CREDIT',amount:hold.amount,balanceAfter:updated.balance,referenceId:c.id,description:'Giải phóng khoản rút bị từ chối'}});
    }
    await tx.payoutRequest.update({where:{id:c.id,status:'PENDING'},data:{status:c.status,
      rejectReason:c.status==='REJECTED'?c.reason:null,processedAt:new Date()}});
    await tx.portfolioAudit.create({data:{actorId:actor.id,operation:'payout-'+c.status,target:c.id,before:'PENDING'}});
    return {id:c.id,replayed:false,status:c.status};
  });
}
