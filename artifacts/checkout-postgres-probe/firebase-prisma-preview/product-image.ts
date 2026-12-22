import {allowCreate} from './budget';
import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {db,ApiError,resolveSession,type Portal} from './backend';
import {transcode,usage} from './media';
import type {Prisma} from './.runtime/generated/client';
const hash=z.string().regex(/^[0-9a-f]{64}$/);
const max=3*1024*1024;
const prefix='/api/firebase-preview/product-image?id=';
const descriptor=z.object({hash,size:z.int().positive().max(max),mime:z.enum(['image/png','image/jpeg'])}).strict();
const meta=z.object({productId:z.uuid(),files:z.array(descriptor).min(1).max(4)}).strict()
  .refine(v=>v.files.reduce((n,f)=>n+f.size,0)<=max&&new Set(v.files.map(f=>f.hash)).size===v.files.length);
export const refs=z.array(z.union([hash,z.string().startsWith(prefix).refine(s=>z.uuid().safeParse(s.slice(prefix.length)).success)]))
  .max(4).refine(r=>new Set(r).size===r.length);
type Meta=z.infer<typeof meta>;
type Photo={original:Buffer;playable:Buffer;hash:string;mime:string};
export type Upload={proof:unknown;files:Buffer[]};
const ticket=z.object({meta,expires:z.int(),signature:hash}).strict();
const invalid=()=>new ApiError(422,'media-invalid');
function sign(digest:string,data:Meta,expires:number){
  const key=process.env.VIEDORA_CUSTOMER_SESSION_KEY??'';
  if(!/^[a-f0-9]{64}$/.test(key))throw new ApiError(503,'media-key');
  return createHmac('sha256',Buffer.from(key,'hex')).update(JSON.stringify(['catalog-v1',digest,data,expires])).digest();
}
export function imageTicket(digest:string,body:unknown){
  const result=meta.safeParse(body);
  if(!result.success)throw invalid();
  const expires=Date.now()+180000;
  return {meta:result.data,expires,signature:sign(digest,result.data,expires).toString('hex')};
}
export async function decodePhotos(digest:string,productId:string,upload:Upload){
  const result=ticket.safeParse(upload.proof);
  if(!result.success)throw invalid();
  const {meta,expires,signature}=result.data;
  if(meta.productId!==productId||expires<Date.now()||expires>Date.now()+180000||
    !timingSafeEqual(Buffer.from(signature,'hex'),sign(digest,meta,expires)))throw new ApiError(403,'media-expired');
  if(meta.files.length!==upload.files.length)throw invalid();
  const photos:Photo[]=[];
  for(const [i,file] of meta.files.entries()){
    const bytes=upload.files[i];
    if(bytes.length!==file.size||file.hash!==createHash('sha256').update(bytes).digest('hex'))throw invalid();
    if(file.mime==='image/png'?!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):
      bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)throw invalid();
    await allowCreate(db(),bytes.length+3*1024*1024);
    photos.push({...file,original:bytes,playable:await transcode(bytes,file.mime)});
  }
  return photos;
}
export async function savePhotos(tx:Prisma.TransactionClient,productId:string,images:string[],photos:Photo[]){
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(727323)::text`;
  const old=await tx.$queryRaw<{id:string;hash:string}[]>`SELECT id,"sourceHash" AS hash
    FROM "prisma_probe"."PortfolioProductImage" WHERE "productId"=${productId}`;
  const keep=old.filter(p=>images.includes(prefix+p.id));
  const newRefs=images.filter(s=>!s.startsWith(prefix));
  if(keep.length+photos.length!==images.length||photos.some(p=>!newRefs.includes(p.hash))||
    newRefs.length!==photos.length||keep.some(p=>newRefs.includes(p.hash)))throw invalid();
  for(const row of old)if(!keep.includes(row))await tx.$executeRaw`DELETE FROM "prisma_probe"."PortfolioProductImage"
    WHERE "productId"=${productId} AND id=${row.id}`;
  const {bytes,maxBytes}=await usage(tx);
  if(photos.length&&bytes+photos.reduce((n,p)=>n+p.original.length+p.playable.length,0)>maxBytes*0.9)
    throw new ApiError(409,'media-quota');
  const urls=new Map<string,string>();
  for(const photo of photos){
    const id=randomUUID();
    await tx.$executeRaw`INSERT INTO "prisma_probe"."PortfolioProductImage" (id,"productId","sourceHash","sourceType",original,playable)
      VALUES (${id},${productId},${photo.hash},${photo.mime},${photo.original},${photo.playable})`;
    urls.set(photo.hash,prefix+id);
  }
  await tx.product.update({where:{id:productId},data:{images:images.map(s=>urls.get(s)??s)}});
}
export async function readPhoto(token:string|undefined,portal:Portal,id:string,original:boolean){
  if(!z.uuid().safeParse(id).success||process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1'||
      portal==='admin'||(original&&portal!=='seller'))throw new ApiError(404,'image');
  const actor=portal==='seller'?await resolveSession(token,portal):null;
  if(actor&&actor.kind!=='member')throw new ApiError(403,'permission');
  const [row]=await db().$queryRaw<{mime:string;content:Uint8Array}[]>`SELECT f."sourceType" AS mime,
    CASE WHEN ${original} THEN f.original ELSE f.playable END AS content FROM "prisma_probe"."PortfolioProductImage" f
    JOIN "prisma_probe"."Product" p ON p.id=f."productId"
    JOIN "prisma_probe"."Shop" s ON s.id=p."shopId" JOIN "prisma_probe"."Merchant" m ON m.id=s."merchantId"
    JOIN "prisma_probe"."PortfolioGrant" g ON g."shopId"=s.id AND g."merchantId"=m.id AND g."identityId"=s."userId"
    JOIN "prisma_probe"."PortfolioIdentity" i ON i.id=g."identityId"
    WHERE f.id=${id} AND ${prefix+id}=ANY(p.images) AND p."deletedAt" IS NULL
      AND s."deletedAt" IS NULL AND s.status='ACTIVE' AND s."userId"=m."userId"
      AND m."deletedAt" IS NULL AND m."canSell" AND m."approvalStatus"='APPROVED'
      AND i.enabled AND g.enabled AND g.portal='seller' AND g.kind='member'
      AND ((${portal}='customer' AND p.status='ACTIVE' AND p."isApproved" AND NOT p."isHidden")
        OR (${portal}='seller' AND g.id=${actor?.grant.id??''} AND i.id=${actor?.id??''}))`;
  if(!row)throw new ApiError(404,'image');
  return {mime:original?row.mime:'image/jpeg',content:Buffer.from(row.content)};
}
