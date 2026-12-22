import {z} from 'zod';
import {ApiError,db,resolveSession,type Portal} from './backend';
import {usage} from './media';
import type {Prisma} from './.runtime/generated/client';
type Tx=Prisma.TransactionClient;
export const limits={sql:200000,db:2000000000,media:24*1024*1024,ai:150,documents:40,verify:1000,auth:3000,video:40};
const hosting=['fluid_cpu_duration','function_invocations','edge_requests','fast_origin_transfer','fluid_duration','fast_data_transfer'] as const;
const snapshot=z.object({at:z.iso.datetime(),rows:z.array(z.object({
  metric:z.enum(hosting),used:z.number().nonnegative(),capacity:z.number().positive()
}).strict()).length(hosting.length)}).strict();
export type State='clear'|'warning'|'limited'|'blocked'|'stale';
export function level(n:number,max:number):State{
  return n>=max?'blocked':n*10>=9*max?'limited':n*10>=8*max?'warning':'clear';
}
function row(metric:string,used:number,capacity:number,at?:Date){
  let state=level(used,capacity);
  if(at&&Date.now()-at.getTime()>3*3600000&&(state==='clear'||state==='warning'))state='stale';
  return {metric,used,capacity,state,at:at?.toISOString()};
}
export async function storeHosting(encoded:string){
  if(!/^[A-Za-z0-9_-]{1,2200}$/.test(encoded))throw new ApiError(400,'usage');
  let input:unknown;
  try{input=JSON.parse(Buffer.from(encoded,'base64url').toString());}catch{throw new ApiError(400,'usage');}
  const p=snapshot.safeParse(input);
  if(!p.success||new Set(p.data.rows.map(r=>r.metric)).size!==hosting.length||
    Math.abs(Date.now()-Date.parse(p.data.at))>10*60000)throw new ApiError(400,'usage');
  await db().$executeRaw`INSERT INTO "prisma_probe"."PortfolioHostingUsage" AS h(metric,used,capacity,measured)
    SELECT metric,used,capacity,${p.data.at}::timestamptz FROM jsonb_to_recordset(${JSON.stringify(p.data.rows)}::jsonb)
    AS t(metric text,used float8,capacity float8) ON CONFLICT(metric) DO UPDATE SET used=excluded.used,
      capacity=excluded.capacity,measured=excluded.measured WHERE h.measured<excluded.measured`;
}
export async function reserve(metric:'verify'|'auth'|'video'){
  const stop=Math.floor(limits[metric]*0.9);
  const n=await db().$executeRaw`INSERT INTO "prisma_probe"."PortfolioBudget" AS b(metric,period,used)
    VALUES (${metric},(now() AT TIME ZONE 'UTC')::date,1)
    ON CONFLICT(metric,period) DO UPDATE SET used=b.used+1 WHERE b.used<${stop}`;
  if(!n)throw new ApiError(429,'budget-limit');
}
type Usage={bytes:bigint;sql:bigint;verify:bigint;auth:bigint;video:bigint;scans:number;ai:number;documents:number;
  host:{metric:string;used:number;capacity:number;measured:string}[]};
