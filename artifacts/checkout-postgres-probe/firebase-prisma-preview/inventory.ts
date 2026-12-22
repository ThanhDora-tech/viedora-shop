import {allowCreate} from './budget';
import {z} from 'zod';
import {db,digest,ApiError,resolveSession,type Portal} from './backend';
import {area,addressFor,locations} from './shipping';
import {details,choices,validateDetails} from './catalog-options';
import {imageTicket,refs,decodePhotos,savePhotos,type Upload} from './product-image';
import {valuesFor,maxSKUs} from './overrides/lib/variant-values';
import {Prisma} from './.runtime/generated/client';
type Tx=Prisma.TransactionClient;
type Actor=Awaited<ReturnType<typeof resolveSession>>;
const text=(limit:number)=>z.string().trim().normalize().min(1).max(limit).regex(/^[^\p{Cc}]+$/u);
const version=z.string().regex(/^[a-f0-9]{64}$/);
const shopInput=z.object({action:z.literal('shop'),version,name:text(150),description:z.string().trim().max(2000),region:area}).strict();
const productInput=z.object({action:z.literal('product'),id:z.uuid(),version:version.nullable(),name:text(200),
  ...details,images:refs.optional(),
  description:z.string().trim().min(1).max(5000),weightGram:z.int().min(1).max(50000),
  status:z.enum(['DRAFT','ACTIVE','INACTIVE']),
  variants:z.array(z.object({value:text(40),options:z.array(text(80)).min(1).max(maxSKUs)}).strict()).max(3),
  skus:z.array(z.object({value:z.string().normalize().max(500),price:z.int().positive().max(1000000000),
    stock:z.int().nonnegative().max(1000000)}).strict()).min(1).max(maxSKUs)
}).strict();
const command=z.discriminatedUnion('action',[shopInput,productInput]);
const shopSelect={id:true,name:true,description:true,pickupProvinceId:true,pickupDistrictId:true,pickupWardId:true,updatedAt:true} as const;
const productSelect={id:true,name:true,description:true,status:true,weightGram:true,isHidden:true,isApproved:true,
  images:true,attributes:true,brandId:true,categories:{select:{id:true},orderBy:{id:'asc'}},
  variants:true,updatedAt:true,skus:{where:{deletedAt:null},orderBy:{id:'asc'},select:{id:true,value:true,price:true,stock:true,updatedAt:true}}} as const;
