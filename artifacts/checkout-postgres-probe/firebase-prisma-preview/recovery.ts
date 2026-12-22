import { createHmac, timingSafeEqual } from 'node:crypto';
import { ApiError, db } from './backend';
import { dueFulfillments, drainFulfillment } from './effects';
import { reconcileRefund } from './refund';
import { recoverLedger } from './ledger';
import { resetDemo,demoDay } from './demo';
import { storeHosting,inspectBudget } from './budget';

const action = 'preview:POST:/api/firebase-preview/recovery';
export function signScan(key: string, host: string, timestamp: string, nonce: string, usage='') {
  return createHmac('sha256', Buffer.from(key, 'hex')).update([action,host,timestamp,nonce,...(usage?[usage]:[])].join('\n')).digest('hex');
}

export async function recoverPreview(timestamp: string, nonce: string, signature: string,usage='') {
  const key = process.env.VIEDORA_RECOVERY_KEY ?? '';
  const host = process.env.VERCEL_URL ?? '';
  if (process.env.VERCEL_ENV !== 'preview' || process.env.VIEDORA_TRIAL_PORTAL !== 'admin' ||
      process.env.VIEDORA_CUSTOMER_PREVIEW !== '1' || !host || !/^[a-f0-9]{64}$/.test(key))
    throw new ApiError(404, 'disabled');
  if (!/^\d{13}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp)) > 90000 ||
      !/^[a-f0-9]{32}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(signScan(key,host,timestamp,nonce,usage),'hex')))
    throw new ApiError(401, 'signature');

  const clock = Date.now();
  const id = 'scan-' + nonce;
  const actorId = 'preview-recovery';
  const day=demoDay(new Date(clock));
  // One round trip on the empty path. Claims and the daily switch still use their own locks.
  const [check]=await db().$queryRaw<{fresh:boolean;idle:boolean}[]>`
    WITH clean AS (DELETE FROM "prisma_probe"."PortfolioAudit" WHERE operation='recovery-scan' AND "actorId"=${actorId}
      AND "createdAt"<(now() AT TIME ZONE 'UTC')-interval '1 day'),
    status AS (SELECT EXISTS(SELECT FROM "prisma_probe"."PortfolioDemoRun" WHERE day>=${day}::date)
      AND NOT EXISTS(SELECT FROM "prisma_probe"."RefundExecution" WHERE "eventId" IS NULL)
      AND NOT EXISTS(SELECT FROM "prisma_probe"."PortfolioFulfillment" WHERE state='PENDING')
      AND NOT EXISTS(SELECT FROM "prisma_probe"."OutboxEvent" WHERE "eventType"='ORDER_COMPLETED' AND status='PENDING'
        AND ("lastError" IS NULL OR "lastError"='RETRY'))
      AND NOT EXISTS(SELECT FROM "prisma_probe"."SellerSettlement" WHERE status='PENDING'
        AND "availableAt"<=(now() AT TIME ZONE 'UTC')) AS idle),
    scan AS (INSERT INTO "prisma_probe"."PortfolioAudit"(id,"actorId",operation,target,before)
      SELECT ${id},${actorId},'recovery-scan','preview',CASE WHEN idle THEN 'idle' ELSE 'started' END FROM status
      ON CONFLICT DO NOTHING RETURNING id)
    SELECT EXISTS(SELECT FROM scan) AS fresh,idle FROM status`;
  if(!check.fresh)throw new ApiError(409,'replayed');
  let budgetFailed=false;
  if(usage){
    try{
      await storeHosting(usage);
      await db().$transaction(tx=>inspectBudget(tx),{timeout:10000});
    }catch{budgetFailed=true;}
  }
  if(check.idle)return {checked:0,completed:0,pending:0,failed:Number(budgetFailed),demo:{state:'current',day}};
  const summary:{checked:number;completed:number;pending:number;failed:number;demo?:Awaited<ReturnType<typeof resetDemo>>|{state:'retry'}} =
    { checked: 0, completed: 0, pending: 0, failed: Number(budgetFailed) };
  try {
    summary.demo=await resetDemo();
    if(summary.demo.state==='unconfigured'&&process.env.VIEDORA_DEMO_REQUIRED==='1')summary.failed++;
  } catch {
    summary.demo={state:'retry'};
    summary.failed++;
  }
  // Giving priority to the least recently attempted command prevents failures
  // on older records from hiding newly approved refunds.
  const refunds = await db().$queryRaw<Array<{ refundId:string; version:number }>>`
    SELECT r."refundId",r.version FROM "prisma_probe"."RefundExecution" r
    LEFT JOIN "prisma_probe"."PortfolioAudit" a ON a.id='retry-'||r.id
    WHERE r."eventId" IS NULL AND (a.id IS NULL OR a."createdAt" < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')-interval '4 minutes')
    ORDER BY a."createdAt" ASC NULLS FIRST,r."createdAt",r.id LIMIT 4`;
  const jobs = await dueFulfillments(4);
  for (let n=0; n<Math.max(jobs.length,refunds.length); n++) {
    if (Date.now()-clock >= 35000) break;
    const refund = refunds[n];
    if (refund) {
      summary.checked++;
      try {
        await reconcileRefund({operation:'refund-reconcile',id:refund.refundId,expectedVersion:refund.version});
        summary.completed++;
      } catch {
        summary.failed++;
        const cmd = await db().refundExecution.findUnique({where:{refundId:refund.refundId},select:{id:true}});
        if (cmd) await db().portfolioAudit.upsert({where:{id:'retry-'+cmd.id},
          create:{id:'retry-'+cmd.id,actorId,operation:'refund-retry',target:cmd.id,before:'pending'},
          update:{createdAt:new Date()}});
      }
    }
    const job = jobs[n];
    if (job && Date.now()-clock < 35000) {
      summary.checked++;
      try {
        await drainFulfillment(job.id, 8, clock + 35000);
        const current = await db().portfolioFulfillment.findUniqueOrThrow({where:{id:job.id},select:{state:true}});
        if (current.state === 'PENDING') summary.pending++;
        else summary.completed++;
      } catch { summary.failed++; }
    }
  }
  if(Date.now()-clock<32000) {
    const ledger=await recoverLedger(clock+35000);
    summary.checked+=ledger.checked;
    summary.completed+=ledger.completed;
    summary.pending+=ledger.pending;
    summary.failed+=ledger.failed;
  }
  await db().portfolioAudit.update({where:{id},data:{before:JSON.stringify(summary)}});
  return summary;
}
