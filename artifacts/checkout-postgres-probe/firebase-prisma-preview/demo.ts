import {ApiError,db} from './backend';
import type {Prisma} from './.runtime/generated/client';

type Tx=Prisma.TransactionClient;
type Sample={shop:string;product:string;sku:string;owner:string;merchant:string;store:string;title:string;description:string;price:number};
type Manifest={version:number;checksum:string;samples:Sample[];valid:boolean};
const lock=727330;
export function demoDay(now:Date){
  // Bangkok is UTC+7. Its 03:00 boundary falls at 20:00 UTC the previous day.
  return new Date(+now+4*3600000).toISOString().slice(0,10);
}
export async function guardDemoWrite(tx:Tx,actor:{id:string;kind:string;digest:string}){
  if(actor.kind!=='demo')return;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(${lock}::bigint)::text`;
  const [session]=await tx.$queryRaw<{stale:boolean}[]>`SELECT EXISTS (
      SELECT FROM "prisma_probe"."PortfolioDemoStale" x WHERE x.digest=s.digest) AS stale
    FROM "prisma_probe"."PortfolioSession" s JOIN "prisma_probe"."PortfolioGrant" g
      ON g."identityId"=s."identityId" AND g.portal=s.portal AND g.enabled AND g.kind='demo'
    WHERE s.digest=${actor.digest} AND s."identityId"=${actor.id} AND s."revokedAt" IS NULL
      AND s."expiresAt">(now() AT TIME ZONE 'UTC')`;
  if(!session||session.stale)throw new ApiError(409,'demo-stale');
}
async function candidates(tx:Tx,version:number){
  return tx.$queryRaw<Sample[]>`SELECT c.* FROM "prisma_probe"."PortfolioDemoCandidates" c
    JOIN "prisma_probe"."PortfolioDemoManifest" m ON m.version=${version}
    CROSS JOIN LATERAL jsonb_array_elements(m.samples) ref
    WHERE c.shop=ref->>'shop' AND c.product=ref->>'product' AND c.sku=ref->>'sku'
      AND c.owner=ref->>'owner' AND c.merchant=ref->>'merchant' ORDER BY c.shop`;
}
async function restore(tx:Tx,day:string){
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(${lock}::bigint)::text`;
  const [latest]=await tx.$queryRaw<{day:string}[]>`SELECT day::text FROM "prisma_probe"."PortfolioDemoRun" ORDER BY day DESC LIMIT 1`;
  if(latest&&latest.day>=day)return {day:latest.day,state:'current' as const};
  const [m]=await tx.$queryRaw<Manifest[]>`SELECT version,samples,checksum,
    checksum=encode(sha256(convert_to(samples::text,'UTF8')),'hex') AS valid
    FROM "prisma_probe"."PortfolioDemoManifest" ORDER BY version DESC LIMIT 1 FOR SHARE`;
  if(!m)return {day,state:'unconfigured' as const};
  if(!m.valid||!m.samples.length||new Set(m.samples.map(s=>s.shop)).size!==m.samples.length)throw Error('manifest');
  // Lock by stable IDs before validating ownership. Neither stock nor activity counters are part of the template.
  await tx.$queryRaw`SELECT h.id FROM "prisma_probe"."PortfolioDemoManifest" r
    CROSS JOIN LATERAL jsonb_array_elements(r.samples) ref
    JOIN "prisma_probe"."Shop" h ON h.id=ref->>'shop'
    JOIN "prisma_probe"."Merchant" b ON b.id=h."merchantId"
    JOIN "prisma_probe"."Product" p ON p.id=ref->>'product'
    JOIN "prisma_probe"."SKU" s ON s.id=ref->>'sku'
    WHERE r.version=${m.version} ORDER BY h.id FOR UPDATE OF h,b,p,s`;
  const rows=await candidates(tx,m.version);
  if(rows.length!==m.samples.length)throw Error('links');
  const baskets=await tx.$queryRaw<{customer:string;valid:boolean}[]>`SELECT b.customer,
    i.enabled AND g.enabled AND g.kind='demo' AND g.portal='customer' AND g."identityId"=b.customer
    AND NOT EXISTS(SELECT FROM "prisma_probe"."PortfolioGrant" x WHERE x."identityId"=b.customer AND x.kind<>'demo')
    AND NOT EXISTS(SELECT FROM "prisma_probe"."PortfolioCustomerProfile" p WHERE p."identityId"=b.customer)
    AS valid FROM "prisma_probe"."PortfolioDemoBasket" b
    JOIN "prisma_probe"."PortfolioIdentity" i ON i.id=b.customer
    JOIN "prisma_probe"."PortfolioGrant" g ON g.id=b."grantId" ORDER BY b.customer FOR UPDATE OF b,i,g`;
  if(baskets.some(b=>!b.valid))throw Error('ownership');
  const changed=m.samples.filter((s,n)=>{
    if(rows[n].shop!==s.shop||!Number.isSafeInteger(s.price)||s.price<0||!s.store||!s.title)throw Error('sample');
    return s.store!==rows[n].store||s.title!==rows[n].title||s.description!==rows[n].description||s.price!==rows[n].price;
  });
  for(const s of changed){
    await tx.shop.update({where:{id:s.shop,merchantId:s.merchant,userId:s.owner},data:{name:s.store}});
    await tx.product.update({where:{id:s.product,shopId:s.shop},data:{name:s.title,description:s.description}});
    await tx.sKU.update({where:{id:s.sku,productId:s.product},data:{price:s.price}});
  }
  const [proof]=await tx.$queryRaw<{ok:boolean}[]>`SELECT jsonb_agg(to_jsonb(c) ORDER BY c.shop)=m.samples AS ok
    FROM "prisma_probe"."PortfolioDemoManifest" m CROSS JOIN LATERAL jsonb_array_elements(m.samples) ref
    JOIN "prisma_probe"."PortfolioDemoCandidates" c ON c.shop=ref->>'shop'
    WHERE m.version=${m.version} GROUP BY m.samples`;
  if(!proof?.ok)throw Error('verification');
  await tx.$executeRaw`INSERT INTO "prisma_probe"."PortfolioDemoRun"(day,version,checksum,samples,changed,baskets)
    VALUES (${day}::date,${m.version},${m.checksum},${rows.length},${changed.length},${baskets.length})`;
  for(const {customer} of baskets){
    const [cart]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "prisma_probe"."Cart" WHERE "userId"=${customer} FOR UPDATE`;
    if(cart){
      // Move only the explicitly enrolled shared basket into the immutable daily archive.
      await tx.$executeRaw`WITH moved AS (DELETE FROM "prisma_probe"."CartItem" WHERE "cartId"=${cart.id} RETURNING *)
        INSERT INTO "prisma_probe"."PortfolioDemoArchive"(day,customer,items)
        SELECT ${day}::date,${customer},COALESCE(jsonb_agg(to_jsonb(moved) ORDER BY id),'[]'::jsonb) FROM moved`;
      await tx.cart.update({where:{id:cart.id},data:{itemCount:0}});
    }
    await tx.$executeRaw`INSERT INTO "prisma_probe"."PortfolioDemoStale"(digest,day)
      SELECT digest,${day}::date FROM "prisma_probe"."PortfolioSession" WHERE "identityId"=${customer} AND portal='customer'
      AND "revokedAt" IS NULL AND "expiresAt">(now() AT TIME ZONE 'UTC') ON CONFLICT DO NOTHING`;
  }
  return {state:'activated' as const,day,version:m.version,samples:rows.length,changed:changed.length,baskets:baskets.length};
}
export async function resetDemo(now=new Date()){
  if(process.env.VERCEL_ENV!=='preview'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1'||process.env.VIEDORA_TRIAL_PORTAL!=='admin')
    throw new ApiError(403,'permission');
  const day=demoDay(now);
  try{
    return await db().$transaction(tx=>restore(tx,day),{timeout:12000,maxWait:3000});
  }catch{
    await db().portfolioAudit.upsert({where:{id:'demo-failure-'+day},
      create:{id:'demo-failure-'+day,actorId:'preview-recovery',operation:'demo-failure',target:day,before:'retry'},
      update:{createdAt:new Date()}});
    throw new ApiError(503,'demo-retry');
  }
}
