import {allowCreate} from './budget';
import {z} from 'zod';
import {addressFor,area} from './shipping';
import {ApiError,db,permissions,resolveSession,type Portal} from './backend';
import type {Prisma} from './.runtime/generated/client';

type Tx=Prisma.TransactionClient;
const text=z.string().trim().min(1).max(150).regex(/^[^\p{Cc}]+$/u);
const version=z.int().nonnegative();
const apply=z.object({action:z.literal('submit'),version,region:area,type:z.enum(['INDIVIDUAL','BUSINESS']),
  legalName:text,shopName:text,taxCode:z.string().trim().max(100).regex(/^[\p{L}\d .-]*$/u)}).strict()
  .refine(v=>v.type!=='BUSINESS'||v.taxCode.length>0);
const decision=z.object({action:z.enum(['approve','reject','suspend','resume']),id:z.uuid(),version,
  reason:z.string().trim().max(500).default('')}).strict()
  .refine(c=>!['reject','suspend'].includes(c.action)||!!c.reason);
const transitions={
  approve:['PENDING','APPROVED'],reject:['PENDING','REJECTED'],
  suspend:['APPROVED','SUSPENDED'],resume:['SUSPENDED','APPROVED']
} as const;
const select={id:true,type:true,legalName:true,taxCode:true,approvalStatus:true,canSell:true,updatedAt:true,
  shop:{select:{name:true,pickupProvinceId:true,pickupDistrictId:true,pickupWardId:true,pickupAddress:true}}} as const;
