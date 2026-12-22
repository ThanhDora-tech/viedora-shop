import {allowCreate} from './budget';
import {z} from 'zod';
import {db,ApiError,resolveSession,type Portal} from './backend';
import type {Prisma} from './.runtime/generated/client';

type Tx=Prisma.TransactionClient;
const label=z.string().normalize().trim().min(1).max(120).regex(/^[^\p{Cc}]+$/u);
const idList=z.array(z.uuid()).max(10).refine(ids=>new Set(ids).size===ids.length);
export const details={
  brandId:z.uuid().nullable().optional(),
  categoryIds:idList.optional(),
  attributes:z.array(z.object({name:label,value:label}).strict()).max(20)
    .refine(rows=>new Set(rows.map(r=>r.name.toLowerCase())).size===rows.length).optional()
};
const record=z.object({kind:z.enum(['category','brand','attribute']),name:label}).strict();
const selection={where:{deletedAt:null},select:{id:true,name:true},orderBy:{name:'asc'}} as const;
export async function choices(tx:Tx){
  const [categories,brands,attributes]=await Promise.all([tx.category.findMany(selection),
    tx.brand.findMany(selection),tx.attribute.findMany(selection)]);
  return {categories,brands,attributes};
}
export async function validateDetails(tx:Tx,c:{brandId?:string|null;categoryIds?:string[];attributes?:{name:string;value:string}[]}){
  const invalid=()=>new ApiError(400,'catalog-reference');
  if(c.brandId&&!await tx.brand.count({where:{id:c.brandId,deletedAt:null}}))throw invalid();
  if(c.categoryIds?.length&&await tx.category.count({where:{deletedAt:null,id:{in:c.categoryIds}}})!==c.categoryIds.length)throw invalid();
  if(c.attributes?.length&&await tx.attribute.count({where:{deletedAt:null,name:{in:c.attributes.map(a=>a.name)}}})!==c.attributes.length)
    throw invalid();
}
async function owner(token:string|undefined,portal:Portal){
  if(portal!=='admin'||process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')
    throw new ApiError(403,'permission');
  const actor=await resolveSession(token,portal,'/operation','POST');
  if(actor.kind!=='owner')throw new ApiError(403,'permission');
  return actor.id;
}
export async function catalogOptions(token:string|undefined,portal:Portal){
  await owner(token,portal);
  return choices(db());
}
export async function addCatalogOption(token:string|undefined,portal:Portal,body:unknown){
  const createdById=await owner(token,portal);
  const parsed=record.safeParse(body);
  if(!parsed.success)throw new ApiError(400,'catalog-input');
  const {kind,name}=parsed.data;
  return db().$transaction(async tx=>{
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(727324)::text`;
    const where={name:{equals:name,mode:'insensitive' as const}};
    const exists=kind==='category'?await tx.category.count({where}):kind==='attribute'?await tx.attribute.count({where}):await tx.brand.count({where});
    if(exists)throw new ApiError(409,'catalog-duplicate');
    await allowCreate(tx);
    const data={name,createdById};
    const row=kind==='category'?await tx.category.create({data}):kind==='attribute'?await tx.attribute.create({data}):
      await tx.brand.create({data:{...data,logo:''}});
    await tx.portfolioAudit.create({data:{actorId:createdById,operation:'add-'+kind,target:row.id,before:'NEW'}});
    return {id:row.id,name:row.name};
  });
}