type Product=Prisma.ProductGetPayload<{select:typeof productSelect}>;
const stamp=(row:object)=>digest(JSON.stringify(row));
async function seller(token:string|undefined,portal:Portal,write:boolean){
  if(portal!=='seller'||process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')
    throw new ApiError(403,'permission');
  const actor=await resolveSession(token,portal,write?'/inventory':'/orders',write?'POST':'GET');
  if(actor.kind!=='member'||!actor.grant.shopId||!actor.grant.merchantId)throw new ApiError(403,'permission');
  return actor;
}
export async function scope(tx:Tx,actor:Actor,write:boolean){
  const {merchantId,shopId}=actor.grant;
  if(write){
    // Match checkout and suspension lock order. Recheck the live grant after waiting.
    await tx.$queryRaw`SELECT id FROM "prisma_probe"."Merchant" WHERE id=${merchantId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "prisma_probe"."Shop" WHERE id=${shopId} FOR UPDATE`;
  }
  const grant=await tx.portfolioGrant.findFirst({where:{id:actor.grant.id,portal:'seller',kind:'member',identityId:actor.id,
    enabled:true,merchantId,shopId,identity:{enabled:true,sessions:{some:{digest:actor.digest,revokedAt:null,expiresAt:{gt:new Date()}}}}}});
  if(!grant)throw new ApiError(403,'permission');
  const shop=await tx.shop.findUnique({where:{id:shopId!,merchantId:merchantId!,userId:actor.id,deletedAt:null,status:'ACTIVE',
    merchant:{userId:actor.id,canSell:true,approvalStatus:'APPROVED',deletedAt:null}},select:shopSelect});
  if(!shop)throw new ApiError(403,'shop');
  const editable=(grant.permissions as any[]).some(p=>p.path==='/inventory'&&p.method==='POST')&&
    !!await tx.portfolioAudit.count({where:{operation:'merchant-approve',target:merchantId!}});
  if(write&&!editable)throw new ApiError(403,'permission');
  const region={provinceId:shop.pickupProvinceId??0,districtId:shop.pickupDistrictId??0,wardId:shop.pickupWardId??0};
  return {shop:{id:shop.id,name:shop.name,description:shop.description,region,version:stamp(shop)},editable};
}
async function holds(tx:Tx,ids:string[]){
  if(!ids.length)return new Map<string,number>();
  const rows=await tx.portfolioResourceHold.groupBy({by:['resource'],where:{kind:'INVENTORY',state:'HELD',resource:{in:ids}},_sum:{amount:true}});
  return new Map(rows.map(row=>[row.resource,row._sum.amount??0]));
}
function present(product:Product,reserved:Map<string,number>){
  return {...product,version:stamp(product),skus:product.skus.map(s=>({...s,held:reserved.get(s.id)??0}))};
}
export async function inventoryView(token:string|undefined,portal:Portal){
  const actor=await seller(token,portal,false);
  return db().$transaction(async tx=>{
    const access=await scope(tx,actor,false);
    const products=await tx.product.findMany({where:{shopId:access.shop.id,deletedAt:null},select:productSelect,orderBy:[{updatedAt:'desc'},{id:'asc'}]});
    const reserved=await holds(tx,products.flatMap(p=>p.skus.map(s=>s.id)));
    return {...access,options:await choices(tx),products:products.map(p=>present(p,reserved))};
  },{isolationLevel:'RepeatableRead',timeout:12000});
}
function productLocation(region:{provinceId:number;districtId:number;wardId:number}){
  const {provinceId,districtId,wardId}=addressFor(region,'');
  return {provinceId,districtId,wardId,provinceName:locations().find(p=>p.id===provinceId)!.name,
    districtName:locations(provinceId).find(p=>p.id===districtId)!.name,
    wardName:locations(provinceId,districtId).find(p=>p.id===wardId)!.name};
}
async function saveProduct(tx:Tx,actor:Actor,shop:Awaited<ReturnType<typeof scope>>['shop'],c:z.infer<typeof productInput>){
  const values=valuesFor(c.variants);
  const next=new Map(c.skus.map(s=>[s.value,s]));
  if(!values||values.length!==c.skus.length||values.some(v=>!next.has(v)))throw new ApiError(400,'variants');
  const fields={name:c.name,description:c.description,weightGram:c.weightGram,status:c.status,
    brandId:c.brandId,attributes:c.attributes,
    basePrice:Math.min(...c.skus.map(s=>s.price)),variants:c.variants,isApproved:c.status==='ACTIVE',
    ...productLocation(shop.region)};
  if(c.version===null){
    await tx.product.create({data:{...fields,id:c.id,shopId:shop.id,createdById:actor.id,images:[],attributes:c.attributes??[],
      categories:{connect:c.categoryIds?.map(id=>({id}))??[]},
      skus:{createMany:{data:c.skus.map(s=>({...s,createdById:actor.id}))}}}});
  }else{
    await tx.$queryRaw`SELECT id FROM "prisma_probe"."Product" WHERE id=${c.id} AND "shopId"=${shop.id} FOR UPDATE`;
    await tx.$queryRaw`SELECT s.id FROM "prisma_probe"."SKU" s JOIN "prisma_probe"."Product" p ON p.id=s."productId"
      WHERE p.id=${c.id} AND p."shopId"=${shop.id} ORDER BY s.id FOR UPDATE OF s`;
    const old=await tx.product.findUnique({where:{id:c.id,shopId:shop.id,deletedAt:null},select:productSelect});
    if(!old)throw new ApiError(404,'product');
    if(old.status==='BANNED'||old.isHidden||old.status==='ACTIVE'&&!old.isApproved)throw new ApiError(403,'moderated');
    if(c.version!==stamp(old))throw new ApiError(409,'changed');
    const reserved=await holds(tx,old.skus.map(s=>s.id));
    const remove:string[]=[];
    for(const sku of old.skus){
      const data=next.get(sku.value);
      if((reserved.get(sku.id)??0)>(data?.stock??0))throw new ApiError(409,'held');
      if(!data)remove.push(sku.id);
    }
    if(remove.length){
      const open=await tx.$queryRaw<{id:string}[]>`SELECT i.id FROM "prisma_probe"."InventoryReservationItem" i
        JOIN "prisma_probe"."InventoryReservation" r ON r.id=i."reservationId"
        JOIN "prisma_probe"."Order" o ON o.id=r."orderId"
        WHERE i."skuId"=ANY(${remove}::text[]) AND r.status='RESERVED' AND o.status NOT IN ('COMPLETED','CANCELLED') LIMIT 1`;
      if(open.length)throw new ApiError(409,'held');
      await tx.sKU.updateMany({where:{productId:c.id,id:{in:remove}},data:{deletedAt:new Date(),deletedById:actor.id}});
    }
    await tx.product.update({where:{id:c.id,shopId:shop.id},data:{...fields,updatedById:actor.id,
      ...(c.categoryIds?{categories:{set:c.categoryIds.map(id=>({id}))}}:{})}});
    for(const sku of c.skus){
      const prior=old.skus.find(s=>s.value===sku.value);
      if(prior&&prior.price===sku.price&&prior.stock===sku.stock)continue;
      await tx.sKU.upsert({where:{productId_value:{productId:c.id,value:sku.value}},
        update:{price:sku.price,stock:sku.stock,deletedAt:null,deletedById:null,updatedById:actor.id},
        create:{...sku,productId:c.id,createdById:actor.id}});
    }
  }
  return c.id;
}
export async function productImageIntent(token:string|undefined,portal:Portal,body:unknown){
  const actor=await seller(token,portal,true);
  const ticket=imageTicket(actor.digest,body);
  const access=await scope(db(),actor,false);
  if(!access.editable)throw new ApiError(403,'permission');
  const existing=await db().product.findUnique({where:{id:ticket.meta.productId},select:{shopId:true,deletedAt:true}});
  if(existing&&(existing.shopId!==access.shop.id||existing.deletedAt))throw new ApiError(404,'product');
  return ticket;
}
export async function inventoryCommand(token:string|undefined,portal:Portal,input:unknown,upload?:Upload){
  const actor=await seller(token,portal,true);
  const parsed=command.safeParse(input);
  if(!parsed.success)throw new ApiError(400,'inventory-input');
  const c=parsed.data;
  if(upload&&(c.action!=='product'||!c.images?.length))throw new ApiError(400,'inventory-input');
  if(c.action==='product'&&c.version===null)await allowCreate(db(),65536);
  const photos=upload&&c.action==='product'?await decodePhotos(actor.digest,c.id,upload):[];
  try{
    return await db().$transaction(async tx=>{
      const {shop}=await scope(tx,actor,true);
      if(c.action==='shop'){
        if(c.version!==shop.version)throw new ApiError(409,'changed');
        const loc=addressFor(c.region,'');
        await tx.shop.update({where:{id:shop.id},data:{name:c.name,description:c.description,updatedById:actor.id,
          pickupProvinceId:loc.provinceId,pickupDistrictId:loc.districtId,pickupWardId:loc.wardId,pickupAddress:loc.address}});
        await tx.product.updateMany({where:{shopId:shop.id,deletedAt:null},data:productLocation(c.region)});
      }else{
        await validateDetails(tx,c);
        await saveProduct(tx,actor,shop,c);
        if(c.images)await savePhotos(tx,c.id,c.images,photos);
      }
      const id=c.action==='shop'?shop.id:c.id;
      await tx.portfolioAudit.create({data:{actorId:actor.id,operation:c.action==='shop'?'edit-shop':c.version?'edit-product':'create-product',
        target:id,before:c.version??'NEW'}});
      return {id};
    },{timeout:20000});
  }catch(e){
    if(e instanceof Prisma.PrismaClientKnownRequestError&&e.code==='P2002')throw new ApiError(409,'changed');
    throw e;
  }
}