const managed={operation:'merchant-submit'};
export const sellerWrites=()=>[...permissions('seller'),{path:'/operation',method:'POST'},{path:'/inventory',method:'POST'}];
async function access(token:string|undefined,portal:Portal,write:boolean){
  if(process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')throw new ApiError(403,'permission');
  if(portal==='seller'&&write)throw new ApiError(403,'permission');
  const actor=await resolveSession(token,portal,portal==='admin'?'/operation':write?'/session':'/orders',
    portal==='admin'||write?'POST':'GET');
  if(actor.kind!==(portal==='admin'?'owner':'member'))throw new ApiError(403,'permission');
  return actor;
}
async function history(tx:Tx,target:string){
  return tx.portfolioAudit.findMany({where:{target,operation:{startsWith:'merchant-'}},
    orderBy:[{createdAt:'asc'},{id:'asc'}],select:{operation:true,before:true,createdAt:true}});
}
async function snapshot(tx:Tx,id:string){
  const row=await tx.merchant.findUniqueOrThrow({where:{id,deletedAt:null},select});
  const events=await history(tx,id);
  return {...row,version:events.length,history:events.map(e=>({action:e.operation.slice(9),at:e.createdAt,
    reason:JSON.parse(e.before).reason as string}))};
}
export async function merchantView(token:string|undefined,portal:Portal){
  const actor=await access(token,portal,false);
  return db().$transaction(async tx=>{
    if(portal==='admin'){
      const ids=await tx.portfolioAudit.findMany({where:managed,select:{target:true},distinct:['target']});
      const rows=await tx.merchant.findMany({where:{id:{in:ids.map(r=>r.target)},deletedAt:null},select,
        orderBy:{updatedAt:'desc'}});
      const events=await tx.portfolioAudit.findMany({where:{operation:{startsWith:'merchant-'},target:{in:rows.map(r=>r.id)}},
        orderBy:[{createdAt:'asc'},{id:'asc'}],select:{target:true,operation:true,before:true,createdAt:true}});
      return rows.map(row=>{
        const log=events.filter(e=>e.target===row.id);
        return {...row,version:log.length,history:log.map(e=>({action:e.operation.slice(9),at:e.createdAt,reason:JSON.parse(e.before).reason}))};
      });
    }
    const row=await tx.merchant.findUnique({where:{userId:actor.id,deletedAt:null},select:{id:true}});
    if(portal==='seller'&&(!row||actor.grant.merchantId!==row.id))throw new ApiError(403,'permission');
    return row?[await snapshot(tx,row.id)]:[];
  },{isolationLevel:'RepeatableRead'});
}
async function lock(tx:Tx,id:string){
  await tx.$queryRaw`SELECT id FROM "prisma_probe"."Merchant" WHERE id=${id} FOR UPDATE`;
  const row=await tx.merchant.findUnique({where:{id,deletedAt:null},include:{shop:true}});
  if(!row)throw new ApiError(404,'merchant');
  return row;
}
export async function merchantCommand(token:string|undefined,portal:Portal,input:unknown){
  const actor=await access(token,portal,true);
  const submit=portal==='customer'?apply.safeParse(input):null;
  const review=portal==='admin'?decision.safeParse(input):null;
  if(!submit?.success&&!review?.success)throw new ApiError(400,'merchant-input');
  return db().$transaction(async tx=>{
    let id:string,from:string,action:string,reason='';
    const active=await tx.portfolioSession.count({where:{digest:actor.digest,revokedAt:null,expiresAt:{gt:new Date()},
      identity:{enabled:true,grants:{some:{id:actor.grant.id,kind:actor.kind,enabled:true}}}}});
    if(!active)throw new ApiError(401,'session');
    if(submit?.success){
      await allowCreate(tx);
      const c=submit.data;
      const location=addressFor(c.region,'');
      const details={name:c.shopName,pickupProvinceId:location.provinceId,pickupDistrictId:location.districtId,
        pickupWardId:location.wardId,pickupAddress:location.address};
      await tx.$queryRaw`SELECT id FROM "prisma_probe"."PortfolioIdentity" WHERE id=${actor.id} FOR UPDATE`;
      if(await tx.portfolioGrant.count({where:{identityId:actor.id,portal:{in:['admin','seller']}}}))
        throw new ApiError(403,'merchant-personal');
      const old=await tx.merchant.findUnique({where:{userId:actor.id},select:{id:true}});
      const data={legalName:c.legalName,type:c.type,taxCode:c.taxCode||null,approvalStatus:'PENDING' as const,canSell:false};
      action='submit';
      if(!old){
        if(c.version)throw new ApiError(409,'merchant-state');
        const row=await tx.merchant.create({data:{...data,userId:actor.id,createdById:actor.id,
          shop:{create:{userId:actor.id,...details,status:'DRAFT',createdById:actor.id}}}});
        id=row.id;from='NEW';
      }else{
        const row=await lock(tx,old.id);
        const log=await history(tx,row.id);
        if(!log.length||log.length!==c.version||row.approvalStatus!=='REJECTED'||row.shop?.userId!==actor.id||
          row.shop.deletedAt||row.shop.status!=='DRAFT')throw new ApiError(409,'merchant-state');
        id=row.id;from=row.approvalStatus;
        await tx.merchant.update({where:{id},data:{...data,shop:{update:details}}});
      }
    }else if(review?.success){
      const c=review.data;
      const row=await lock(tx,c.id);
      const shop=row.shop;
      const log=await history(tx,row.id);
      const [expected,next]=transitions[c.action];
      if(!log.length||log[0].operation!=='merchant-submit'||log.length!==c.version||
        row.approvalStatus!==expected||row.canSell!==(expected==='APPROVED')||
        !shop||shop.deletedAt||shop.userId!==row.userId||row.userId===actor.id||
        shop.status!==(expected==='PENDING'?'DRAFT':'ACTIVE'))throw new ApiError(409,'merchant-state');
      const owner=await tx.portfolioIdentity.findUnique({where:{id:row.userId},include:{grants:true}});
      if(!owner?.enabled||!owner.grants.some(g=>g.portal==='customer'&&g.enabled&&g.kind==='member')||
        owner.grants.some(g=>g.portal==='admin'))throw new ApiError(409,'merchant-state');
      const grant=owner.grants.find(g=>g.portal==='seller');
      id=row.id;from=expected;action=c.action;reason=c.reason;
      if(expected==='PENDING'){
        if(grant)throw new ApiError(409,'merchant-state');
        if(c.action==='approve'){
          await tx.shop.update({where:{id:shop.id},data:{status:'ACTIVE'}});
          await tx.portfolioGrant.create({data:{identityId:row.userId,portal:'seller',kind:'member',
            merchantId:id,shopId:shop.id,permissions:sellerWrites()}});
        }
      }else{
        if(!grant?.enabled||grant.kind!=='member'||grant.merchantId!==id||grant.shopId!==shop.id)
          throw new ApiError(409,'merchant-state');
        await tx.portfolioGrant.update({where:{id:grant.id},data:{permissions:next==='APPROVED'?sellerWrites():
          permissions('seller').filter(p=>p.path!=='/finance')}});
      }
      await tx.merchant.update({where:{id},data:{approvalStatus:next,canSell:next==='APPROVED',updatedById:actor.id}});
    }else throw new ApiError(400,'merchant-input');
    await tx.portfolioAudit.create({data:{actorId:actor.id,operation:'merchant-'+action,target:id,before:JSON.stringify({from,reason})}});
    return snapshot(tx,id);
  },{timeout:15000});
}
export async function legacySuspension(actorId:string,id:string,resume:boolean){
  return db().$transaction(async tx=>{
    const row=await lock(tx,id);
    if(row.approvalStatus!==(resume?'SUSPENDED':'APPROVED')||row.canSell===resume||
        await tx.portfolioAudit.count({where:{target:id,...managed}}))throw new ApiError(409,'merchant-state');
    await tx.merchant.update({where:{id},data:{canSell:resume,approvalStatus:resume?'APPROVED':'SUSPENDED'}});
    await tx.portfolioAudit.create({data:{actorId,operation:resume?'resume':'suspend',target:id,before:row.approvalStatus}});
    return {accepted:true};
  });
}
