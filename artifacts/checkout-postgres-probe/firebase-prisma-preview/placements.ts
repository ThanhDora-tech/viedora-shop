import {allowCreate} from './budget';
import {z} from 'zod';
import * as placementConfig from '../../../libs/constants/src/lib/product-placement.constant';
import {db,ApiError,resolveSession,type Portal} from './backend';
import {scope as inventoryScope} from './inventory';
import {lockCredit} from './ledger';
import type {Prisma} from './.runtime/generated/client';

type Tx=Prisma.TransactionClient;
// The local TS runner loads the workspace constants as CommonJS, esbuild bundles ES modules.
const config:typeof placementConfig=Reflect.get(placementConfig,'default')??placementConfig;
const durations=config.PRODUCT_PLACEMENT_ALLOWED_DURATIONS;
// Same defaults as AppConfiguration. Loading the entire service config would require all BFF URLs.
const limit=z.coerce.number().int().positive().default(20).parse(process.env.HOME_PLACEMENT_MAX_ACTIVE);
const daily=z.coerce.number().int().positive().max(Math.floor(2147483647/7)).default(10000).parse(process.env.HOME_PLACEMENT_PRICE_PER_DAY);
const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('buy'),key:z.uuid(),productId:z.uuid(),
    durationDays:z.int().refine(n=>durations.some(d=>d===n)),quotedAmount:z.int().positive()}).strict(),
  z.object({action:z.literal('cancel'),id:z.uuid(),reason:z.string().normalize().trim().min(3).max(1000)}).strict()
]);
const denied=()=>new ApiError(403,'permission');
const select={id:true,productId:true,shopId:true,position:true,durationDays:true,amount:true,startsAt:true,endsAt:true,
  status:true,cancelledAt:true,cancelReason:true} as const;
const available={deletedAt:null,status:'ACTIVE',isApproved:true,isHidden:false} as const;

