// Query events are counted only. Never retain query text, parameters or credentials.
import type {PrismaClient} from './.runtime/generated/client';
type Schedule=(task:()=>Promise<void>)=>void;
let schedule:Schedule|undefined;
let pending=0;
export function meterAfter(fn:Schedule){schedule=fn;}
export function countQuery(event:{query:string}){
  if(!event.query.includes('/*portal-meter*/'))pending++;
}
export function scheduleMeter(client:PrismaClient){
  if(schedule&&process.env.VIEDORA_METER==='1')schedule(()=>flushMeter(client));
}
export async function flushMeter(client:PrismaClient){
  if(!pending)return;
  const calls=pending;
  pending=0;
  try{
    await client.$executeRaw`/*portal-meter*/ INSERT INTO "prisma_probe"."PortfolioBudget"(metric,period,used)
      VALUES ('sql',date_trunc('month',now() AT TIME ZONE 'UTC')::date,${calls+1}::bigint)
      ON CONFLICT(metric,period) DO UPDATE SET used="PortfolioBudget".used+excluded.used`;
  }catch{pending+=calls;console.warn('budget-meter-unavailable');}
}
