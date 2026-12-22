import {allowCreate,limits} from './budget';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {db,ApiError,resolveSession,type Portal} from './backend';
import {Prisma} from './.runtime/generated/client';

const fields={
  title:z.string().trim().min(1).max(120).regex(/^[^\p{Cc}]+$/u),
  content:z.string().trim().min(1).max(16000).regex(/^[^\x00-\x08\x0B\x0C\x0E-\x1F]+$/u),
  visibility:z.enum(['private','public-sample'])
};
const ref={id:z.uuid(),version:z.int().positive()};
const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('add'),...fields}).strict(),
  z.object({action:z.literal('replace'),...ref,...fields}).strict(),
  z.object({action:z.literal('delete'),...ref}).strict()
]);
type Document={id:string;title:string;content:string;visibility:string;version:number};
async function admin(token:string|undefined,portal:Portal,write=false){
  if(portal!=='admin'||process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')
    throw new ApiError(403,'permission');
  const actor=await resolveSession(token,portal,write?'/operation':'/orders',write?'POST':'GET');
  if(actor.kind!=='owner'&&(write||actor.kind!=='demo'))throw new ApiError(403,'permission');
  return actor;
}
// Keep each identity provider separate, including Preview test identities.
export function published(actor:string){
  return Prisma.sql`JOIN "prisma_probe"."PortfolioIdentity" o ON o.id=d."ownerId" AND o.enabled
    JOIN "prisma_probe"."PortfolioGrant" g ON g."identityId"=o.id AND g.enabled AND g.kind='owner' AND g.portal='admin'
    JOIN "prisma_probe"."PortfolioIdentity" viewer ON viewer.provider=o.provider AND viewer.id=${actor} AND viewer.enabled
    WHERE d.visibility='public-sample'`;
}
export async function knowledge(token:string|undefined,portal:Portal){
  const a=await admin(token,portal);
  const owner=a.kind==='owner';
  if(owner)return {owner,documents:await db().$queryRaw<Document[]>`SELECT id,title,content,visibility,version
    FROM "prisma_probe"."PortfolioKnowledge" WHERE "ownerId"=${a.id} ORDER BY "updatedAt" DESC,id`};
  const documents=await db().$queryRaw<{title:string;content:string}[]>(Prisma.sql`
    SELECT d.title,d.content FROM "prisma_probe"."PortfolioKnowledge" d ${published(a.id)} ORDER BY d.title`);
  return {owner,documents};
}
export async function changeKnowledge(token:string|undefined,portal:Portal,input:unknown){
  const a=await admin(token,portal,true);
  const parsed=command.safeParse(input);
  if(!parsed.success)throw new ApiError(400,'document-input');
  const c=parsed.data;
  return db().$transaction(async tx=>{
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${a.id}),727326)::text`;
    const grant=await tx.portfolioSession.count({where:{digest:a.digest,revokedAt:null,expiresAt:{gt:new Date()},
      identity:{enabled:true,grants:{some:{id:a.grant.id,portal:'admin',enabled:true,kind:'owner'}}}}});
    if(!grant)throw new ApiError(403,'permission');
    const id=c.action==='add'?randomUUID():c.id;
    if(c.action==='add'){
      await allowCreate(tx,65536);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(727331)::text`;
      const [n]=await tx.$queryRaw<{total:number}[]>`SELECT count(*)::int AS total FROM "prisma_probe"."PortfolioKnowledge"`;
      if(n.total>=limits.documents*.9)throw new ApiError(409,'document-limit');
      await tx.$executeRaw`INSERT INTO "prisma_probe"."PortfolioKnowledge" (id,"ownerId",title,content,visibility)
        VALUES (${id},${a.id},${c.title},${c.content},${c.visibility})`;
    }else{
      const changed=c.action==='delete'?
        await tx.$executeRaw`DELETE FROM "prisma_probe"."PortfolioKnowledge" WHERE id=${id} AND "ownerId"=${a.id} AND version=${c.version}`:
        await tx.$executeRaw`UPDATE "prisma_probe"."PortfolioKnowledge" SET title=${c.title},content=${c.content},
          visibility=${c.visibility},version=version+1,"updatedAt"=clock_timestamp()
          WHERE id=${id} AND "ownerId"=${a.id} AND version=${c.version}`;
      if(!changed)throw new ApiError(409,'document-changed');
    }
    await tx.portfolioAudit.create({data:{actorId:a.id,operation:'knowledge-'+c.action,target:id,before:c.action==='add'?'NEW':String(c.version)}});
    return {id};
  });
}