async function authorize(token:string|undefined,portal:Portal){
  if(process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1'||portal==='customer')throw denied();
  const a=await resolveSession(token,portal,portal==='admin'?'/operation':'/finance','POST');
  if(a.kind!==(portal==='admin'?'owner':'member'))throw denied();
  return a;
}
async function access(tx:Tx,a:Awaited<ReturnType<typeof authorize>>,portal:Portal,write:boolean){
  if(portal==='seller'){
    if(!a.grant.shopId||!a.grant.merchantId)throw denied();
    const scope=await inventoryScope(tx,a,write);
    if(!scope.editable)throw denied();
  }
  const grant=await tx.portfolioGrant.findFirst({where:{id:a.grant.id,enabled:true,identityId:a.id,portal,kind:a.kind,
    identity:{enabled:true,sessions:{some:{digest:a.digest,portal,expiresAt:{gt:new Date()},revokedAt:null}}}}});
  if(!grant||!(grant.permissions as any[]).some(p=>p.method==='POST'&&p.path===(portal==='seller'?'/finance':'/operation')))throw denied();
  return portal==='seller'?a.grant.shopId!:undefined;
}
export async function placementView(token:string|undefined,portal:Portal){
  const a=await authorize(token,portal);
  return db().$transaction(async tx=>{
    const shopId=await access(tx,a,portal,false);
    const now=new Date();
    const active={status:'ACTIVE' as const,endsAt:{gt:now}};
    const occupied=await tx.productPlacement.count({where:active});
    const rows=await tx.productPlacement.findMany({where:{shopId},select,orderBy:[{createdAt:'desc'},{id:'desc'}],take:60});
    const live=await tx.productPlacement.findMany({where:{...active,shopId},select,orderBy:{position:'asc'}});
    const list=[...live,...rows.filter(r=>!live.some(l=>l.id===r.id))];
    const products=await tx.product.findMany({where:{shopId,OR:[...(shopId?[available]:[]),{id:{in:list.map(r=>r.productId)}}]},
      select:{id:true,name:true,shopId:true,status:true,deletedAt:true,isHidden:true,isApproved:true},orderBy:{name:'asc'}});
    const shops=await tx.shop.findMany({where:{id:{in:[...new Set(list.map(r=>r.shopId))]}},select:{id:true,name:true}});
    const balance=shopId?(await tx.credit.findUnique({where:{shopId},select:{balance:true}}))?.balance??0:null;
    return {owner:portal==='admin',limit,available:Math.max(0,limit-occupied),daily,durations,balance,
      products:shopId?products.filter(p=>!p.deletedAt&&p.status==='ACTIVE'&&p.isApproved&&!p.isHidden).map(({id,name})=>({id,name})):[],
      rows:list.map(r=>({...r,status:r.status==='ACTIVE'&&r.endsAt<=now?'EXPIRED':r.status,
        product:products.find(p=>p.id===r.productId&&p.shopId===r.shopId)?.name??'Sản phẩm đã gỡ',
        shop:shops.find(s=>s.id===r.shopId)?.name??'Shop đã gỡ'}))};
  },{isolationLevel:'RepeatableRead',timeout:15000});
}
export async function placementCommand(token:string|undefined,portal:Portal,input:unknown){
  const actor=await authorize(token,portal);
  const parsed=command.safeParse(input);
  if(!parsed.success)throw new ApiError(400,'placement-input');
  const c=parsed.data;
  if(c.action==='buy'&&portal!=='seller')throw denied();
  return db().$transaction(async tx=>{
    // Serialize slot assignment and cancellation, including purchases by different shops.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(727328)::text`;
    const shopId=await access(tx,actor,portal,true);
    if(c.action==='cancel'){
      const row=await tx.productPlacement.findFirst({where:{id:c.id,shopId}});
      if(!row)throw new ApiError(404,'placement');
      if(row.status==='CANCELLED'&&row.cancelledBy===actor.id&&row.cancelReason===c.reason)return {id:c.id,replayed:true};
      const now=new Date();
      const changed=await tx.productPlacement.updateMany({where:{id:c.id,shopId,status:'ACTIVE',endsAt:{gt:now}},
        data:{status:'CANCELLED',cancelledAt:now,cancelledBy:actor.id,cancelReason:c.reason}});
      if(!changed.count)throw new ApiError(409,'placement-ended');
      await tx.portfolioAudit.create({data:{actorId:actor.id,operation:'placement-cancel',target:c.id,before:'ACTIVE'}});
      return {id:c.id,replayed:false};
    }
    if(!shopId)throw denied();
    const old=await tx.productPlacement.findUnique({where:{idempotencyKey:c.key}});
    if(old){
      if(old.shopId!==shopId||old.productId!==c.productId||old.durationDays!==c.durationDays||old.amount!==c.quotedAmount)
        throw new ApiError(409,'placement-key');
      return {id:old.id,replayed:true};
    }
    await allowCreate(tx);
    const amount=daily*c.durationDays;
    if(c.quotedAmount!==amount)throw new ApiError(409,'placement-price');
    await tx.$queryRaw`SELECT id FROM "prisma_probe"."Product" WHERE id=${c.productId} AND "shopId"=${shopId} FOR UPDATE`;
    if(!await tx.product.count({where:{id:c.productId,shopId,...available}}))throw new ApiError(409,'placement-product');
    const credit=await lockCredit(tx,shopId);
    const startsAt=new Date();
    const active=await tx.productPlacement.findMany({where:{status:'ACTIVE',endsAt:{gt:startsAt}},select:{position:true,shopId:true}});
    if(active.some(p=>p.shopId===shopId))throw new ApiError(409,'placement-active');
    const occupied=new Set(active.map(p=>p.position));
    let position=1;
    while(occupied.has(position))position++;
    if(active.length>=limit||position>limit)throw new ApiError(409,'placement-full');
    if(credit.balance<amount)throw new ApiError(409,'balance');
    const endsAt=new Date(startsAt.getTime()+c.durationDays*86400000);
    const updated=await tx.credit.update({where:{id:credit.id},data:{balance:{decrement:amount}}});
    const row=await tx.productPlacement.create({data:{shopId,productId:c.productId,idempotencyKey:c.key,amount,
      durationDays:c.durationDays,creditId:credit.id,position,startsAt,endsAt}});
    await tx.creditTransaction.create({data:{creditId:credit.id,shopId,source:'PRODUCT_PLACEMENT',type:'DEBIT',
      amount,balanceAfter:updated.balance,referenceId:row.id,description:'Quảng bá sản phẩm trong '+c.durationDays+' ngày'}});
    await tx.portfolioAudit.create({data:{actorId:actor.id,operation:'placement-buy',target:row.id,before:'NEW'}});
    return {id:row.id,replayed:false};
  },{timeout:15000});
}