async function read(tx:Tx,full:boolean){
  const [s]=await tx.$queryRaw<Usage[]>`WITH dates AS (SELECT (now() AT TIME ZONE 'UTC')::date AS today)
    SELECT pg_database_size(current_database()) AS bytes,
    COALESCE(sum(used) FILTER(WHERE metric='sql' AND period=date_trunc('month',today)::date),0)::bigint AS sql,
    COALESCE(sum(used) FILTER(WHERE metric='auth' AND period=today),0)::bigint AS auth,
    COALESCE(sum(used) FILTER(WHERE metric='verify' AND period=today),0)::bigint AS verify,
    COALESCE(sum(used) FILTER(WHERE metric='video' AND period=today),0)::bigint AS video,
    COALESCE((SELECT jsonb_agg(to_jsonb(h) ORDER BY metric) FROM "prisma_probe"."PortfolioHostingUsage" h),'[]') AS host,
    CASE WHEN ${full} THEN (SELECT count(*)::int FROM "prisma_probe"."PortfolioAudit"
      WHERE operation='recovery-scan' AND "createdAt">=(now() AT TIME ZONE 'UTC')-interval '24 hours') ELSE 0 END AS scans,
    CASE WHEN ${full} THEN (SELECT COALESCE(sum(calls),0)::int FROM "prisma_probe"."PortfolioAiUsage"
      WHERE day=(now() AT TIME ZONE 'UTC')::date) ELSE 0 END AS ai,
    CASE WHEN ${full} THEN (SELECT count(*)::int FROM "prisma_probe"."PortfolioKnowledge") ELSE 0 END AS documents
    FROM dates LEFT JOIN "prisma_probe"."PortfolioBudget" ON period>=date_trunc('month',today)::date`;
  return s;
}
function shared(s:Usage){
  return [row('sql',Number(s.sql),limits.sql),row('db',Number(s.bytes),limits.db),
    ...s.host.map(h=>row(h.metric,h.used,h.capacity,new Date(h.measured)))];
}
export async function allowCreate(tx:Tx,extraBytes=0,estimatedSql=40){
  const s=await read(tx,false);
  const checks=shared(s);
  if(checks.some(r=>r.state==='blocked'))throw new ApiError(503,'budget-blocked');
  if(checks.some(r=>r.state==='limited')||Number(s.bytes)+extraBytes>limits.db*.9||Number(s.sql)+estimatedSql>limits.sql*.9)
    throw new ApiError(429,'budget-limit');
}
export async function inspectBudget(tx:Tx){
  const s=await read(tx,true);
  const media=await usage(tx);
  const rows=[...shared(s),row('media',media.bytes,limits.media),row('ai',s.ai,limits.ai),
    row('documents',s.documents,limits.documents),row('verify',Number(s.verify),limits.verify),
    row('auth',Number(s.auth),limits.auth),row('video',Number(s.video),limits.video)];
  await tx.$executeRaw`WITH changes AS (INSERT INTO "prisma_probe"."PortfolioBudgetIncident" AS a(metric,state)
    SELECT metric,state FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS v(metric text,state text)
    ORDER BY metric
    ON CONFLICT(metric) DO UPDATE SET state=excluded.state,"changedAt"=clock_timestamp()
    WHERE a.state<>excluded.state RETURNING metric,state)
    INSERT INTO "prisma_probe"."PortfolioAudit"(id,"actorId",operation,target,before)
    SELECT gen_random_uuid()::text,'preview-recovery','budget-state',metric,state FROM changes c
    WHERE state<>'clear' OR EXISTS(SELECT FROM "prisma_probe"."PortfolioAudit" l
      WHERE l.operation='budget-state' AND l.target=c.metric)`;
  return {rows,scans:s.scans,hosting:s.host.length===hosting.length};
}
export async function budgetView(token:string|undefined,portal:Portal){
  if(portal!=='admin'||process.env.VERCEL_ENV!=='preview'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')
    throw new ApiError(403,'permission');
  const a=await resolveSession(token,portal,'/operation','POST');
  if(a.kind!=='owner')throw new ApiError(403,'permission');
  return db().$transaction(async tx=>{
    const data=await inspectBudget(tx);
    const events=await tx.portfolioAudit.findMany({where:{operation:'budget-state',actorId:'preview-recovery'},
      orderBy:{createdAt:'desc'},take:10,select:{target:true,before:true,createdAt:true}});
    const [monitor]=await tx.$queryRaw<{report:unknown;updated:Date}[]>`SELECT report,updated
      FROM "prisma_probe"."PortfolioAlertStatus" WHERE environment='preview'`;
    return {...data,events,monitor:monitor??null};
  },{timeout:12000});
}
