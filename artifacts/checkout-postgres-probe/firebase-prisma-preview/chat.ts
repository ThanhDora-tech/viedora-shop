import {allowCreate} from './budget';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {ApiError,db,resolveSession,type Portal} from './backend';
import {Prisma} from './.runtime/generated/client';
import {imageTicket,decodePhotos,type Upload} from './product-image';
import {usage} from './media';

type Tx=Prisma.TransactionClient;
type Actor=Awaited<ReturnType<typeof access>>;
type Target={thread?:string;shop?:string};
type Room={id:string;shop:string;name:string;channel:'admin'|'seller';updatedAt:Date};
const id=z.uuid();
const target={thread:id.optional(),shop:id.optional()};
const query=z.object({...target,before:id.optional()}).strict();
const outgoing=z.object({...target,nonce:id,text:z.string().trim().max(2000).regex(/^[^\u0000]*$/)}).strict();
const invalid=()=>new ApiError(400,'chat-input');
const missing=()=>new ApiError(404,'conversation');
const unavailable=()=>new ApiError(409,'chat-unavailable');

async function access(token:string|undefined,portal:Portal,write=false){
  if(process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')throw new ApiError(403,'permission');
  const actor=await resolveSession(token,portal,portal==='admin'?'/operation':'/orders',portal==='admin'?'POST':'GET',undefined,write);
  if(actor.kind!==(portal==='admin'?'owner':'member')||
    (portal==='seller'&&(!actor.grant.shopId||!actor.grant.merchantId||
      !(actor.grant.permissions as any[]).some(p=>p.path==='/inventory'&&p.method==='POST'))))
    throw new ApiError(403,'permission');
  return {...actor,portal};
}
// Bind the query to both the authenticated identity and the active portal.
// Re-check the current shop assignment on every seller read, including image reads.
function visible(a:Actor){
  const side=a.portal==='customer'?Prisma.sql`c."buyerId"=${a.id}`:
    Prisma.sql`c."recipientId"=${a.id} AND c.channel=${a.portal}`;
  return Prisma.sql`FROM "prisma_probe"."PortfolioConversation" c
    JOIN "prisma_probe"."Shop" s ON s.id=c."shopId"
    JOIN "prisma_probe"."Merchant" m ON m.id=s."merchantId"
    JOIN "prisma_probe"."PortfolioIdentity" i ON i.id=${a.id} AND i.enabled
    JOIN "prisma_probe"."PortfolioGrant" g ON g."identityId"=i.id AND g.id=${a.grant.id} AND g.enabled
    JOIN "prisma_probe"."PortfolioSession" v ON v."identityId"=i.id AND v.digest=${a.digest}
    WHERE ${side} AND g.portal=${a.portal} AND g.kind=${a.kind} AND v.portal=g.portal
      AND v."revokedAt" IS NULL AND v."expiresAt">(now() AT TIME ZONE 'UTC')
      AND (g.portal<>'seller' OR (g."shopId"=s.id AND g."merchantId"=m.id AND s."userId"=i.id AND m."userId"=i.id
        AND s.status='ACTIVE' AND m."canSell" AND m."approvalStatus"='APPROVED'
        AND m."deletedAt" IS NULL AND s."deletedAt" IS NULL))`;
}
function rooms(a:Actor){
  return Prisma.sql`SELECT c.id,c."shopId" AS shop,s.name,c.channel,c."updatedAt" ${visible(a)}`;
}
async function destination(tx:Tx,a:Actor,shop:string){
  if(a.portal!=='customer')throw missing();
  const [row]=await tx.$queryRaw<{name:string;userId:string;merchantId:string;demo:boolean;approved:boolean}[]>`
    SELECT s.name,s."userId",s."merchantId",m."legalName"='Effect fixture' AND NOT EXISTS(
      SELECT 1 FROM "prisma_probe"."PortfolioAudit" l WHERE l.target=m.id AND l.operation IN ('merchant-submit','merchant-approve')) AS demo,
      EXISTS(SELECT 1 FROM "prisma_probe"."PortfolioAudit" l WHERE l.target=m.id AND l.operation='merchant-approve') AS approved
    FROM "prisma_probe"."Shop" s JOIN "prisma_probe"."Merchant" m ON m.id=s."merchantId"
    WHERE s.id=${shop} AND s."userId"=m."userId" AND s.status='ACTIVE' AND m."canSell"
      AND m."approvalStatus"='APPROVED' AND s."deletedAt" IS NULL AND m."deletedAt" IS NULL FOR SHARE OF s,m`;
  if(!row||(!row.demo&&!row.approved))throw unavailable();
  // A synthetic owner must never receive a Firebase customer's conversation.
  const buyer=await tx.portfolioIdentity.findUniqueOrThrow({where:{id:a.id},select:{provider:true}});
  const channel=row.demo?'admin':'seller';
  const recipients=await tx.portfolioGrant.findMany({where:{portal:channel,enabled:true,
    identity:{enabled:true,provider:buyer.provider},...(row.demo?{kind:'owner'}:
      {kind:'member',shopId:shop,merchantId:row.merchantId,identityId:row.userId})},take:2});
  const g=recipients[0];
  if(recipients.length!==1||g.identityId===a.id||!(g.permissions as any[]).some(p=>
      p.path===(row.demo?'/operation':'/inventory')&&p.method==='POST'))throw unavailable();
  return {channel,recipient:g.identityId,name:row.name};
}
async function lookup(tx:Tx,a:Actor,t:Target){
  if(!!t.shop===!!t.thread)throw invalid();
  if(t.shop&&a.portal!=='customer')throw missing();
  const [room]=await tx.$queryRaw<Room[]>(Prisma.sql`${rooms(a)}
    AND ${t.thread?Prisma.sql`c.id=${t.thread}`:Prisma.sql`c."shopId"=${t.shop}`}`);
  if(!room&&t.thread)throw missing();
  return room;
}
async function route(tx:Tx,a:Actor,t:Target){
  const room=await lookup(tx,a,t);
  const shop=room?.shop??t.shop!;
  if(a.portal!=='customer')return {room,shop,channel:room.channel,recipient:a.id,name:room.name};
  const to=await destination(tx,a,shop);
  if(room){
    const [same]=await tx.$queryRaw`SELECT 1 FROM "prisma_probe"."PortfolioConversation"
      WHERE id=${room.id} AND "recipientId"=${to.recipient} AND channel=${to.channel}` as unknown[];
    if(!same)throw unavailable();
  }
  return {room,shop,...to};
}
export async function chatView(token:string|undefined,portal:Portal,input:unknown){
  const a=await access(token,portal);
  const parsed=query.safeParse(input);
  if(!parsed.success)throw invalid();
  const q=parsed.data;
  return db().$transaction(async tx=>{
    if(!q.thread&&!q.shop){
      if(q.before)throw invalid();
      return {rooms:await tx.$queryRaw<Room[]>(Prisma.sql`${rooms(a)} ORDER BY c."updatedAt" DESC,c.id`)};
    }
    const room=await lookup(tx,a,q);
    if(!room){
      if(q.before)throw invalid();
      const to=await destination(tx,a,q.shop!);
      return {room:{id:null,name:to.name,channel:to.channel,shop:q.shop},messages:[],older:false};
    }
    const messages=await tx.$queryRaw<{id:string;mine:boolean;text:string;image:boolean;createdAt:Date}[]>(Prisma.sql`
      SELECT id,"senderId"=${a.id} AS mine,body AS text,playable IS NOT NULL AS image,"createdAt"
      FROM "prisma_probe"."PortfolioChatMessage" WHERE "conversationId"=${room.id}
      ${q.before?Prisma.sql`AND sequence<(SELECT sequence FROM "prisma_probe"."PortfolioChatMessage"
        WHERE id=${q.before} AND "conversationId"=${room.id})`:Prisma.empty}
      ORDER BY sequence DESC LIMIT 41`);
    return {room,messages:messages.slice(0,40).reverse(),older:messages.length>40};
  },{isolationLevel:'RepeatableRead'});
}
function binding(a:Actor,t:Target,to:Awaited<ReturnType<typeof route>>){
  return JSON.stringify(['chat',a.digest,t.thread,t.shop,to.channel,to.recipient]);
}
export async function chatIntent(token:string|undefined,portal:Portal,input:unknown){
  const a=await access(token,portal,true);
  const parsed=z.object({...target,nonce:id,file:z.unknown()}).strict().safeParse(input);
  if(!parsed.success)throw invalid();
  const t=parsed.data;
  const to=await db().$transaction(tx=>route(tx,a,t));
  return imageTicket(binding(a,t,to),{productId:t.nonce,files:[t.file]});
}
export async function chatSend(token:string|undefined,portal:Portal,input:unknown,upload?:Upload){
  let a=await access(token,portal,true);
  const parsed=outgoing.safeParse(input);
  if(!parsed.success||(!parsed.data.text&&!upload))throw invalid();
  const t=parsed.data;
  let photo:Awaited<ReturnType<typeof decodePhotos>>[number]|undefined;
  let signed:string|undefined;
  if(upload){
    const to=await db().$transaction(tx=>route(tx,a,t));
    signed=binding(a,t,to);
    [photo]=await decodePhotos(signed,t.nonce,upload);
    a=await access(token,portal,true);
  }
  return db().$transaction(async tx=>{
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${a.id}),hashtext(${t.nonce}))::text`;
    const to=await route(tx,a,t);
    if(signed&&signed!==binding(a,t,to))throw unavailable();
    let thread=to.room?.id;
    if(!thread){
      const [created]=await tx.$queryRaw<{id:string}[]>`INSERT INTO "prisma_probe"."PortfolioConversation"
        (id,"buyerId","shopId","recipientId",channel) VALUES (${randomUUID()},${a.id},${to.shop},${to.recipient},${to.channel})
        ON CONFLICT ("buyerId","shopId") DO NOTHING RETURNING id`;
      thread=created?.id??(await route(tx,a,t)).room.id;
    }
    const [locked]=await tx.$queryRaw<Room[]>(Prisma.sql`${rooms(a)} AND c.id=${thread} FOR UPDATE OF c`);
    if(!locked)throw missing();
    const [previous]=await tx.$queryRaw<{id:string;matched:boolean}[]>`SELECT id,
      ("conversationId"=${thread} AND body=${t.text} AND original IS NOT DISTINCT FROM ${photo?.original??null}::bytea) AS matched
      FROM "prisma_probe"."PortfolioChatMessage" WHERE "senderId"=${a.id} AND nonce=${t.nonce}`;
    if(previous){
      if(!previous.matched)throw new ApiError(409,'chat-changed');
      return {thread,id:previous.id};
    }
    await allowCreate(tx,photo?photo.original.length+photo.playable.length:0);
    if(photo){
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(727323)::text`;
      const {bytes,maxBytes}=await usage(tx);
      if(bytes+photo.original.length+photo.playable.length>maxBytes*0.9)throw new ApiError(409,'media-quota');
    }
    const message=randomUUID();
    await tx.$executeRaw`INSERT INTO "prisma_probe"."PortfolioChatMessage"
      (id,"conversationId","senderId",nonce,body,"sourceType",original,playable)
      VALUES (${message},${thread},${a.id},${t.nonce},${t.text},${photo?.mime??null},${photo?.original??null},${photo?.playable??null})`;
    await tx.$executeRaw`UPDATE "prisma_probe"."PortfolioConversation" SET "updatedAt"=clock_timestamp() WHERE id=${thread}`;
    return {thread,id:message};
  },{timeout:15000});
}
export async function chatImage(token:string|undefined,portal:Portal,message:string,original:boolean){
  const a=await access(token,portal);
  if(!id.safeParse(message).success)throw missing();
  const [row]=await db().$queryRaw<{bytes:Uint8Array;mime:string}[]>(Prisma.sql`
    SELECT CASE WHEN ${original} THEN f.original ELSE f.playable END AS bytes,f."sourceType" AS mime
    FROM "prisma_probe"."PortfolioChatMessage" f WHERE f.id=${message} AND f.playable IS NOT NULL
    AND f."conversationId" IN (SELECT c.id ${visible(a)})
    ${original?Prisma.sql`AND f."senderId"=${a.id}`:Prisma.empty}`);
  if(!row)throw missing();
  return {mime:original?row.mime:'image/jpeg',content:Buffer.from(row.bytes)};
}
