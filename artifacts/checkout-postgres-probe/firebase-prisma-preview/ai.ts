import {allowCreate,limits} from './budget';
import {z} from 'zod';
import {db,ApiError,resolveSession,type Portal,digest} from './backend';
import {catalog} from './cart';
import {Prisma} from './.runtime/generated/client';
import {published} from './knowledge';
import {answer,summarize,model,type Review,type Fact} from './ai-model';

const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('ask'),product:z.uuid(),question:z.string().normalize().trim().min(2).max(360)}).strict(),
  z.object({action:z.literal('summary'),product:z.uuid()}).strict()
]);
async function charge(actor:string){
  await db().$transaction(async tx=>{
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(727327)::text`;
    await tx.$executeRaw`DELETE FROM "prisma_probe"."PortfolioAiUsage" WHERE day<(now() AT TIME ZONE 'UTC')::date-7`;
    const [row]=await tx.$queryRaw<{total:number;personal:number}[]>`
      SELECT COALESCE(sum(calls),0)::int AS total, COALESCE(max(calls) FILTER (WHERE "actorId"=${actor}),0)::int AS personal
      FROM "prisma_probe"."PortfolioAiUsage" WHERE day=(now() AT TIME ZONE 'UTC')::date`;
    await allowCreate(tx);
    if(row.personal>=18||row.total>=limits.ai*.9)throw new ApiError(429,'ai-limit');
    await tx.$executeRaw`INSERT INTO "prisma_probe"."PortfolioAiUsage"("actorId",day,calls)
      VALUES (${actor},(now() AT TIME ZONE 'UTC')::date,1)
      ON CONFLICT ("actorId",day) DO UPDATE SET calls="PortfolioAiUsage".calls+1`;
  });
}
const clean=(s:string)=>s.normalize().replace(/https?:\/\/\S+|\S+@\S+|(?:\+?\d[\s.-]*){9,}/gi,'…').trim();
async function product(id:string){
  const {rows}=await catalog('customer',{product:id});
  if(!rows.length)throw new ApiError(404,'product');
  return rows as unknown as {name:string;shop:string;shopId:string;weightGram:number;description:string;
    attributes:{name:string;value:string}[];brand?:{name:string};variant:string;stock:number;price:number}[];
}
async function facts(id:string,viewer:string){
  const rows=await product(id),p=rows[0];
  const items:Fact[]=[];
  function add(source:string,text:string){
    for(const line of text.split(/\n+|(?<=[.!?])\s+/u)){
      const value=clean(line);
      let remaining=value;
      while(remaining.length>1){
        const cut=remaining.length>450?remaining.lastIndexOf(' ',450):remaining.length;
        const end=cut>0?cut:Math.min(remaining.length,450);
        items.push({source,text:remaining.slice(0,end)});
        remaining=remaining.slice(end).trimStart();
      }
    }
  }
  add(p.name,'Sản phẩm nặng '+p.weightGram+' g theo thông tin khối lượng của shop.');
  add(p.name,'Cửa hàng '+p.shop);
  if(p.brand)add(p.name,'Thương hiệu '+p.brand.name);
  for(const item of p.attributes??[])add(p.name,item.name+' '+item.value);
  for(const row of rows.slice(0,12))add(p.name,(row.variant||p.name)+' có giá '+row.price.toLocaleString('vi-VN')+' ₫, '+
    (row.stock?'còn '+row.stock+' sản phẩm':'đã hết hàng'));
  add(p.name,p.description);
  const documents=await db().$queryRaw<{title:string;content:string}[]>(Prisma.sql`
    SELECT d.title,d.content FROM "prisma_probe"."PortfolioKnowledge" d ${published(viewer)}
    ORDER BY d."updatedAt" DESC,d.id LIMIT 40`);
  for(const doc of documents)add(doc.title,doc.content);
  return items;
}
async function reviews(id:string){
  const [p]=await product(id);
  const rows=await db().review.findMany({where:{productId:id,sellerId:p.shopId,deletedAt:null,content:{not:null}},
    select:{content:true,rating:true},orderBy:[{updatedAt:'desc'},{id:'asc'}],take:32});
  const data:Review[]=rows.map(r=>({rating:r.rating,content:clean(r.content??'')})).filter(r=>r.content.length>=2);
  if(data.length<3)throw new ApiError(422,'ai-reviews');
  return {data,key:digest(JSON.stringify([model,data]))};
}
export async function productAI(token:string|undefined,portal:Portal,body:unknown){
  if(portal!=='customer'||process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')
    throw new ApiError(403,'permission');
  const actor=await resolveSession(token,portal);
  if(!['member','demo'].includes(actor.kind))throw new ApiError(403,'permission');
  const parsed=command.safeParse(body);
  if(!parsed.success)throw new ApiError(400,'ai-input');
  const c=parsed.data;
  if(c.action==='ask'){
    const source=await facts(c.product,actor.id);
    const words=new Set(c.question.toLowerCase().split(/[^\p{L}\d]+/u).filter(w=>w.length>2));
    const priority=(f:Fact)=>f.text.toLowerCase().split(/[^\p{L}\d]+/u).filter(w=>words.has(w)).length;
    const selected=source.map((f,i)=>({f,i,weight:priority(f)})).sort((a,b)=>b.weight-a.weight||a.i-b.i).slice(0,65);
    await charge(actor.id);
    const result=await answer(c.question,selected.map(x=>x.f));
    await resolveSession(token,portal);
    const current=await facts(c.product,actor.id);
    if(!current.some(f=>f.source===result.source&&f.text===result.answer))throw new ApiError(409,'ai-changed');
    return {...result,model,cached:false};
  }
  const {data,key}=await reviews(c.product);
  const [cached]=await db().$queryRaw<{result:unknown;createdAt:Date}[]>`SELECT result,"createdAt"
    FROM "prisma_probe"."PortfolioReviewSummary" WHERE "productId"=${c.product}
      AND fingerprint=${key} AND "createdAt">now()-interval '7 days'`;
  if(cached)return {...cached,model,cached:true};
  await charge(actor.id);
  const result=await summarize(data);
  await resolveSession(token,portal);
  if((await reviews(c.product)).key!==key)throw new ApiError(409,'ai-changed');
  const [saved]=await db().$queryRaw<{createdAt:Date}[]>`INSERT INTO "prisma_probe"."PortfolioReviewSummary"
    ("productId",fingerprint,result,model) VALUES (${c.product},${key},${JSON.stringify(result)}::jsonb,${model})
    ON CONFLICT ("productId") DO UPDATE SET fingerprint=EXCLUDED.fingerprint,result=EXCLUDED.result,
      model=EXCLUDED.model,"createdAt"=clock_timestamp() RETURNING "createdAt"`;
  return {result,createdAt:saved.createdAt,model,cached:false};
}
