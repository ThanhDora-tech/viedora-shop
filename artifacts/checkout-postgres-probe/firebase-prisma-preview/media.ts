import {allowCreate,reserve} from './budget';
import {createHash,createHmac,timingSafeEqual,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {z} from 'zod';
import {ApiError,db,resolveSession,type Portal} from './backend';
import type {Prisma} from './.runtime/generated/client';

const MiB=1024*1024;
const envelope=z.object({orderItemId:z.uuid(),size:z.int().positive().max(3*MiB),
  mime:z.enum(['image/jpeg','image/png','video/mp4']),hash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
type Meta=z.infer<typeof envelope>;
export type Prepared={userId:string;metadata:Meta;original:Buffer;playable:Buffer};
const maxBytes=24*MiB;
const invalid=()=>new ApiError(422,'media-invalid');
function sign(digest:string,metadata:Meta,expires:number) {
  const key=process.env.VIEDORA_CUSTOMER_SESSION_KEY??'';
  if(!/^[a-f0-9]{64}$/.test(key))throw new ApiError(503,'media-key');
  return createHmac('sha256',Buffer.from(key,'hex')).update(JSON.stringify(['review-file-v1',digest,metadata,expires])).digest();
}
async function authorize(token:string|undefined,portal:Portal,raw:unknown) {
  if(portal!=='customer'||process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')
    throw new ApiError(403,'media-scope');
  const actor=await resolveSession(token,portal,'/checkout','POST');
  const parsed=envelope.safeParse(raw);
  if(!parsed.success)throw invalid();
  const metadata=parsed.data;
  const item=await db().orderItem.findFirst({where:{id:metadata.orderItemId,
    order:{deletedAt:null,userId:actor.id,status:'COMPLETED',paymentStatus:'SUCCESS'}},
    select:{shopId:true,order:{select:{shopId:true}}}});
  if(!item||item.shopId!==item.order.shopId)throw new ApiError(404,'order-item');
  return {actor,metadata};
}
export async function mediaIntent(token:string|undefined,portal:Portal,raw:unknown) {
  const {actor,metadata}=await authorize(token,portal,raw);
  const expires=Date.now()+180000;
  return {expires,signature:sign(actor.digest,metadata,expires).toString('hex')};
}
export function transcode(original:Buffer,mime:string):Promise<Buffer>{
  const script=process.env.VERCEL==='1'?join(process.cwd(),'private-media','media-worker.cjs'):
    join(process.cwd(),process.cwd().endsWith('firebase-prisma-preview')?'':'artifacts/checkout-postgres-probe/firebase-prisma-preview','media-worker.cjs');
  return new Promise((resolve,reject)=>{
    const child=execFile(process.execPath,[script,mime],{windowsHide:true,timeout:25000,killSignal:'SIGKILL',
      maxBuffer:3*MiB,encoding:'buffer',env:process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{}},
      (error,bytes)=>{
        if(error?.code===2||error?.code===3)return reject(invalid());
        if(error||!bytes.length)return reject(new ApiError(503,'media-worker'));
        resolve(bytes);
      });
    child.stdin?.on('error',()=>{}).end(original);
  });
}
export async function prepareMedia(token:string|undefined,portal:Portal,raw:unknown,proof:any,original:Buffer):Promise<Prepared>{
  const {actor,metadata}=await authorize(token,portal,raw);
  if(!Number.isSafeInteger(proof?.expires)||proof.expires<Date.now()||proof.expires>Date.now()+180000||
    typeof proof.signature!=='string'||!/^[0-9a-f]{64}$/.test(proof.signature)||
    !timingSafeEqual(Buffer.from(proof.signature,'hex'),sign(actor.digest,metadata,proof.expires)))
    throw new ApiError(403,'media-expired');
  if(original.length!==metadata.size||createHash('sha256').update(original).digest('hex')!==metadata.hash)throw invalid();
  const mime=metadata.mime;
  if(mime==='image/png'?!original.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):
    mime==='image/jpeg'?original[0]!==255||original[1]!==216||original[2]!==255:
    original.toString('latin1',4,8)!=='ftyp')throw invalid();
  await allowCreate(db(),original.length+3*MiB);
  if(mime==='video/mp4')await reserve('video');
  const playable=await transcode(original,mime);
  return {userId:actor.id,metadata,original,playable};
}
type Tx=Prisma.TransactionClient;
export async function usage(tx:Tx){
  const [row]=await tx.$queryRaw<{bytes:bigint}[]>`SELECT
    (SELECT COALESCE(sum(octet_length(original)+octet_length(playable)),0) FROM "prisma_probe"."PortfolioReviewMedia")+
    (SELECT COALESCE(sum(octet_length(original)+octet_length(playable)),0) FROM "prisma_probe"."PortfolioProductImage")+
    (SELECT COALESCE(sum(octet_length(original)+octet_length(playable)),0) FROM "prisma_probe"."PortfolioChatMessage") AS bytes`;
  const bytes=Number(row.bytes);
  return {bytes,maxBytes,warning:bytes>=maxBytes*0.8};
}
export async function saveMedia(tx:Tx,userId:string,orderItemId:string,reviewId:string,media?:Prepared,remove?:string){
  if(!media&&!remove)return;
  if(media&&(media.userId!==userId||media.metadata.orderItemId!==orderItemId))throw new ApiError(403,'media-scope');
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(727323)::text`;
  if(remove){
    const deleted=await tx.$executeRaw`DELETE FROM "prisma_probe"."PortfolioReviewMedia"
      WHERE id=${remove} AND "reviewId"=${reviewId} AND "userId"=${userId}`;
    if(!deleted)throw new ApiError(404,'media');
  }
  if(media){
    const {metadata,original,playable}=media;
    const old=await tx.$queryRaw<{hash:string}[]>`SELECT "sourceHash" AS hash FROM "prisma_probe"."PortfolioReviewMedia" WHERE "reviewId"=${reviewId}`;
    if(!old.some(r=>r.hash===metadata.hash)){
      if(old.length>=3)throw new ApiError(409,'media-count');
      const {bytes}=await usage(tx);
      if(bytes+original.length+playable.length>maxBytes*0.9)throw new ApiError(409,'media-quota');
      await tx.$executeRaw`INSERT INTO "prisma_probe"."PortfolioReviewMedia"
        (id,"reviewId","userId","sourceType","sourceHash",original,playable) VALUES
        (${randomUUID()},${reviewId},${userId},${metadata.mime},${metadata.hash},${original},${playable})`;
    }
  }
  const files=await tx.$queryRaw<{id:string;mime:string}[]>`SELECT id,"sourceType" AS mime
    FROM "prisma_probe"."PortfolioReviewMedia" WHERE "reviewId"=${reviewId} AND "userId"=${userId} ORDER BY "createdAt",id`;
  const mediaUrls=files.map(x=>'/api/firebase-preview/media?id='+x.id+'&kind='+(x.mime==='video/mp4'?'video':'image'));
  await tx.review.update({where:{id:reviewId,userId},data:{mediaUrls}});
}
export async function readMedia(token:string|undefined,portal:Portal,id:string,source:boolean){
  if(portal!=='customer')throw new ApiError(403,'media-scope');
  const {id:userId}=await resolveSession(token,portal);
  if(!z.uuid().safeParse(id).success)throw new ApiError(404,'media');
  const [row]=await db().$queryRaw<{mime:string;content:Uint8Array}[]>`SELECT m."sourceType" AS mime,
    CASE WHEN ${source} THEN m.original ELSE m.playable END AS content
    FROM "prisma_probe"."PortfolioReviewMedia" m
    JOIN "prisma_probe"."Review" r ON r.id=m."reviewId" AND r."userId"=m."userId"
    JOIN "prisma_probe"."Order" o ON o.id=r."orderId" AND o."userId"=r."userId"
    WHERE m.id=${id} AND r."userId"=${userId} AND r."deletedAt" IS NULL AND o."deletedAt" IS NULL AND o.status='COMPLETED'`;
  if(!row)throw new ApiError(404,'media');
  return {mime:source?row.mime:row.mime==='video/mp4'?'video/mp4':'image/jpeg',content:Buffer.from(row.content)};
}
