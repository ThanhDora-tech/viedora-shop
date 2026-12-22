import {reserve} from './budget';
import 'reflect-metadata';
import {countQuery,scheduleMeter} from './meter';
export {meterAfter,flushMeter} from './meter';
export {budgetView} from './budget';
import {guardDemoWrite} from './demo';
import { createHash, randomBytes, randomUUID, createCipheriv, createDecipheriv, verify, X509Certificate } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from './.runtime/generated/client';
import { OrderRepository } from './.runtime/order.repository';
import { reviewRefund, reconcileRefund } from './refund';
import { deliverOrder } from './effects';
export { sandboxRefund, dispatchRefund } from './refund';
export { recoverPreview } from './recovery';
export { postCompletion } from './ledger';
export { finance, financeCommand } from './finance';
export { orderReviews, feedback } from './feedback';
export {mediaIntent,prepareMedia,readMedia} from './media';
export {cartView,cartCommand,paymentView,catalog} from './cart';
export {locations} from './shipping';
export {addressBook,changeAddress} from './addresses';
import {bindAccount} from './account';
export {customerProfile,accountCommand} from './account';
import {legacySuspension} from './merchant';
export {merchantView,merchantCommand} from './merchant';
export {inventoryView,inventoryCommand,productImageIntent} from './inventory';
export {readPhoto} from './product-image';
export {catalogOptions,addCatalogOption} from './catalog-options';
export {chatView,chatSend,chatImage,chatIntent} from './chat';
export {notifications,readNotification} from './notifications';
export {knowledge,changeKnowledge} from './knowledge';
export {productAI} from './ai';
export {placementView,placementCommand} from './placements';
export {marketingView,marketingCommand,unsubscribe,mailEvent} from './marketing';
export { createDurableCheckout, drainFulfillment, settleFulfillment, fulfillmentStatus, cancelFulfillment, sandboxPayment } from './effects';

