import {allowCreate} from './budget';
import {z} from 'zod';
import {ApiError,db,resolveSession,type Portal} from './backend';
import {previewQuote,sandboxPayment,sandboxSignature} from './effects';
import {Prisma} from './.runtime/generated/client';
import {area} from './shipping';
import {choices} from './catalog-options';
import {guardDemoWrite} from './demo';

async function buyer(token:string|undefined,portal:Portal){
  if(portal!=='customer'||process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')
    throw new ApiError(403,'permission');
  return (await resolveSession(token,portal,'/checkout','POST')).id;
}
type Line={id:string;skuId:string;shopId:string;shop:string;productId:string;name:string;variant:string;
  price:number;stock:number;quantity:number;active:boolean};
const eligible=Prisma.sql`s."deletedAt" IS NULL AND p."deletedAt" IS NULL AND p."isApproved" AND NOT p."isHidden"
  AND p.status='ACTIVE' AND h."deletedAt" IS NULL AND h.status='ACTIVE'
  AND m."canSell" AND m."approvalStatus"='APPROVED' AND m."deletedAt" IS NULL
  AND s.price>=0 AND s.price=trunc(s.price) AND s.price<=1000000000`;
const stock=Prisma.sql`GREATEST(0,s.stock-COALESCE((SELECT sum(r.amount) FROM "prisma_probe"."PortfolioResourceHold" r
  WHERE r.kind='INVENTORY' AND r.resource=s.id AND r.state='HELD'),0))::int`;
const productJoin=Prisma.sql`JOIN "prisma_probe"."Product" p ON p.id=s."productId"
  JOIN "prisma_probe"."Shop" h ON h.id=p."shopId"
  JOIN "prisma_probe"."Merchant" m ON m.id=h."merchantId"`;
// Preview fixtures and shops explicitly approved through Merchant review.
const listedShop=Prisma.sql`m."userId"=h."userId" AND
  (m."legalName"='Effect fixture' OR EXISTS (
    SELECT 1 FROM "prisma_probe"."PortfolioAudit" a JOIN "prisma_probe"."PortfolioGrant" g ON g."merchantId"=a.target
    JOIN "prisma_probe"."PortfolioIdentity" i ON i.id=g."identityId"
    WHERE a.target=m.id AND a.operation='merchant-approve' AND g.portal='seller' AND g.enabled
      AND g.kind='member' AND g."shopId"=h.id AND i.id=h."userId" AND i.enabled
  ))`;
const forSale=Prisma.sql`${listedShop} AND ${eligible}`;
export async function catalog(portal:Portal,input:unknown){
  if(portal!=='customer'||process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')
    throw new ApiError(403,'permission');
  const parsed=z.object({product:z.uuid().optional(),shop:z.uuid().optional(),q:z.string().trim().max(100).default(''),
    category:z.uuid().optional(),brand:z.uuid().optional(),attribute:z.string().trim().min(1).max(120).optional(),
    value:z.string().trim().max(120).optional(),
    sort:z.enum(['new','low','high','sold']).default('new'),page:z.coerce.number().int().min(1).max(500).default(1),
    max:z.coerce.number().int().min(0).max(1000000000).optional()}).strict().safeParse(input);
  if(!parsed.success)throw new ApiError(400,'filter');
  const {product,shop,q,sort,page,max,category,brand,attribute,value}=parsed.data;
  const order={new:Prisma.sql`"createdAt" DESC`,low:Prisma.sql`price ASC`,high:Prisma.sql`price DESC`,sold:Prisma.sql`"soldCount" DESC`}[sort];
  const where=Prisma.sql`${forSale}
    ${brand?Prisma.sql`AND p."brandId"=${brand} AND EXISTS(SELECT 1 FROM "prisma_probe"."Brand" b WHERE b.id=${brand} AND b."deletedAt" IS NULL)`:Prisma.empty}
    ${category?Prisma.sql`AND EXISTS(SELECT 1 FROM "prisma_probe"."_ProductCategories" pc JOIN "prisma_probe"."Category" c ON c.id=pc."A"
      WHERE pc."B"=p.id AND c."deletedAt" IS NULL AND c.id=${category})`:Prisma.empty}
    ${attribute||value?Prisma.sql`AND EXISTS(SELECT 1 FROM jsonb_array_elements(p.attributes) a JOIN "prisma_probe"."Attribute" t
      ON t.name=a->>'name' AND t."deletedAt" IS NULL WHERE TRUE
      ${attribute?Prisma.sql`AND t.name=${attribute}`:Prisma.empty}
      ${value?Prisma.sql`AND strpos(lower(a->>'value'),lower(${value}))>0`:Prisma.empty})`:Prisma.empty}
    ${product?Prisma.sql`AND p.id=${product}`:Prisma.empty}
    ${shop?Prisma.sql`AND h.id=${shop}`:Prisma.empty}
    ${q?Prisma.sql`AND strpos(lower(p.name||' '||h.name||' '||s.value),lower(${q}))>0`:Prisma.empty}
    ${max!==undefined?Prisma.sql`AND s.price<=${max}`:Prisma.empty}`;
  if(product){
    const rows=await db().$queryRaw<Line[]>(Prisma.sql`SELECT p.id AS "productId",p.name,p.description,p."weightGram",
      p."soldCount",p."averageRate",p."ratingCount",h.id AS "shopId",h.name AS shop,s.id AS "skuId",
      s.value AS variant,s.price,${stock} AS stock FROM "prisma_probe"."SKU" s ${productJoin}
      WHERE ${where} ORDER BY (${stock}>0) DESC,s.price,s.id`);
    const extra=rows.length?await db().product.findUnique({where:{id:product},select:{images:true,attributes:true,
      brand:{select:{name:true,id:true,deletedAt:true}},categories:{where:{deletedAt:null},select:{name:true,id:true}}}}):null;
    return {rows:rows.map(r=>({...r,...extra,brand:extra?.brand?.deletedAt?null:extra?.brand})),more:false};
  }
  const rows=await db().$queryRaw<Line[]>(Prisma.sql`SELECT * FROM (
    SELECT DISTINCT ON (p.id) p.id AS "productId",p.name,p.images[1] AS image,p."soldCount",p."createdAt",h.id AS "shopId",h.name AS shop,
      s.price,s.id AS "skuId",s.value AS variant,${stock} AS stock
    FROM "prisma_probe"."SKU" s ${productJoin} WHERE ${where} AND ${stock}>0
    ORDER BY p.id,s.price,s.id) offers ORDER BY ${order},"productId" LIMIT 13 OFFSET ${(page-1)*12}`);
  const info=shop?(await db().$queryRaw<{name:string;description:string}[]>(Prisma.sql`
    SELECT h.name,h.description FROM "prisma_probe"."Shop" h
    JOIN "prisma_probe"."Merchant" m ON h."merchantId"=m.id WHERE h.id=${shop} AND ${listedShop}
    AND h.status='ACTIVE' AND h."deletedAt" IS NULL AND m."canSell" AND m."approvalStatus"='APPROVED'
    AND m."deletedAt" IS NULL`))[0]:null;
  const featured=shop||q||category||brand||attribute||value||page!==1||max!==undefined||sort!=='new'?[]:
    await db().$queryRaw<{productId:string;name:string;shop:string;shopId:string;image:string|null;price:number;position:number}[]>(Prisma.sql`
      SELECT DISTINCT ON (ad.position) ad.position,p.id AS "productId",p.name,h.id AS "shopId",h.name AS shop,
        p.images[1] AS image,s.price FROM "prisma_probe"."SKU" s ${productJoin}
      JOIN "prisma_probe"."ProductPlacement" ad ON ad."shopId"=h.id AND ad."productId"=p.id
      WHERE ${forSale} AND ${stock}>0 AND ad.status='ACTIVE'
        AND ad."startsAt"<=(now() AT TIME ZONE 'UTC') AND ad."endsAt">(now() AT TIME ZONE 'UTC')
      ORDER BY ad.position,s.price,s.id`);
  return {rows:rows.slice(0,12),more:rows.length>12,info,featured,options:await choices(db())};
}
export async function cartView(token:string|undefined,portal:Portal){
  const userId=await buyer(token,portal);
  const items=await db().$queryRaw<Line[]>(Prisma.sql`SELECT ci.id,ci."skuId",ci."shopId",ci."productId",ci.quantity,
      h.name AS shop,p.name,s.value AS variant,s.price,${stock} AS stock,(${eligible}) AS active
    FROM "prisma_probe"."Cart" c JOIN "prisma_probe"."CartItem" ci ON ci."cartId"=c.id
    JOIN "prisma_probe"."SKU" s ON s.id=ci."skuId" ${productJoin}
    WHERE c."userId"=${userId} AND ci."productId"=p.id AND h.id=ci."shopId" ORDER BY h.id,ci.id`);
  const offers=await db().$queryRaw<Line[]>(Prisma.sql`SELECT DISTINCT ON (h.id) s.id AS "skuId",p.id AS "productId",h.id AS "shopId",h.name AS shop,
      p.name,s.value AS variant,s.price,${stock} AS stock FROM "prisma_probe"."SKU" s ${productJoin}
    WHERE ${forSale} AND ${stock}>0 ORDER BY h.id,s.id LIMIT 2`);
  const open=await db().$queryRaw<{id:string;amount:number|null;state:string}[]>`SELECT f.id,f.state,p.amount
    FROM "prisma_probe"."PortfolioFulfillment" f
    LEFT JOIN "prisma_probe"."Payment" p ON p.id=f.payload->>'paymentId' AND p."userId"=f."identityId"
    WHERE f."identityId"=${userId} AND (f.state='PENDING' OR
      (f.state='READY' AND p.method='ONLINE' AND p.status='PENDING')) ORDER BY f."createdAt" DESC LIMIT 20`;
  return {items,offers,open};
}
export async function paymentView(token:string|undefined,portal:Portal,id:string){
  const userId=await buyer(token,portal);
  if(!z.uuid().safeParse(id).success)throw new ApiError(404,'fulfillment');
  const job=await db().portfolioFulfillment.findFirst({where:{id,identityId:userId}});
  if(!job)throw new ApiError(404,'fulfillment');
  const {paymentId,method}=job.payload as any;
  const orders=await db().order.findMany({where:{paymentId,userId,deletedAt:null},
    select:{id:true,code:true,status:true,paymentStatus:true,grandTotal:true},orderBy:{code:'asc'}});
  const payment=await db().payment.findFirst({where:{id:paymentId,userId,deletedAt:null},select:{amount:true,status:true}});
  const amount=orders.filter(o=>o.status!=='CANCELLED').reduce((sum,o)=>sum+o.grandTotal,0);
  const canPay=job.state==='READY'&&method==='ONLINE'&&amount>0&&payment?.status==='PENDING'&&payment.amount===amount;
  return {id,state:job.state,method,amount,orders,canPay};
}
const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('add'),skuId:z.uuid(),quantity:z.int().min(1).max(999).optional(),productId:z.uuid().optional()}).strict(),
  z.object({action:z.literal('set'),id:z.uuid(),previous:z.int().positive(),quantity:z.int().min(0).max(999)}).strict(),
  z.object({action:z.literal('quote'),cartItemIds:z.array(z.uuid()).min(1).max(20),paymentMethod:z.enum(['COD','WALLET','ONLINE']),
    coin:z.int().nonnegative().max(100000000),discountCode:z.string().trim().max(100),shippingAddress:area,
    addressId:z.uuid().optional(),addressVersion:z.int().positive().optional()}).strict(),
  z.object({action:z.literal('pay'),id:z.uuid(),amount:z.int().positive()}).strict(),
]);
export async function cartCommand(token:string|undefined,portal:Portal,input:unknown){
  const parsed=action.safeParse(input);
  if(!parsed.success)throw new ApiError(400,'cart-input');
  const c=parsed.data;
  if(c.action==='quote')return previewQuote(token,portal,c);
  if(c.action==='pay'){
    const payment=await paymentView(token,portal,c.id);
    if(!payment.canPay||payment.amount!==c.amount)throw new ApiError(409,'payment-changed');
    const raw=JSON.stringify({eventId:'checkout-'+c.id,fulfillmentId:c.id,amount:payment.amount});
    const timestamp=String(Date.now());
    return sandboxPayment(raw,timestamp,sandboxSignature(timestamp,raw));
  }
  if(portal!=='customer'||process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')
    throw new ApiError(403,'permission');
  const actor=await resolveSession(token,portal,'/checkout','POST'),userId=actor.id;
  await db().$transaction(async tx=>{
    await guardDemoWrite(tx,actor);
    const cart=await tx.cart.upsert({where:{userId},create:{userId},update:{}});
    await tx.$queryRaw`SELECT id FROM "prisma_probe"."Cart" WHERE id=${cart.id} FOR UPDATE`;
    if(c.action==='add'){
      await allowCreate(tx);
      const [offer]=await tx.$queryRaw<Line[]>(Prisma.sql`SELECT s.id AS "skuId",p.id AS "productId",h.id AS "shopId",
        p.name,s.value AS variant FROM "prisma_probe"."SKU" s ${productJoin}
        WHERE s.id=${c.skuId} AND ${forSale} AND ${stock}>=${c.quantity??1} FOR SHARE OF s,p,h,m`);
      if(!offer||c.productId&&offer.productId!==c.productId)throw new ApiError(409,'stock');
      const ref={cartId:cart.id,skuId:offer.skuId,productId:offer.productId};
      await tx.cartItem.upsert({where:{cartId_productId_skuId:ref},update:c.quantity?{quantity:c.quantity}:{},create:{...ref,shopId:offer.shopId,
        productName:offer.name,skuValue:offer.variant,productImage:'',quantity:c.quantity??1}});
    }else{
      const item=await tx.cartItem.findFirst({where:{id:c.id,cartId:cart.id,quantity:c.previous}});
      if(!item)throw new ApiError(409,'cart');
      if(!c.quantity)await tx.cartItem.delete({where:{id:c.id,cartId:cart.id}});
      else {
        const [sku]=await tx.$queryRaw<{available:number}[]>(Prisma.sql`SELECT ${stock} AS available
          FROM "prisma_probe"."SKU" s ${productJoin} WHERE s.id=${item.skuId} AND h.id=${item.shopId}
          AND p.id=${item.productId} AND ${eligible} FOR SHARE OF s,p,h,m`);
        if(!sku||sku.available<c.quantity)throw new ApiError(409,'stock');
        await tx.cartItem.update({where:{id:c.id,cartId:cart.id},data:{quantity:c.quantity}});
      }
    }
    await tx.cart.update({where:{id:cart.id},data:{itemCount:await tx.cartItem.count({where:{cartId:cart.id}})}});
  },{timeout:12000});
  return cartView(token,portal);
}
