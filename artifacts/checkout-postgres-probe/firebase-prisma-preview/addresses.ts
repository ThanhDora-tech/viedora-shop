import {allowCreate} from './budget';
import {z} from 'zod';
import {db,resolveSession,ApiError,type Portal} from './backend';
import type {Prisma} from './.runtime/generated/client';
import {area,addressFor} from './shipping';

const fields={
  name:z.string().trim().min(1).max(100),
  phone:z.string().trim().regex(/^(0|\+84)\d{9}$/),
  street:z.string().trim().min(1).max(400),
  region:area,
};
const ref={id:z.uuid(),version:z.int().positive()};
export function savedReference(body:{addressId?:unknown;addressVersion?:unknown}){
  if(body.addressId===undefined&&body.addressVersion===undefined)return;
  const parsed=z.object(ref).safeParse({id:body.addressId,version:body.addressVersion});
  if(!parsed.success)throw new ApiError(400,'address-input');
  return parsed.data;
}
export async function verifySaved(tx:Prisma.TransactionClient,who:string,saved:{id:string;version:number},
  destination:ReturnType<typeof addressFor>,receiver?:{name:string;phone:string;address:string}){
  const [row]=await tx.$queryRaw<Row[]>`SELECT * FROM "prisma_probe"."PortfolioAddress"
    WHERE "identityId"=${who} AND id=${saved.id} FOR SHARE`;
  if(!row)throw new ApiError(404,'address-missing');
  if(row.version!==saved.version||destination.provinceId!==row.provinceId||destination.districtId!==row.districtId||
    destination.wardId!==row.wardId||receiver&&(receiver.phone!==row.phone||receiver.name!==row.name||
      receiver.address!==addressFor({provinceId:row.provinceId,districtId:row.districtId,wardId:row.wardId},row.street).address))
    throw new ApiError(409,'address-conflict');
}
const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('create'),id:z.uuid(),...fields}).strict(),
  z.object({action:z.literal('edit'),...ref,...fields}).strict(),
  z.object({action:z.literal('default'),...ref}).strict(),
  z.object({action:z.literal('delete'),...ref}).strict(),
]);
type Row={id:string;name:string;phone:string;street:string;provinceId:number;districtId:number;wardId:number;version:number;isDefault:boolean};
async function owner(token:string|undefined,portal:Portal){
  if(portal!=='customer'||process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')
    throw new ApiError(403,'permission');
  const actor=await resolveSession(token,portal,'/checkout','POST');
  if(actor.kind!=='member')throw new ApiError(403,'address-private');
  return actor.id;
}
async function list(tx:Prisma.TransactionClient,who:string){
  const rows=await tx.$queryRaw<Row[]>`SELECT id,name,phone,street,"provinceId","districtId","wardId",version,"isDefault"
    FROM "prisma_probe"."PortfolioAddress" WHERE "identityId"=${who}
    ORDER BY "isDefault" DESC,"createdAt",id`;
  return rows.map(({provinceId,districtId,wardId,...r})=>{
    const region={provinceId,districtId,wardId};
    return {...r,region,full:addressFor(region,r.street).address};
  });
}
export async function addressBook(token:string|undefined,portal:Portal){
  return list(db(),await owner(token,portal));
}
export async function changeAddress(token:string|undefined,portal:Portal,input:unknown){
  const who=await owner(token,portal);
  const parsed=command.safeParse(input);
  if(!parsed.success)throw new ApiError(400,'address-input');
  const c=parsed.data;
  if(c.action==='create')await allowCreate(db());
  if(c.action==='create'||c.action==='edit')addressFor(c.region,c.street);
  return db().$transaction(async tx=>{
    // Serialize default changes and deletion of the last entry for this buyer.
    const locked=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "prisma_probe"."PortfolioIdentity"
      WHERE id=${who} AND enabled FOR UPDATE`;
    if(!locked.length)throw new ApiError(401,'session');
    const rows=await list(tx,who);
    const current=rows.find(row=>row.id===c.id);
    if(c.action==='create'){
      if(current){
        if(current.name===c.name&&current.street===c.street&&current.phone===c.phone&&
          current.full===addressFor(c.region,c.street).address)return rows;
        throw new ApiError(409,'address-conflict');
      }
      const inserted=await tx.$executeRaw`INSERT INTO "prisma_probe"."PortfolioAddress"
        (id,"identityId",name,phone,street,"provinceId","districtId","wardId","isDefault")
        VALUES (${c.id},${who},${c.name},${c.phone},${c.street},${c.region.provinceId},${c.region.districtId},${c.region.wardId},${!rows.length})
        ON CONFLICT (id) DO NOTHING`;
      if(!inserted)throw new ApiError(409,'address-conflict');
    }else{
      if(!current)throw new ApiError(404,'address-missing');
      if(current.version!==c.version)throw new ApiError(409,'address-conflict');
      if(c.action==='edit'){
        await tx.$executeRaw`UPDATE "prisma_probe"."PortfolioAddress" SET name=${c.name},phone=${c.phone},street=${c.street},
          "provinceId"=${c.region.provinceId},"districtId"=${c.region.districtId},"wardId"=${c.region.wardId},version=version+1
          WHERE "identityId"=${who} AND id=${c.id}`;
      }else if(c.action==='delete'){
        await tx.$executeRaw`DELETE FROM "prisma_probe"."PortfolioAddress" WHERE "identityId"=${who} AND id=${c.id}`;
        if(current.isDefault&&rows.length>1)
          await tx.$executeRaw`UPDATE "prisma_probe"."PortfolioAddress" SET "isDefault"=true,version=version+1
            WHERE "identityId"=${who} AND id=${rows[1].id}`;
      }else if(!current.isDefault){
        await tx.$executeRaw`UPDATE "prisma_probe"."PortfolioAddress" SET "isDefault"=false,version=version+1
          WHERE "identityId"=${who} AND "isDefault"`;
        await tx.$executeRaw`UPDATE "prisma_probe"."PortfolioAddress" SET "isDefault"=true,version=version+1
          WHERE "identityId"=${who} AND id=${c.id}`;
      }
    }
    return list(tx,who);
  },{timeout:12000});
}