export const projectId = 'thanhdora-4ffb0';
export const issuer = 'https://securetoken.google.com/' + projectId;
export type Portal = 'customer' | 'seller' | 'admin';
const portals = ['customer', 'seller', 'admin'];
const idleMs = 30 * 60_000;
const maximumMs = 8 * 60 * 60_000;
const recheckMs = 15 * 60_000;
const schema = 'prisma_probe';
let database: PrismaClient | undefined;
export function db() {
  if (!database) {
    const connectionString = process.env.VIEDORA_PORTAL_DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_UNAVAILABLE');
    const client = new PrismaClient({ log:[{emit:'event',level:'query'}],adapter: new PrismaPg({ connectionString, max: 2,
      connectionTimeoutMillis: 8000, idleTimeoutMillis: 10_000 }, { schema }) });
    if(process.env.VIEDORA_METER==='1')client.$on('query',countQuery);
    database=client;
  }
  scheduleMeter(database);
  return database;
}
export const digest = (text: string) => createHash('sha256').update(text).digest('hex');
export function legacyId(subject: string) {
  const bytes = createHash('sha256').update(projectId + ':' + subject).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const h = bytes.toString('hex');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
}
export class ApiError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}
function encryptionKey() {
  const key = process.env.VIEDORA_CUSTOMER_SESSION_KEY ?? '';
  if (!/^[a-f0-9]{64}$/.test(key)) throw new ApiError(503, 'unavailable');
  return Buffer.from(key, 'hex');
}
function encrypt(value: string) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  return Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url');
}
function decrypt(value: string) {
  const bytes = Buffer.from(value, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', encryptionKey(), bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString('utf8');
}
// Used only by the local idle runner for a user-authorized encrypted Firebase
// credential. It is never exported from an HTTP response or a client module.
export const decryptRefreshForMeasurement = decrypt;
export async function firebase(operation: string, body: object) {
  await reserve('auth');
  const apiKey = process.env.VIEDORA_FIREBASE_WEB_KEY;
  if (!apiKey) throw new ApiError(503, 'unavailable');
  const url = new URL('/v1/accounts:' + operation, 'https://identitytoolkit.googleapis.com');
  url.searchParams.set('key', apiKey);
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json','X-Firebase-Locale':'vi' },
    body: JSON.stringify(body), redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if(response.status===429)throw new ApiError(429,'slow-down');
  if (!response.ok) throw new ApiError(response.status === 400 ? 401 : 503,
    response.status === 400 ? 'credentials' : 'unavailable');
  return response.json();
}
let certificates: { keys: Record<string, string>; until: number } | undefined;
export async function verifiedAccount(idToken: string, expectedSubject?: string) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new ApiError(401, 'credentials');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new ApiError(401, 'credentials');
  if (!certificates || certificates.until < Date.now()) {
    const response = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
      { cache: 'no-store', signal: AbortSignal.timeout(8000), redirect: 'error' });
    if (!response.ok) throw new ApiError(503, 'unavailable');
    const maxAge = Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] ?? 0);
    certificates = { keys: await response.json(), until: Date.now() + Math.min(maxAge, 3600) * 1000 };
  }
  const certificate = certificates.keys[header.kid];
  if (!certificate || !verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]),
    new X509Certificate(certificate).publicKey, Buffer.from(parts[2], 'base64url'))) throw new ApiError(401, 'credentials');
  const now = Math.floor(Date.now() / 1000);
  if (claims.aud !== projectId || claims.iss !== issuer || !claims.sub || claims.sub.length > 128
      || !Number.isFinite(claims.exp) || claims.exp <= now || !Number.isFinite(claims.iat) || claims.iat > now
      || !Number.isFinite(claims.auth_time) || claims.auth_time > now
      || (expectedSubject && claims.sub !== expectedSubject)) throw new ApiError(401, 'credentials');
  const { users } = await firebase('lookup', { idToken });
  if (users?.length !== 1 || users[0].localId !== claims.sub || users[0].disabled) throw new ApiError(401, 'credentials');
  if (claims.email_verified !== true || users[0].emailVerified !== true) throw new ApiError(403, 'verification');
  if(typeof users[0].email!=='string'||!users[0].email||users[0].email.length>254||claims.email!==users[0].email)
    throw new ApiError(403,'verification');
  return { subject: claims.sub as string, authTime: claims.auth_time as number,email:users[0].email as string };
}
export async function login(email: string, password: string, portal: Portal) {
  const account = await firebase('signInWithPassword', { email, password, returnSecureToken: true });
  return issueFirebaseSession(account, portal);
}
export async function exchangeFirebaseSession(idToken: string, refreshToken: string, portal: Portal) {
  if (typeof idToken !== 'string' || idToken.length > 5000 || typeof refreshToken !== 'string' || refreshToken.length > 3000)
    throw new ApiError(401, 'credentials');
  await reserve('auth');
  const supplied = await verifiedAccount(idToken);
  const url = new URL('https://securetoken.googleapis.com/v1/token');
  url.searchParams.set('key', process.env.VIEDORA_FIREBASE_WEB_KEY ?? '');
  const response = await fetch(url, { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new ApiError(response.status === 400 ? 401 : 503, 'credentials');
  const refreshed = await response.json();
  if (refreshed.user_id !== supplied.subject) throw new ApiError(401, 'credentials');
  return issueFirebaseSession({ idToken: refreshed.id_token, refreshToken: refreshed.refresh_token, localId: supplied.subject }, portal);
}
async function issueFirebaseSession(account: { idToken: string; refreshToken: string; localId: string }, portal: Portal) {
  const verified = await verifiedAccount(account.idToken, account.localId);
  // The unique issuer/subject link and Customer grant are committed together.
  const token = randomBytes(32).toString('base64url');
  await db().$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${issuer + ':' + verified.subject}, 0))::text`;
    // Only a pre-approved mapping may preserve a legacy trial application ID.
    const legacy = await tx.portfolioIdentity.findUnique({ where: { id: legacyId(verified.subject) } });
    if (legacy?.provider === 'legacy-map' && legacy.subject === legacy.id)
      await tx.portfolioIdentity.update({ where: { id: legacy.id }, data: { provider: issuer, subject: verified.subject } });
    const identity=await tx.portfolioIdentity.upsert({
      where: { provider_subject: { provider: issuer, subject: verified.subject } }, update: {},
      create: { provider: issuer, subject: verified.subject, grants: { create: {
        portal: 'customer', permissions: permissions('customer'), kind: 'member',
      } } }, include: { grants: { where: { portal, enabled: true } } },
    });
    if (!identity.enabled || !identity.grants.length) throw new ApiError(403, 'permission');
    await bindAccount(tx,identity.id,verified);
    await tx.portfolioSession.create({ data: { digest: digest(token), identityId: identity.id, portal,
      expiresAt: new Date(Date.now() + maximumMs), lastSeenAt: new Date(), checkedAt: new Date(),
      refreshCipher: encrypt(account.refreshToken) } });
  }, { maxWait: 15000, timeout: 20000 });
  return token;
}
export function permissions(portal: Portal) {
  return [{ path: '/orders', method: 'GET' }, { path: '/session', method: 'POST' },
    ...(portal === 'customer' ? [{ path: '/checkout', method: 'POST' }] : []),
      ...(portal === 'seller' ? [{ path: '/finance', method: 'POST' }] : []),
    ...(portal === 'admin' ? [{ path: '/operation', method: 'POST' }] : [])];
}
type ReadTiming = { lookupMs?: number; sessionMs?: number; ordersMs?: number; merchantMs?: number };
export async function resolveSession(token: string | undefined, portal: Portal, path = '/orders', method = 'GET', timing?: ReadTiming, touch=true) {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token) || !portals.includes(portal)) throw new ApiError(401, 'session');
  const start = timing ? performance.now() : 0;
  let session = await db().portfolioSession.findUnique({ where: { digest: digest(token) },
    include: { identity: { include: { grants: { where: { portal, enabled: true } } } } } });
  if (timing) timing.lookupMs = Math.round(performance.now() - start);
  const valid = (value: typeof session) => value && !value.revokedAt && value.portal === portal
    && value.expiresAt.getTime() > Date.now() && value.lastSeenAt.getTime() + idleMs > Date.now()
    && value.identity.enabled && value.identity.grants.length > 0;
  if (!valid(session)) throw new ApiError(401, 'session');
  if (session!.checkedAt.getTime() + recheckMs <= Date.now()) {
    if (!session!.refreshCipher) throw new ApiError(401, 'session');
    const url = new URL('https://securetoken.googleapis.com/v1/token');
    url.searchParams.set('key', process.env.VIEDORA_FIREBASE_WEB_KEY ?? '');
    await reserve('auth');
    const response = await fetch(url, { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token',
      refresh_token: decrypt(session!.refreshCipher) }), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!response.ok) {
      if (response.status === 400) await db().portfolioSession.updateMany({ where: { digest: digest(token), revokedAt: null }, data: { revokedAt: new Date() } });
      throw new ApiError(response.status === 400 ? 401 : 503, 'session');
    }
    const refreshed = await response.json();
    await verifiedAccount(refreshed.id_token, session!.identity.subject);
    const updated = await db().portfolioSession.updateMany({ where: { digest: digest(token), revokedAt: null,
      expiresAt: { gt: new Date() }, lastSeenAt: { gt: new Date(Date.now() - idleMs) } },
    data: { checkedAt: new Date(), refreshCipher: encrypt(refreshed.refresh_token) } });
    if (!updated.count) throw new ApiError(401, 'session');
    session = await db().portfolioSession.findUnique({ where: { digest: digest(token) },
      include: { identity: { include: { grants: { where: { portal, enabled: true } } } } } });
    if (!valid(session)) throw new ApiError(401, 'session');
  }
  const grant = session!.identity.grants[0];
  if (!(grant.permissions as any[]).some(p => p.path === path && p.method === method)) throw new ApiError(403, 'permission');
  if(!touch)return {id:session!.identityId,kind:grant.kind,grant,digest:digest(token)};
  const updated = await db().portfolioSession.updateMany({ where: { digest: digest(token), revokedAt: null,
    expiresAt: { gt: new Date() }, lastSeenAt: { gt: new Date(Date.now() - idleMs) } }, data: { lastSeenAt: new Date() } });
  if (!updated.count) throw new ApiError(401, 'session');
  return { id: session!.identityId, kind: grant.kind, grant, digest: digest(token) };
}
export async function logout(token: string | undefined, portal: Portal) {
  if (token) await db().portfolioSession.updateMany({ where: { digest: digest(token), portal, revokedAt: null }, data: { revokedAt: new Date() } });
}
async function repositoryFor(actor: Awaited<ReturnType<typeof resolveSession>>, portal: Portal,tx:Prisma.TransactionClient=db()) {
  const scope = portal === 'customer' ? { userId: actor.id } : portal === 'seller'
    ? { shopId: actor.grant.shopId ?? '__denied__', id: { notIn: (await tx.portfolioOrderScope.findMany({ where: { scope: 'private' } })).map(s => s.orderId) } } : actor.kind === 'owner' ? {}
    : { id: { in: (await db().portfolioOrderScope.findMany({ where: { scope: 'demo' } })).map(s => s.orderId) } };
  const order = new Proxy(tx.order, { get(target, key) {
    if (['findMany', 'findFirst', 'count'].includes(String(key))) return (args: any) =>
      (target as any)[key]({ ...args, where: { AND: [args.where ?? {}, scope] } });
    return Reflect.get(target, key);
  } });
  return new OrderRepository({ order } as any);
}
export async function orders(token: string | undefined, portal: Portal, query: any = {}, timing?: ReadTiming) {
  const start = timing ? performance.now() : 0;
  const actor = await resolveSession(token, portal, '/orders', 'GET', timing);
  const authorized = timing ? performance.now() : 0;
  if (timing) timing.sessionMs = Math.round(authorized - start);
  const page=Math.max(1,Math.min(10000,Math.trunc(Number(query.page))||1));
  const limit=Math.max(1,Math.min(50,Math.trunc(Number(query.limit))||10));
  const code=typeof query.code==='string'?query.code.slice(0,100):undefined;
  const fetchOrders=(repo:OrderRepository)=>query.id?repo.findById({orderId:query.id} as any)
    :repo.list({page,limit,status:query.status||undefined,code} as any);
  if(portal==='seller')return db().$transaction(async tx=>{
    const {shopId,merchantId}=actor.grant;
    if(!shopId||!merchantId)throw new ApiError(403,'shop');
    const shop=await tx.shop.findUnique({where:{id:shopId,merchantId,deletedAt:null},include:{merchant:true}});
    if(!shop||shop.merchant.deletedAt)throw new ApiError(403,'shop');
    const m=shop.merchant;
    if((m.userId!==actor.id||shop.userId!==actor.id||actor.kind!=='member')&&
      await tx.portfolioAudit.count({where:{target:m.id,operation:'merchant-approve'}}))throw new ApiError(403,'shop');
    if(timing)timing.merchantMs=Math.round(performance.now()-authorized);
    const active=m.canSell&&m.approvalStatus==='APPROVED'&&shop.status==='ACTIVE';
    if(!active){
      const hidden=await tx.portfolioOrderScope.findMany({where:{scope:'private'},select:{orderId:true}});
      const where={shopId,deletedAt:null,id:{notIn:hidden.map(r=>r.orderId)},
        ...(query.id?{AND:[{id:query.id}]}:{status:query.status||undefined,code:code?{contains:code,mode:'insensitive' as const}:undefined})};
      const select={id:true,code:true,status:true,createdAt:true,updatedAt:true,itemTotal:true,discount:true,
        shippingFee:true,grandTotal:true,paymentStatus:true} as const;
      if(query.id){
        const row=await tx.order.findFirst({where,select:{...select,timeline:true}});
        if(!row)return null;
        const timeline=Array.isArray(row.timeline)?row.timeline.map((e:any)=>({status:e?.status,at:e?.at})):[];
        return {...row,timeline,readOnly:true};
      }
      const totalItems=await tx.order.count({where});
      const rows=await tx.order.findMany({where,select,orderBy:{createdAt:'desc'},take:limit,skip:(page-1)*limit});
      return {page,limit,totalItems,totalPages:Math.ceil(totalItems/limit),orders:rows,readOnly:true};
    }
    const result=await fetchOrders(await repositoryFor(actor,portal,tx));
    if(timing)timing.ordersMs=Math.round(performance.now()-authorized)-Number(timing.merchantMs);
    if(query.id&&result&&'paymentStatus' in result&&m.userId===actor.id&&shop.userId===actor.id&&
       (actor.grant.permissions as any[]).some(p=>p.path==='/operation'&&p.method==='POST')&&
       await tx.portfolioOrderScope.count({where:{orderId:query.id,scope:'merchant'}}))
      return {...result,canDeliver:result.paymentMethod==='COD'||result.paymentStatus==='SUCCESS'};
    return result;
  },{isolationLevel:'RepeatableRead',timeout:12000});
  const result = await fetchOrders(await repositoryFor(actor, portal));
  const fetched = timing ? performance.now() : 0;
  if (timing) timing.ordersMs = Math.round(fetched - authorized);
  if (query.id && result && 'paymentStatus' in result && portal === 'admin' && actor.kind === 'owner'
    && ['PENDING','CONFIRMED','SHIPPING'].includes(result.status) &&
    await db().portfolioFulfillment.findFirst({where:{identityId:result.userId,state:'READY',
      payload:{path:['paymentId'],equals:result.paymentId}},select:{id:true}}))
    return {...result, canDeliver:result.paymentMethod==='COD'||result.paymentStatus==='SUCCESS',
      takeover:!!await db().shop.count({where:{id:result.shopId,merchant:{approvalStatus:'SUSPENDED'}}})};
  if (query.id && result && 'paymentStatus' in result && result.paymentStatus === 'REFUND_PENDING' &&
      (portal === 'customer' || (portal === 'admin' && actor.kind === 'owner'))) {
    const refund = await db().refund.findUnique({
      where: { orderId: result.id, userId: result.userId, deletedAt: null },
      select: { id: true, version: true, status: true, amount: true,
        history: { where: { OR: [{ from: 'REJECTED' }, { to: 'REJECTED' }] }, take: 1, select: { version: true } } },
    });
    if (refund && refund.amount === result.grandTotal) {
      const { history, ...review } = refund;
      if (portal === 'admin') return { ...result, review };
      if (review.status === 'REJECTED' || history.length) return { ...result, refundReview: 'REJECTED_PENDING' };
    }
  }
  return result;
}
export async function operation(token: string | undefined, portal: Portal, body: any) {
  const actor = await resolveSession(token, portal, '/operation', 'POST');
  if(portal==='seller'&&actor.kind==='member'&&body?.operation==='delivery')
    return deliverOrder(actor.id,body,actor.grant.id);
  if (portal !== 'admin' || actor.kind !== 'owner') throw new ApiError(403, 'permission');
  if (body?.operation === 'refund') return reviewRefund(actor.id, body);
  if (body?.operation === 'refund-reconcile') return reconcileRefund(body);
  if (body?.operation === 'delivery') return deliverOrder(actor.id,body);
  if (!['suspend', 'resume'].includes(body?.operation) || typeof body.merchantId !== 'string') throw new ApiError(400, 'operation');
  return legacySuspension(actor.id,body.merchantId,body.operation==='resume');
}
export async function checkout(token: string | undefined, portal: Portal, body: any) {
  const actor = await resolveSession(token, portal, '/checkout', 'POST');
  if (portal !== 'customer' || typeof body.key !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(body.key)
      || !Array.isArray(body.cartItemIds) || !body.cartItemIds.length || body.cartItemIds.length > 20
      || body.cartItemIds.some((id: any) => typeof id !== 'string')
      || new Set(body.cartItemIds).size !== body.cartItemIds.length) throw new ApiError(400, 'checkout');
  // This probe only accepts COD without coins/vouchers; no provider effects are simulated.
  if ((body.paymentMethod && body.paymentMethod !== 'COD') || body.coinApplied || body.voucherId)
    throw new ApiError(422, 'unsupported-probe-payment');
  const cartIds = [...body.cartItemIds].sort();
  const fingerprint = digest(JSON.stringify({ cartIds, payment: 'COD' }));
  return db().$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${actor.id + ':' + body.key}, 0))::text`;
    const previous = await tx.portfolioCheckout.findUnique({ where: { identityId_key: { identityId: actor.id, key: body.key } } });
    await guardDemoWrite(tx,actor);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new ApiError(409, 'idempotency-conflict');
      return { orders: previous.result, replayed: true };
    }
    const carts = await tx.$queryRaw<any[]>(Prisma.sql`SELECT * FROM "prisma_probe"."PortfolioCartItem"
      WHERE id IN (${Prisma.join(cartIds)}) ORDER BY id FOR UPDATE`);
    if (carts.length !== cartIds.length || carts.some(c => c.identityId !== actor.id || c.consumedAt)) throw new ApiError(409, 'cart');
    const shopIds = [...new Set<string>(carts.map(c => c.shopId))].sort();
    const sellers = await tx.$queryRaw<any[]>(Prisma.sql`SELECT s.id AS "shopId", s."userId", m."canSell", m."approvalStatus",
      m."deletedAt", s."deletedAt" AS "shopDeletedAt", s.status AS "shopStatus"
      FROM "prisma_probe"."Merchant" m JOIN "prisma_probe"."Shop" s ON s."merchantId"=m.id
      WHERE s.id IN (${Prisma.join(shopIds)}) ORDER BY m.id,s.id FOR UPDATE OF m,s`);
    if (sellers.length !== shopIds.length || sellers.some(s => !s.canSell || s.approvalStatus !== 'APPROVED'
        || s.deletedAt || s.shopDeletedAt || s.shopStatus !== 'ACTIVE')) throw new ApiError(409, 'seller-suspended');
    const repository = new OrderRepository({ $transaction: (fn: any) => fn(tx) } as any);
    const created = await repository.create({ userId: actor.id, paymentId: randomUUID(), paymentMethod: 'COD',
      receiver: { name: 'Khách thử', phone: '', address: 'Địa chỉ thử' },
      orders: sellers.map(s => ({ shopId: s.shopId, sellerId: s.userId, shippingFee: 0,
        items: carts.filter(c => c.shopId === s.shopId).map(c => ({ shopId: c.shopId,
          productId: c.productId, skuId: c.skuId, productName: c.productName, productImage: '', skuValue: 'PREVIEW',
          quantity: c.quantity, price: c.price })) })) } as any);
    await tx.portfolioCartItem.updateMany({ where: { id: { in: cartIds } }, data: { consumedAt: new Date() } });
    await tx.portfolioCheckout.create({ data: { identityId: actor.id, key: body.key, fingerprint, result: JSON.parse(JSON.stringify(created)) } });
    await tx.portfolioOrderScope.createMany({ data: created.map(o => ({ orderId: o.id, scope: 'demo' })) });
    return { orders: created, replayed: false };
  }, { maxWait: 15000, timeout: 20000 });
}
