import {allowCreate} from './budget';
import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {db,ApiError,issuer,resolveSession,type Portal} from './backend';
import type {Prisma} from './.runtime/generated/client';

type Tx=Prisma.TransactionClient;
type Topic='offers'|'reminders';
type Recipient={id:string;email:string;revision:string};
type Choice={topic:Topic;enabled:boolean;revision:string};
const hours=z.coerce.number().int().positive().default(24).parse(process.env.MARKETING_REMINDER_HOURS);
const forbidden=()=>new ApiError(403,'permission');
const conflict=()=>new ApiError(409,'mail-conflict');
const title=z.string().trim().min(3).max(200).regex(/^[^\p{Cc}]+$/u);
const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('choice'),topic:z.enum(['offers','reminders']),enabled:z.boolean(),revision:z.uuid().nullable()}).strict(),
  z.object({action:z.literal('draft'),id:z.uuid(),promotionId:z.string().max(100).min(1),subject:title,
    intro:z.string().trim().min(3).max(1500),schedule:z.iso.datetime().nullable()}).strict(),
  z.object({action:z.literal('launch'),id:z.uuid()}).strict(),
  z.object({action:z.literal('cancel'),id:z.uuid()}).strict(),
  z.object({action:z.literal('review')}).strict(),
  z.object({action:z.literal('reminders')}).strict()
]);
function guard(){
  if(process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')throw forbidden();
}
async function auth(token:string|undefined,portal:Portal){
  guard();
  if(portal==='seller')throw forbidden();
  const a=await resolveSession(token,portal,portal==='admin'?'/operation':'/session','POST');
  if(a.kind!==(portal==='admin'?'owner':'member'))throw forbidden();
  return a;
}
async function locked<T>(fn:(tx:Tx)=>Promise<T>){
  return db().$transaction(async tx=>{
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(727329)::text`;
    return fn(tx);
  },{timeout:15000});
}
async function check(tx:Tx,a:Awaited<ReturnType<typeof auth>>,portal:Portal){
  const grant=await tx.portfolioGrant.findFirst({where:{identityId:a.id,id:a.grant.id,kind:a.kind,enabled:true,portal,
    identity:{enabled:true,sessions:{some:{portal,digest:a.digest,revokedAt:null,expiresAt:{gt:new Date()}}}}},
    include:{identity:true}});
  if(!grant||!(grant.permissions as any[]).some(p=>p.method==='POST'&&p.path===(portal==='admin'?'/operation':'/session')))throw forbidden();
  return grant.identity.provider==='fixture-refund';
}
// Only bindAccount writes the email of a real profile, following Firebase verification.
async function address(tx:Tx,id:string){
  const [p]=await tx.$queryRaw<{email:string}[]>`SELECT p.email FROM "prisma_probe"."PortfolioCustomerProfile" p
    JOIN "prisma_probe"."PortfolioIdentity" i ON i.id=p."identityId"
    WHERE i.id=${id} AND i.enabled AND (i.provider=${issuer} OR
      (i.provider='fixture-refund' AND p.email LIKE '%@example.invalid'))
    AND NOT EXISTS (SELECT 1 FROM "prisma_probe"."PortfolioGrant" g WHERE g."identityId"=i.id AND g.kind NOT IN ('member','owner'))
    FOR UPDATE OF p`;
  if(!p?.email)throw new ApiError(403,'mail-personal');
  return p.email;
}
async function choices(tx:Tx,id:string,email:string){
  const rows=await tx.$queryRaw<Choice[]>`SELECT topic,enabled,revision FROM "prisma_probe"."PortfolioMailChoice"
    WHERE "identityId"=${id} AND email=${email}`;
  const read=(t:Topic)=>rows.find(r=>r.topic===t)??{enabled:false,revision:null};
  return {offers:read('offers'),reminders:read('reminders')};
}
function active(now:Date){
  return {deletedAt:null,status:'ACTIVE' as const,AND:[
    {OR:[{startsAt:null},{startsAt:{lte:now}}]},{OR:[{endsAt:null},{endsAt:{gt:now}}]}
  ]};
}
function capacity(p:{totalLimit:number|null;usedCount:number}){
  return p.totalLimit===null||p.usedCount<p.totalLimit;
}
export async function marketingView(token:string|undefined,portal:Portal){
  const a=await auth(token,portal);
  return locked(async tx=>{
    const fixture=await check(tx,a,portal);
    if(portal==='customer')return {owner:false,...await choices(tx,a.id,await address(tx,a.id)),hours};
    const promotions=(await tx.promotion.findMany({where:active(new Date()),orderBy:{code:'asc'},
      select:{id:true,code:true,name:true,totalLimit:true,usedCount:true}})).filter(capacity).map(({id,code,name})=>({id,code,name}));
    const campaigns=await tx.marketingCampaign.findMany({where:{createdById:a.id},orderBy:{createdAt:'desc'},take:50,
      select:{id:true,subject:true,introContent:true,status:true,scheduledAt:true,recipientCount:true,sentCount:true,
        deliveredCount:true,openedCount:true,clickedCount:true,promotion:{select:{code:true}}}});
    return {owner:true,promotions,campaigns,hours,fixture,deliveryEnabled:false};
  });
}
// Preview has no live transport or authorized test inbox. Only reserved, synthetic
// addresses can enter the verification queue, even with an owner session.
async function recipients(tx:Tx,topic:Topic,id?:string){
  return tx.$queryRaw<Recipient[]>`SELECT i.id,p.email,c.revision FROM "prisma_probe"."PortfolioMailChoice" c
    JOIN "prisma_probe"."PortfolioCustomerProfile" p ON p."identityId"=c."identityId" AND p.email=c.email
    JOIN "prisma_probe"."PortfolioIdentity" i ON i.id=c."identityId"
    JOIN "prisma_probe"."PortfolioGrant" g ON g."identityId"=i.id AND g.portal='customer'
    WHERE c.enabled AND c.topic=${topic} AND i.enabled AND g.enabled AND g.kind='member'
    AND i.provider='fixture-refund' AND p.email LIKE '%@example.invalid'
    AND (${id??null}::text IS NULL OR i.id=${id??null})
    AND NOT EXISTS (SELECT 1 FROM "prisma_probe"."PortfolioGrant" x WHERE x."identityId"=i.id AND x.kind NOT IN ('member','owner'))
    ORDER BY i.id LIMIT 101 FOR UPDATE OF p,c`;
}
function escape(s:string){
  return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}
async function enqueue(tx:Tx,r:Recipient,p:{id:string;code:string},subject:string,body:string,ref:{campaignId:string}|{redemptionId:string}){
  const campaign='campaignId' in ref;
  const dedupeKey=campaign?'campaign:'+ref.campaignId+':'+r.id:'voucher-reminder:'+ref.redemptionId+':'+hours+'h';
  if(await tx.marketingDelivery.findUnique({where:{dedupeKey}}))return 0;
  const d=await tx.marketingDelivery.create({data:{...ref,dedupeKey,userId:r.id,recipientEmail:r.email,promotionId:p.id,
    type:campaign?'PROMOTION_ANNOUNCEMENT':'VOUCHER_EXPIRY_REMINDER',subject:'[QC] '+subject,
    htmlContent:'<p>'+escape(body)+'</p><p>Mã ưu đãi: '+escape(p.code)+'</p>'}});
  await tx.$executeRaw`INSERT INTO "prisma_probe"."PortfolioMailRevision" ("deliveryId",revision) VALUES (${d.id},${r.revision})`;
  return 1;
}
async function withdraw(tx:Tx,id:string,topic:Topic,revision:string,source:'provider'|'unsubscribe'){
  return tx.$executeRaw`UPDATE "prisma_probe"."PortfolioMailChoice" SET enabled=false,revision=${randomUUID()},
    "changedAt"=clock_timestamp(),source=${source} WHERE "identityId"=${id} AND topic=${topic} AND enabled AND revision=${revision}`;
}
export async function marketingCommand(token:string|undefined,portal:Portal,input:unknown){
  const a=await auth(token,portal);
  const parsed=command.safeParse(input);
  if(!parsed.success)throw new ApiError(400,'mail-input');
  const c=parsed.data;
  if((portal==='customer')!==(c.action==='choice'))throw forbidden();
  return locked(async tx=>{
    const fixture=await check(tx,a,portal);
    if(c.action==='choice'){
      const email=await address(tx,a.id);
      const prev=(await choices(tx,a.id,email))[c.topic];
      if(prev.revision!==c.revision)throw conflict();
      if(prev.enabled===c.enabled)return {changed:false};
      await tx.$executeRaw`INSERT INTO "prisma_probe"."PortfolioMailChoice" ("identityId",topic,email,enabled,revision,source)
        VALUES (${a.id},${c.topic},${email},${c.enabled},${randomUUID()},'profile')
        ON CONFLICT ("identityId",topic) DO UPDATE SET email=excluded.email,enabled=excluded.enabled,
          revision=excluded.revision,source='profile',"changedAt"=clock_timestamp()`;
      return {changed:true};
    }
    const now=new Date();
    if(c.action==='draft'){
      await allowCreate(tx);
      const p=await tx.promotion.findFirst({where:{id:c.promotionId,...active(now)}});
      const scheduledAt=c.schedule?new Date(c.schedule):null;
      if(!p||!capacity(p)||scheduledAt&&(scheduledAt<=now||p.endsAt&&p.endsAt<=scheduledAt))throw conflict();
      const data={id:c.id,promotionId:p.id,createdById:a.id,subject:c.subject,name:c.subject,introContent:c.intro,
        scheduledAt,status:scheduledAt?'SCHEDULED' as const:'DRAFT' as const};
      if(await tx.marketingCampaign.findUnique({where:{id:c.id}}))throw conflict();
      await tx.marketingCampaign.create({data});
      return {id:c.id};
    }
    if(c.action==='cancel'){
      const r=await tx.marketingCampaign.updateMany({where:{id:c.id,createdById:a.id,status:{in:['DRAFT','SCHEDULED','PROCESSING']}},
        data:{status:'CANCELLED'}});
      if(!r.count)throw conflict();
      await tx.marketingDelivery.updateMany({where:{campaignId:c.id,status:'QUEUED'},data:{status:'FAILED',errorMessage:'cancelled'}});
      return {id:c.id};
    }
    if(!fixture)throw new ApiError(503,'mail-disabled');
    if(c.action==='review'){
      const list=await tx.marketingDelivery.findMany({where:{status:'QUEUED',recipientEmail:{endsWith:'@example.invalid'},
        OR:[{campaign:{createdById:a.id}},{type:'VOUCHER_EXPIRY_REMINDER'}]},take:100,select:{id:true}});
      let eligible=0;
      for(const row of list)if(await review(tx,row.id))eligible++;
      return {eligible,excluded:list.length-eligible};
    }
    await allowCreate(tx,512000,400);
    const people=await recipients(tx,c.action==='launch'?'offers':'reminders');
    if(people.length>100)throw new ApiError(429,'mail-limit');
    let queued=0;
    if(c.action==='launch'){
      const campaign=await tx.marketingCampaign.findFirst({where:{id:c.id,createdById:a.id,status:{in:['DRAFT','SCHEDULED']},
        promotion:active(now)},include:{promotion:true}});
      if(!campaign||campaign.scheduledAt&&campaign.scheduledAt>now||!capacity(campaign.promotion))throw conflict();
      for(const r of people)queued+=await enqueue(tx,r,campaign.promotion,campaign.subject,campaign.introContent,{campaignId:c.id});
      await tx.marketingCampaign.update({where:{id:c.id},data:{startedAt:now,status:queued?'PROCESSING':'COMPLETED',recipientCount:queued,
        completedAt:queued?null:now}});
    }else{
      const rows=await tx.redemption.findMany({where:{userId:{in:people.map(p=>p.id)},usedAt:null,cancelledAt:null,claimedAt:{lte:now},
        promotion:{...active(now),endsAt:{gt:now,lte:new Date(+now+hours*3600000)}}},include:{promotion:true},take:101});
      if(rows.length>100)throw new ApiError(429,'mail-limit');
      for(const row of rows)if(capacity(row.promotion))queued+=await enqueue(tx,people.find(r=>r.id===row.userId)!,row.promotion,
        'Voucher sắp hết hạn','Hạn sử dụng: '+row.promotion.endsAt!.toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}),{redemptionId:row.id});
    }
    await tx.portfolioAudit.create({data:{actorId:a.id,operation:'mail-'+c.action,target:c.action==='launch'?c.id:'reminders',before:String(queued)}});
    return {queued};
  });
}

// Final eligibility pass for a queued delivery. Preview never hands mail to a provider.
async function review(tx:Tx,id:string){
  const d=await tx.marketingDelivery.findUnique({where:{id},include:{promotion:true,redemption:true,campaign:true}});
  if(!d||d.status!=='QUEUED')return false;
  const offer=d.type==='PROMOTION_ANNOUNCEMENT';
  const [r]=await recipients(tx,offer?'offers':'reminders',d.userId);
  const [rev]=await tx.$queryRaw<{revision:string}[]>`SELECT revision FROM "prisma_probe"."PortfolioMailRevision" WHERE "deliveryId"=${id}`;
  const now=new Date(),p=d.promotion,v=d.redemption;
  const valid=r&&r.revision===rev?.revision&&r.email===d.recipientEmail&&p.status==='ACTIVE'&&!p.deletedAt&&capacity(p)
    &&(!p.startsAt||p.startsAt<=now)&&(!p.endsAt||p.endsAt>now)
    &&(offer?d.campaign?.status==='PROCESSING'&&d.campaign.promotionId===p.id:
      v&&v.userId===r.id&&v.promotionId===p.id&&!v.usedAt&&!v.cancelledAt&&v.claimedAt<=now&&p.endsAt&&+p.endsAt<=+now+hours*3600000);
  if(!valid)await tx.marketingDelivery.update({where:{id},data:{status:'FAILED',errorMessage:'ineligible'}});
  return !!valid;
}
export async function reviewDelivery(id:string){
  guard();
  return locked(tx=>review(tx,id));
}
export function unsubscribeToken(revision:string){
  const secret=process.env.MARKETING_UNSUBSCRIBE_SECRET;
  if(!secret||secret.length<32)throw new ApiError(503,'mail-disabled');
  return revision+'.'+createHmac('sha256',secret).update('unsubscribe:'+revision).digest('base64url');
}
function equal(x:string,y:string){
  const a=Buffer.from(x),b=Buffer.from(y);
  return a.length===b.length&&timingSafeEqual(a,b);
}
export async function unsubscribe(token:string){
  guard();
  const revision=token.split('.')[0];
  if(!z.uuid().safeParse(revision).success||!equal(token,unsubscribeToken(revision)))throw forbidden();
  return locked(async tx=>{
    const [row]=await tx.$queryRaw<{id:string;topic:Topic}[]>`SELECT "identityId" AS id,topic FROM "prisma_probe"."PortfolioMailChoice" WHERE revision=${revision}`;
    if(row)await withdraw(tx,row.id,row.topic,revision,'unsubscribe');
    return {ok:true};
  });
}
const events={'email.sent':['sentAt','sentCount','SENT'],'email.delivered':['deliveredAt','deliveredCount','DELIVERED'],
  'email.opened':['openedAt','openedCount','OPENED'],'email.clicked':['clickedAt','clickedCount','CLICKED'],
  'email.bounced':['bouncedAt','bouncedCount','BOUNCED'],'email.complained':['complainedAt','complainedCount','COMPLAINED']} as const;
export async function mailEvent(raw:string,headers:Headers){
  guard();
  const secret=process.env.RESEND_WEBHOOK_SECRET;
  const id=headers.get('svix-id'),ts=headers.get('svix-timestamp'),signature=headers.get('svix-signature');
  if(!secret||!id||!ts||!signature||!/^[-\w]{1,255}$/.test(id)||!/^\d{10}$/.test(ts)||Math.abs(Date.now()/1000-Number(ts))>300)throw forbidden();
  const key=Buffer.from(secret.replace(/^whsec_/,''),'base64');
  if(key.length<16)throw forbidden();
  const expected='v1,'+createHmac('sha256',key).update(id+'.'+ts+'.'+raw).digest('base64');
  if(!signature.split(' ').some(s=>equal(s,expected)))throw forbidden();
  const event=z.object({type:z.enum(Object.keys(events) as (keyof typeof events)[]),data:z.object({email_id:z.string().min(1).max(255)})})
    .safeParse(JSON.parse(raw));
  if(!event.success)throw new ApiError(400,'mail-event');
  const {type,data}=event.data;
  return locked(async tx=>{
    if(await tx.marketingEvent.findUnique({where:{providerEventId:id}}))return {replayed:true};
    const d=await tx.marketingDelivery.findUnique({where:{providerMessageId:data.email_id}});
    if(!d)throw new ApiError(404,'mail-message');
    const [field,count,status]=events[type];
    await tx.marketingEvent.create({data:{providerEventId:id,type,deliveryId:d.id,payload:{type}}});
    if(!d[field]){
      const order=['QUEUED','PROCESSING','SENT','DELIVERED','OPENED','CLICKED','BOUNCED','COMPLAINED'];
      await tx.marketingDelivery.update({where:{id:d.id},data:{[field]:new Date(),status:order.indexOf(d.status)<order.indexOf(status)?status:d.status}});
      if(d.campaignId)await tx.marketingCampaign.update({where:{id:d.campaignId},data:{[count]:{increment:1}}});
      if(status==='BOUNCED'||status==='COMPLAINED'){
        await tx.$executeRaw`UPDATE "prisma_probe"."PortfolioMailChoice" SET enabled=false,source='provider',
          revision=gen_random_uuid()::text,"changedAt"=clock_timestamp() WHERE "identityId"=${d.userId} AND email=${d.recipientEmail} AND enabled`;
      }
    }
    return {replayed:false};
  });
}
