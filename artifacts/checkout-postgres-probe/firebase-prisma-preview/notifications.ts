import {z} from 'zod';
import {ApiError,db,resolveSession,type Portal} from './backend';
import {Prisma} from './.runtime/generated/client';

const input=z.object({before:z.uuid().optional(),unread:z.literal('1').optional()}).strict();
const mark=z.object({id:z.uuid()}).strict();
const bad=()=>new ApiError(400,'notification-input');
const missing=()=>new ApiError(404,'notification');
type Notice={id:string;kind:string;createdAt:Date;readAt:Date|null;thread:string|null;orderId:string|null};
async function audience(token:string|undefined,portal:Portal,write=false){
  if(process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')throw new ApiError(403,'permission');
  const a=await resolveSession(token,portal,portal==='admin'?'/operation':'/orders',portal==='admin'?'POST':'GET',undefined,write);
  if(a.kind!==(portal==='admin'?'owner':'member')||(portal==='seller'&&
      (!a.grant.shopId||!a.grant.merchantId||!(a.grant.permissions as any[]).some(p=>p.path==='/inventory'&&p.method==='POST'))))
    throw new ApiError(403,'permission');
  const seller=portal==='seller'?Prisma.sql`AND EXISTS(
    SELECT 1 FROM "prisma_probe"."Shop" s JOIN "prisma_probe"."Merchant" m ON m.id=s."merchantId"
    WHERE s.id=g."shopId" AND m.id=g."merchantId" AND s."userId"=i.id AND m."userId"=i.id
      AND s.status='ACTIVE' AND m."canSell" AND m."approvalStatus"='APPROVED'
      AND s."deletedAt" IS NULL AND m."deletedAt" IS NULL
      AND s.id=COALESCE(c."shopId",o."shopId"))`:Prisma.empty;
  // Apply the same live membership checks to counts, pagination and mutations.
  return Prisma.sql`FROM "prisma_probe"."PortfolioNotification" n
    JOIN "prisma_probe"."PortfolioIdentity" i ON i.id=n."recipientId" AND i.enabled
    JOIN "prisma_probe"."PortfolioGrant" g ON g."identityId"=i.id AND g.id=${a.grant.id} AND g.enabled
    JOIN "prisma_probe"."PortfolioSession" v ON v."identityId"=i.id AND v.digest=${a.digest}
      AND v."revokedAt" IS NULL AND v."expiresAt">(now() AT TIME ZONE 'UTC') AND v.portal=g.portal
    LEFT JOIN "prisma_probe"."PortfolioChatMessage" f ON f.id=n."messageId"
    LEFT JOIN "prisma_probe"."PortfolioConversation" c ON c.id=f."conversationId"
    LEFT JOIN "prisma_probe"."Order" o ON o.id=n."orderId" AND o."deletedAt" IS NULL
    LEFT JOIN "prisma_probe"."PortfolioOrderScope" os ON os."orderId"=o.id
    LEFT JOIN "prisma_probe"."Merchant" app ON app.id=n."merchantId" AND app."deletedAt" IS NULL
    WHERE n."recipientId"=${a.id} AND n.portal=${portal} AND g.portal=n.portal AND g.kind=${a.kind}
      AND ((c.id IS NOT NULL AND f."senderId"<>i.id AND
        ((n.portal='customer' AND c."buyerId"=i.id) OR (n.portal=c.channel AND c."recipientId"=i.id)))
        OR (o.id IS NOT NULL AND ((n.portal='customer' AND o."userId"=i.id AND os.scope IN ('private','merchant'))
          OR (n.portal='admin' AND os.scope='private') OR (n.portal='seller' AND os.scope='merchant')))
        OR (app.id IS NOT NULL AND ((n.portal='customer' AND app."userId"=i.id) OR n.portal='admin')))
      ${seller}`;
}
export async function notifications(token:string|undefined,portal:Portal,query:unknown){
  const scope=await audience(token,portal);
  const parsed=input.safeParse(query);
  if(!parsed.success)throw bad();
  const {before,unread}=parsed.data;
  return db().$transaction(async tx=>{
    const [count]=await tx.$queryRaw<{unread:number}[]>(Prisma.sql`SELECT count(*)::int AS unread ${scope} AND n."readAt" IS NULL`);
    const rows=await tx.$queryRaw<Notice[]>(Prisma.sql`
      SELECT n.id,n.kind,n."createdAt",n."readAt",c.id AS thread,o.id AS "orderId" ${scope}
      ${before?Prisma.sql`AND n.seq<(SELECT n.seq ${scope} AND n.id=${before})`:Prisma.empty}
      ${unread?Prisma.sql`AND n."readAt" IS NULL`:Prisma.empty}
      ORDER BY n.seq DESC LIMIT 26`);
    return {unread:count.unread,older:rows.length>25,items:rows.slice(0,25).map(({thread,orderId,...n})=>({...n,
      href:thread?'/messages?thread='+thread:orderId?(portal==='customer'?'/profile/orders/':'/orders/')+orderId:
        portal==='customer'?'/profile/merchant':'/merchants'}))};
  },{isolationLevel:'RepeatableRead'});
}
export async function readNotification(token:string|undefined,portal:Portal,body:unknown){
  const scope=await audience(token,portal,true);
  const parsed=mark.safeParse(body);
  if(!parsed.success)throw bad();
  const [row]=await db().$queryRaw<{id:string;readAt:Date}[]>(Prisma.sql`
    UPDATE "prisma_probe"."PortfolioNotification" AS target SET "readAt"=COALESCE(target."readAt",clock_timestamp())
    WHERE target.id IN (SELECT n.id ${scope} AND n.id=${parsed.data.id}) RETURNING target.id,target."readAt"`);
  if(!row)throw missing();
  return row;
}
