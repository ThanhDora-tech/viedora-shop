import {allowCreate} from './budget';
import { randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { db, resolveSession, digest, ApiError, type Portal } from './backend';
import { Prisma } from './.runtime/generated/client';
import { OrderRepository } from './.runtime/order.repository';
import { SKURepository } from './.runtime/sku.repository';
import { WalletRepository } from './.runtime/wallet.repository';
import { RedemptionRepository } from './.runtime/redemption.repository';
import {guardDemoWrite} from './demo';
import { PaymentRepository } from './.runtime/payment.repository';
import { allocateOrderDiscounts } from './.runtime/order-allocation';
import { z } from 'zod';
import {addressFor,pickup,shippingRate} from './shipping';

type Tx = Prisma.TransactionClient;
const json = (value: any) => JSON.parse(JSON.stringify(value));
// The repositories share the caller's transaction; their transaction callbacks
// must never commit an independent connection in this consolidated database.
const facade = (tx: Tx) => new Proxy(tx, { get(target, key) {
  return key === '$transaction' ? (fn: any) => fn(tx) : Reflect.get(target, key);
} }) as any;
async function held(tx: Tx, kind: string, resource: string) {
  return (await tx.portfolioResourceHold.aggregate({ where: { kind, resource, state: 'HELD' }, _sum: { amount: true } }))._sum.amount ?? 0;
}
async function lockFulfillment(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "prisma_probe"."PortfolioFulfillment" WHERE id=${id} FOR UPDATE`;
  return tx.portfolioFulfillment.findUniqueOrThrow({ where: { id } });
}
export async function createDurableCheckout(token: string | undefined, portal: Portal, body: any) {
  const result=await calculateCheckout(token,portal,body,false);
  if ('quote' in result) throw new ApiError(500,'checkout');
  return result;
}
export async function previewQuote(token:string|undefined,portal:Portal,body:any){
  const result=await calculateCheckout(token,portal,{...body,key:randomUUID()},true);
  if(!('quote' in result))throw new ApiError(500,'quote');
  return result;
}
import {savedReference,verifySaved} from './addresses';
async function calculateCheckout(token: string | undefined, portal: Portal, body: any, quoteOnly:boolean) {
  const actor = await resolveSession(token, portal, '/checkout', 'POST');
  if (portal !== 'customer') throw new ApiError(403, 'permission');
  if (!body || typeof body.key !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(body.key)
    || !Array.isArray(body.cartItemIds) || body.cartItemIds.length < 1 || body.cartItemIds.length > 20
    || body.cartItemIds.some((v: any) => typeof v !== 'string' || v.length > 100)
    || new Set(body.cartItemIds).size !== body.cartItemIds.length) throw new ApiError(400, 'checkout');
  const method = body.paymentMethod ?? 'COD';
  if (!['COD', 'ONLINE', 'WALLET'].includes(method)) throw new ApiError(422, 'unsupported-order-payment');
  const coin = body.coin ?? 0;
  if (!Number.isSafeInteger(coin) || coin < 0 || coin > 100000000) throw new ApiError(400, 'coin');
  const code = body.discountCode ?? '';
  if (typeof code !== 'string' || code.length > 100) throw new ApiError(400, 'voucher');
  const address=body.receiver??{name:'Khách thử',phone:'',address:'Địa chỉ thử'};
  if (['name','phone','address'].some(k=>typeof address[k]!=='string'||address[k].length>500)
    || (address.note!==undefined&&(typeof address.note!=='string'||address.note.length>300)))throw new ApiError(400,'receiver');
  const receiver={name:address.name,phone:address.phone,address:address.address,...(address.note?{note:address.note}:{})};
  const destination=body.shippingAddress===undefined?undefined:addressFor(body.shippingAddress,quoteOnly?'':receiver.address);
  if((quoteOnly||body.intent==='place'||body.quote!==undefined)&&!destination)throw new ApiError(400,'area');
  if(destination&&!quoteOnly&&(!/^[a-f0-9]{64}$/.test(body.quote??'')||!receiver.name.trim()||!receiver.address.trim()
    || !/^(0|\+84)\d{9}$/.test(receiver.phone)))throw new ApiError(400,'receiver');
  const ids = [...body.cartItemIds].sort();
  if(destination)receiver.address=destination.address;
  const saved=savedReference(body);
  const fingerprint = digest(JSON.stringify({ ids, method, coin, code, receiver,quote:body.quote,destination,saved }));
  return db().$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${actor.id + ':durable:' + body.key}, 0))::text`;
    const existing = await tx.portfolioFulfillment.findUnique({ where: { identityId_key: { identityId: actor.id, key: body.key } } });
    await guardDemoWrite(tx,actor);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new ApiError(409, 'idempotency-conflict');
      return { id: existing.id, state: existing.state, replayed: true, orders: (existing.payload as any).orders };
    }
    if(!quoteOnly)await allowCreate(tx,262144,200);
    if(saved){
      if(actor.kind!=='member'||!destination)throw new ApiError(403,'address-private');
      await verifySaved(tx,actor.id,saved,destination,quoteOnly?undefined:receiver);
    }
    // Old isolated integration fixtures have no delivery location. Never permit that path for Firebase users.
    if(!destination&&!await tx.portfolioIdentity.count({where:{id:actor.id,provider:'effects-fixture'}}))
      throw new ApiError(400,'area');
    const carts = await tx.$queryRaw<any[]>(Prisma.sql`SELECT ci.* FROM "prisma_probe"."CartItem" ci
      JOIN "prisma_probe"."Cart" c ON c.id=ci."cartId"
      WHERE ci.id IN (${Prisma.join(ids)}) AND c."userId"=${actor.id} ORDER BY ci.id FOR UPDATE OF ci,c`);
    if (carts.length !== ids.length || carts.some(c => !Number.isSafeInteger(c.quantity) || c.quantity <= 0)) throw new ApiError(409, 'cart');
    const shops = [...new Set<string>(carts.map(c => c.shopId))].sort();
    const sellers = await tx.$queryRaw<any[]>(Prisma.sql`SELECT s.id AS "shopId",s."userId",m."canSell",m."approvalStatus",
      m."deletedAt",s."deletedAt" AS "shopDeletedAt",s.status,s."pickupProvinceId",s."pickupDistrictId",s."pickupWardId",
      EXISTS(SELECT 1 FROM "prisma_probe"."PortfolioAudit" a JOIN "prisma_probe"."PortfolioGrant" g
        ON g."merchantId"=a.target WHERE a.target=m.id AND a.operation='merchant-approve' AND g.portal='seller'
        AND g.enabled AND g.kind='member' AND g."shopId"=s.id AND g."identityId"=s."userId" AND m."userId"=s."userId") AS managed,
      (m."legalName"='Effect fixture' AND m."userId"=s."userId") AS fixture
      FROM "prisma_probe"."Merchant" m JOIN "prisma_probe"."Shop" s ON s."merchantId"=m.id
      WHERE s.id IN (${Prisma.join(shops)}) ORDER BY m.id,s.id FOR UPDATE OF m,s`);
    if (sellers.length !== shops.length || sellers.some(s => !s.canSell || s.approvalStatus !== 'APPROVED' || s.deletedAt || s.shopDeletedAt || s.status !== 'ACTIVE')) throw new ApiError(409, 'seller-suspended');
    const skuIds = [...new Set<string>(carts.map(c => c.skuId))].sort();
    const skus = await tx.$queryRaw<any[]>(Prisma.sql`SELECT s.*,p."shopId",p.name AS "productName",p.status AS "productStatus",
      p."isApproved",p."isHidden",p."weightGram",p."deletedAt" AS "productDeletedAt" FROM "prisma_probe"."SKU" s
      JOIN "prisma_probe"."Product" p ON p.id=s."productId" WHERE s.id IN (${Prisma.join(skuIds)}) ORDER BY s.id FOR UPDATE OF s,p`);
    for (const cart of carts) {
      const sku = skus.find(s => s.id === cart.skuId);
      if (!sku || sku.productId !== cart.productId || sku.shopId !== cart.shopId || sku.deletedAt || sku.productDeletedAt
        || sku.productStatus !== 'ACTIVE' || !sku.isApproved || sku.isHidden || !Number.isSafeInteger(sku.price) || sku.price < 0) throw new ApiError(409, 'product');
    }
    for (const sku of skus) {
      const quantity = carts.filter(c => c.skuId === sku.id).reduce((n, c) => n + c.quantity, 0);
      if (sku.stock - await held(tx, 'INVENTORY', sku.id) < quantity) throw new ApiError(409, 'stock');
    }
    const totals = sellers.map(s => ({ key: s.shopId, shippingFee: 0, itemTotal: carts.filter(c => c.shopId === s.shopId)
      .reduce((n, c) => n + skus.find(sku => sku.id === c.skuId).price * c.quantity, 0) }));
    const subtotal = totals.reduce((n, t) => n + t.itemTotal, 0);
    if (!Number.isSafeInteger(subtotal) || subtotal > 1000000000) throw new ApiError(400, 'amount');
    let promotion: any = null, voucher = 0;
    // Global resource lock order is inventory -> wallet -> promotion.
    if(!quoteOnly)await tx.wallet.upsert({ where: { userId: actor.id }, update: {}, create: { userId: actor.id } });
    await tx.$queryRaw`SELECT id FROM "prisma_probe"."Wallet" WHERE "userId"=${actor.id} FOR UPDATE`;
    if (code) {
      await tx.$queryRaw`SELECT id FROM "prisma_probe"."Promotion" WHERE code=${code} FOR UPDATE`;
      promotion = await tx.promotion.findUnique({ where: { code } });
      const now = new Date();
      const used = promotion && await tx.redemption.findUnique({ where: { code_userId: { code, userId: actor.id } } });
      const ownHold = promotion && await tx.portfolioResourceHold.findFirst({ where: { kind: 'VOUCHER_USER', resource: promotion.id + ':' + actor.id, state: 'HELD' } });
      if (!promotion || promotion.deletedAt || promotion.status !== 'ACTIVE' || promotion.scope !== 'ORDER'
        || (promotion.startsAt && promotion.startsAt > now) || (promotion.endsAt && promotion.endsAt <= now)
        || promotion.minOrderSubtotal > subtotal || used?.usedAt || ownHold) throw new ApiError(409, 'voucher');
      if (promotion.totalLimit !== null && promotion.usedCount + await held(tx, 'PROMOTION', promotion.id) >= promotion.totalLimit) throw new ApiError(409, 'voucher-limit');
      voucher = promotion.discountType === 'PERCENT' ? Math.floor(subtotal * promotion.discountValue / 10000) : promotion.discountValue;
      if (promotion.maxDiscount !== null) voucher = Math.min(voucher, promotion.maxDiscount);
      voucher = Math.max(0, Math.min(voucher, subtotal));
    }
    const fees=totals.map((t,i)=>{
      if(!destination)return {shippingFee:0,shippingSupport:0,grams:0};
      const grams=carts.filter(c=>c.shopId===t.key).reduce((sum,c)=>{
        const sku=skus.find(x=>x.id===c.skuId);
        if(!Number.isSafeInteger(sku.weightGram)||sku.weightGram<=0)throw new ApiError(409,'weight');
        return sum+sku.weightGram*c.quantity;
      },0);
      return shippingRate(pickup(sellers[i]),destination,grams,t.itemTotal);
    });
    const allocated = allocateOrderDiscounts(totals.map((t,i)=>({...t,...fees[i]})), voucher, coin);
    const shippingFee=fees.reduce((n,f)=>n+f.shippingFee,0);
    const shippingSupport=fees.reduce((n,f)=>n+f.shippingSupport,0);
    const appliedCoin = allocated.reduce((n, a) => n + a.coinApplied, 0);
    const currentWallet = await tx.wallet.findUnique({ where: { userId: actor.id } });
    const walletCharge = method === 'WALLET' ? allocated.reduce((sum,item)=>sum+item.grandTotal,0) : 0;
    const balance=(currentWallet?.balance??0)-await held(tx,'WALLET',actor.id);
    const lines=carts.map(c=>{
      const sku=skus.find(s=>s.id===c.skuId);
      return [c.id,c.skuId,c.quantity,sku.price,sku.productName,sku.value];
    });
    const region=destination&&[destination.provinceId,destination.districtId,destination.wardId];
    const quote=digest(JSON.stringify({buyer:actor.id,lines,allocated,code,coin,method,region,saved}));
    if(quoteOnly)return {quote,subtotal,appliedCoin,voucher,balance,allocated,shippingFee,shippingSupport,
      lines:lines.map(([id,skuId,quantity,price,productName,skuValue])=>({id,skuId,quantity,price,productName,skuValue})),
      total:allocated.reduce((sum,a)=>sum+a.grandTotal,0),sufficient:balance>=appliedCoin+walletCharge};
    if(body.quote!==undefined&&body.quote!==quote)throw new ApiError(409,'quote-changed');
    if (balance < appliedCoin + walletCharge) throw new ApiError(409, 'balance');
    const paymentId = randomUUID();
    const created = await new OrderRepository(facade(tx)).create({ userId: actor.id, paymentId, paymentMethod: method, receiver,
      hasCheckoutVoucher: !!promotion,
      orders: sellers.map(s => {
        const allocation = allocated.find(a => a.key === s.shopId)!;
        return { ...allocation, shopId: s.shopId, sellerId: s.userId,
          ...(destination?{shippingOrigin:pickup(s),shippingDestination:destination}:{}),
          items: carts.filter(c => c.shopId === s.shopId).map(c => {
            const sku = skus.find(sku => sku.id === c.skuId);
            return { ...c, price: sku.price, productName: sku.productName, skuValue: sku.value, productImage: sku.image ?? '' };
          }) };
      }) } as any);
    const job = await tx.portfolioFulfillment.create({ data: { identityId: actor.id, key: body.key, fingerprint,
      payload: json({ orders: created, paymentId, method, promotion }) } });
    let ordinal = 0;
    async function effect(kind: string, target: string, payload: any, holds: Array<{ kind: string; resource: string; amount: number }> = []) {
      return tx.portfolioEffect.create({ data: { fulfillmentId: job.id, kind, target, ordinal: ordinal++, payload: json(payload), holds: { create: holds } } });
    }
    for (const order of created) await effect('INVENTORY', order.id, { orderId: order.id, userId: actor.id,
      items: order.items.map(i => ({ skuId: i.skuId, quantity: i.quantity })) },
      order.items.map(i => ({ kind: 'INVENTORY', resource: i.skuId, amount: i.quantity })));
    for (const order of created) if (order.coinApplied > 0) await effect('WALLET', order.id, {
      userId: actor.id, type: 'DEBIT', source: 'ORDER_PAYMENT', referenceId: order.id, amount: order.coinApplied, description: 'Thanh toán V-Xu thử' },
      [{ kind: 'WALLET', resource: actor.id, amount: order.coinApplied }]);
    if (promotion) await effect('PROMOTION', promotion.id, { userId: actor.id, promotionId: promotion.id, code,
      orderIds: created.map(o => o.id), discountType: promotion.discountType, discountValue: promotion.discountValue,
      minOrderSubtotal: promotion.minOrderSubtotal, maxDiscount: promotion.maxDiscount },
      [{ kind: 'PROMOTION', resource: promotion.id, amount: 1 }, { kind: 'VOUCHER_USER', resource: promotion.id + ':' + actor.id, amount: 1 }]);
    await effect('PAYMENT', paymentId, { id: paymentId, code: 'PREVIEW' + paymentId.replaceAll('-', '').toUpperCase(), userId: actor.id,
      orderId: created.map(o => o.id), method, status: 'PENDING', amount: created.reduce((n, o) => n + o.grandTotal, 0),
      allocations: created.map(o => ({ orderId: o.id, amount: o.grandTotal })) },
      walletCharge ? [{kind:'WALLET',resource:actor.id,amount:walletCharge}] : []);
    // Cart, durable effects, holds and repository order/outbox share this commit.
    await tx.cartItem.deleteMany({ where: { id: { in: ids } } });
    await tx.cart.update({ where: { id: carts[0].cartId }, data: { itemCount: await tx.cartItem.count({ where: { cartId: carts[0].cartId } }) } });
    await tx.portfolioOrderScope.createMany({data:created.map(o=>({orderId:o.id,
      scope:sellers.find(s=>s.shopId===o.shopId)?.managed?'merchant':'private'}))});
    return { id: job.id, state: job.state, orders: created, replayed: false };
  }, { maxWait: 15000, timeout: 25000 });
}

export async function claimEffect(id: string) {
  return db().$transaction(async tx => {
    const job = await lockFulfillment(tx, id);
    if (['READY', 'CANCELLED'].includes(job.state)) return null;
    const next = await tx.portfolioEffect.findFirst({ where: { fulfillmentId: id, state: { not: 'DONE' } }, orderBy: { ordinal: 'asc' } });
    if (!next) { await tx.portfolioFulfillment.update({ where: { id }, data: { state: 'READY' } }); return null; }
    if (next.dueAt > new Date() || (next.state === 'PROCESSING' && next.leasedAt!.getTime() + 120000 > Date.now())) return null;
    const lease = randomUUID();
    return tx.portfolioEffect.update({ where: { id: next.id }, data: { state: 'PROCESSING', lease, leasedAt: new Date(), attempts: { increment: 1 } } });
  });
}
export async function applyClaim(claim: any, hooks: { failBeforeAck?: boolean; loseResponse?: boolean; afterWrite?: () => Promise<void> } = {}) {
  try {
    const done = await db().$transaction(async tx => {
      const job = await lockFulfillment(tx, claim.fulfillmentId);
      const effect = await tx.portfolioEffect.findUniqueOrThrow({ where: { id: claim.id } });
      if (job.state !== 'PENDING' || effect.fulfillmentId !== job.id || effect.state !== 'PROCESSING' ||
          !effect.lease || effect.lease !== claim.lease || !effect.leasedAt ||
          effect.leasedAt.getTime() + 120000 <= Date.now()) return false;
      const payload = effect.payload as any;
      const client = facade(tx);
      if (effect.kind === 'INVENTORY') {
        const ids = [...new Set<string>(payload.items.map((i: any) => i.skuId))].sort();
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "prisma_probe"."SKU" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`);
        await new SKURepository(client).reserve(payload);
        await tx.outboxEvent.updateMany({ where: { aggregateId: effect.target, eventType: 'INVENTORY_RESERVE' }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
      } else if (effect.kind === 'WALLET') await new WalletRepository(client).adjust(payload);
      else if (effect.kind === 'PROMOTION') {
        await tx.$queryRaw`SELECT id FROM "prisma_probe"."Promotion" WHERE id=${payload.promotionId} FOR UPDATE`;
        await new RedemptionRepository(client).createFromOrder(payload);
      } else if (effect.kind === 'PAYMENT') {
        await new PaymentRepository(client).create(payload);
        if (payload.method === 'WALLET') {
          await tx.$queryRaw`SELECT id FROM "prisma_probe"."Wallet" WHERE "userId"=${payload.userId} FOR UPDATE`;
          for (const allocation of payload.allocations) {
            if (allocation.amount > 0) await new WalletRepository(client).adjust({
              userId:payload.userId, type:'DEBIT', source:'ORDER_PAYMENT', referenceId:'wallet:'+allocation.orderId,
              amount:allocation.amount, description:'Thanh toán đơn bằng ví thử',
            } as any);
          }
        }
        if (payload.amount === 0 || payload.method === 'WALLET') {
          await tx.payment.updateMany({ where: { id: payload.id, status: 'PENDING' }, data: { status: 'SUCCESS' } });
          await tx.paymentAllocation.updateMany({ where: { paymentId: payload.id, status: 'PENDING' }, data: { status: 'SUCCESS' } });
          await new OrderRepository(client).paid({ paymentId: payload.id });
        }
      }
      else throw new Error('UNKNOWN_EFFECT');
      await hooks.afterWrite?.();
      if (hooks.failBeforeAck) throw new Error('INJECTED_BEFORE_ACK');
      await tx.portfolioResourceHold.updateMany({ where: { effectId: effect.id }, data: { state: 'CONSUMED' } });
      const ack = await tx.portfolioEffect.updateMany({ where: { id: effect.id, state:'PROCESSING', lease:claim.lease,
        leasedAt:{gt:new Date(Date.now()-120000)} }, data: { state: 'DONE', completedAt: new Date(), lease: null, error: null } });
      if (ack.count !== 1) throw new Error('LEASE_EXPIRED');
      if (await tx.portfolioEffect.count({ where: { fulfillmentId: job.id, state: { not: 'DONE' } } }) === 0)
        await tx.portfolioFulfillment.update({ where: { id: job.id }, data: { state: 'READY' } });
      return true;
    }, { maxWait: 15000, timeout: 20000 });
    if (hooks.loseResponse) throw new Error('INJECTED_LOST_RESPONSE');
    return done;
  } catch (error) {
    // A lost acknowledgement after commit cannot change DONE back to RETRY.
    await db().portfolioEffect.updateMany({ where: { id: claim.id, lease: claim.lease, state: 'PROCESSING', leasedAt:{gt:new Date(Date.now()-120000)} },
      data: { state: 'RETRY', lease: null, error: error instanceof Error && error.message.startsWith('INJECTED_') ? error.message : 'EFFECT_RETRY',
        dueAt: new Date(Date.now() + Math.min(60000, 1000 * 2 ** Math.min(claim.attempts, 6))) } });
    throw error;
  }
}
export async function drainFulfillment(id: string, limit = 20, deadline = Infinity) {
  for (let n = 0; n < limit && Date.now() < deadline; n++) {
    const claim = await claimEffect(id); if (!claim) break;
    try { await applyClaim(claim); } catch { break; }
  }
}
export async function recoverFulfillments(limit = 10) {
  const jobs = await dueFulfillments(limit);
  for (const job of jobs) await drainFulfillment(job.id);
  return { scanned: jobs.length };
}
export async function dueFulfillments(limit = 10) {
  const take = Number.isFinite(limit) ? Math.max(1, Math.min(Math.floor(limit), 20)) : 10;
  // Consider only the first unfinished effect in each stream. A future retry
  // or live lease must not fill the recovery page and starve ready streams.
  return db().$queryRaw<Array<{ id: string }>>`
    SELECT f.id FROM "prisma_probe"."PortfolioFulfillment" f
    JOIN LATERAL (
      SELECT e.state,e."dueAt",e."leasedAt" FROM "prisma_probe"."PortfolioEffect" e
      WHERE e."fulfillmentId"=f.id AND e.state<>'DONE' ORDER BY e.ordinal,e.id LIMIT 1
    ) head ON true
    WHERE f.state='PENDING' AND head."dueAt"<=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
      AND (head.state IN ('PENDING','RETRY') OR
        (head.state='PROCESSING' AND head."leasedAt"<=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')-interval '120 seconds'))
    ORDER BY f."createdAt",f.id LIMIT ${take}`;
}
export async function settleFulfillment(id: string, budgetMs = 120000) {
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    await drainFulfillment(id);
    const job = await db().portfolioFulfillment.findUnique({ where: { id }, include: { effects: { where: { state: { not: 'DONE' } }, orderBy: { ordinal: 'asc' }, take: 1 } } });
    if (!job || ['READY', 'CANCELLED'].includes(job.state) || !job.effects.length) return;
    const next = job.effects[0];
    const nextAt = next.state === 'PROCESSING' ? next.leasedAt!.getTime() + 120000 : next.dueAt.getTime();
    const delay = Math.max(100, nextAt - Date.now());
    if (Date.now() + delay >= deadline) return;
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}
export async function fulfillmentStatus(token: string | undefined, portal: Portal, id: string) {
  const actor = await resolveSession(token, portal);
  const job = await db().portfolioFulfillment.findFirst({ where: { id, identityId: actor.id }, include: { effects: { orderBy: { ordinal: 'asc' } } } });
  if (!job || portal !== 'customer') throw new ApiError(404, 'fulfillment');
  return { id: job.id, state: job.state, orders: (job.payload as any).orders.map((o: any) => ({ id: o.id, code: o.code })),
    effects: job.effects.map(e => ({ kind: e.kind, state: e.state, attempts: e.attempts, dueAt: e.dueAt, error: e.error })) };
}
async function aggregatePayment(tx: Tx, paymentId: string) {
  const parts = await tx.paymentAllocation.findMany({where:{paymentId},select:{status:true}});
  const has = (status:string) => parts.some(p=>p.status===status);
  const status = has('PENDING') ? 'PENDING' : has('SUCCESS') ? 'SUCCESS' : has('REFUND_PENDING') ? 'REFUND_PENDING'
    : has('REFUNDED') ? 'REFUNDED' : 'CANCELLED';
  await tx.payment.update({where:{id:paymentId},data:{status}});
}

const deliveryRequest = z.object({
  operation:z.literal('delivery'), orderId:z.uuid(), status:z.enum(['CONFIRMED','SHIPPING','COMPLETED']),
  reason:z.string().trim().min(1).max(500).optional(),
}).strict();

// Only the server supplies the seller grant. The owner path is checked in operation().
export async function deliverOrder(actorId:string, input:unknown,sellerGrant?:string) {
  const request=deliveryRequest.safeParse(input);
  if (!request.success) throw new ApiError(400,'delivery');
  const {orderId,status}=request.data;
  return db().$transaction(async tx=>{
    const initial=await tx.order.findUnique({where:{id:orderId,deletedAt:null},select:{paymentId:true,userId:true,shopId:true}});
    if (!initial) throw new ApiError(404,'order');
    const [shop]=await tx.$queryRaw<any[]>`SELECT m.id,m."approvalStatus",m."canSell",m."userId",s."userId" AS seller,s.status
      FROM "prisma_probe"."Merchant" m JOIN "prisma_probe"."Shop" s ON s."merchantId"=m.id
      WHERE s.id=${initial.shopId} AND m."deletedAt" IS NULL AND s."deletedAt" IS NULL FOR SHARE OF m,s`;
    if(!shop)throw new ApiError(404,'order');
    const takeover=shop.approvalStatus==='SUSPENDED';
    if(sellerGrant){
      if(takeover||!shop.canSell||shop.approvalStatus!=='APPROVED'||shop.status!=='ACTIVE'||shop.userId!==actorId||
        shop.seller!==actorId||request.data.reason||
        !await tx.portfolioGrant.count({where:{id:sellerGrant,enabled:true,portal:'seller',kind:'member',
          identityId:actorId,merchantId:shop.id,shopId:initial.shopId}})||
        !await tx.portfolioOrderScope.count({where:{orderId,scope:'merchant'}}))throw new ApiError(403,'permission');
    }else if(takeover&&!request.data.reason)throw new ApiError(400,'takeover-reason');
    const source=await tx.portfolioFulfillment.findFirst({where:{identityId:initial.userId,
      payload:{path:['paymentId'],equals:initial.paymentId}},select:{id:true}});
    if (!source) throw new ApiError(404,'order');
    const job=await lockFulfillment(tx,source.id);
    if (job.state!=='READY' || !(job.payload as any).orders.some((o:any)=>o.id===orderId)) throw new ApiError(409,'fulfillment');
    await tx.$queryRaw`SELECT id FROM "prisma_probe"."Payment" WHERE id=${initial.paymentId} FOR UPDATE`;
    const order=await tx.order.findUniqueOrThrow({where:{id:orderId,paymentId:initial.paymentId,deletedAt:null}});
    if (order.status===status) return {status,replayed:true};
    const from={CONFIRMED:'PENDING',SHIPPING:'CONFIRMED',COMPLETED:'SHIPPING'}[status];
    if (order.status!==from) throw new ApiError(409,'delivery-transition');
    const cod=order.paymentMethod==='COD' && order.grandTotal>0;
    const expected=cod?'PENDING':'SUCCESS';
    if (order.paymentStatus!==expected || !await tx.paymentAllocation.count({where:{
      orderId,paymentId:order.paymentId,status:expected,amount:order.grandTotal,
      payment:{method:order.paymentMethod,userId:order.userId,deletedAt:null}
    }})) throw new ApiError(409,'payment-state');
    if (cod && status==='COMPLETED') {
      await tx.paymentAllocation.update({where:{orderId,status:'PENDING'},data:{status:'SUCCESS'}});
      await tx.order.update({where:{id:order.id,paymentStatus:'PENDING'},data:{paymentStatus:'SUCCESS'}});
      await aggregatePayment(tx,order.paymentId);
    }
    // Mirror the application's default percentages in the isolated Preview.
    await new OrderRepository(facade(tx)).updateStatus({id:orderId,status} as any,{commissionRate:5,taxRate:1.5});
    if (status==='COMPLETED') {
      const event=await tx.outboxEvent.findUniqueOrThrow({where:{eventType_aggregateId:{eventType:'ORDER_COMPLETED',aggregateId:orderId}}});
      await tx.outboxEvent.update({where:{id:event.id},data:{payload:{...(event.payload as object),rewardRate:10}}});
    }
    await tx.portfolioAudit.create({data:{actorId,operation:'delivery-'+status,target:orderId,before:from}});
    if(takeover)await tx.portfolioAudit.create({data:{actorId,operation:'takeover-'+status,target:orderId,
      before:JSON.stringify({from,reason:request.data.reason})}});
    return {status,replayed:false};
  },{timeout:15000});
}

export async function cancelFulfillment(token: string | undefined, portal: Portal, id: string, paidOrderId?: string) {
  const actor = await resolveSession(token, portal, '/checkout', 'POST');
  if (paidOrderId !== undefined) {
    if (portal !== 'customer' || typeof paidOrderId !== 'string' || !paidOrderId) throw new ApiError(400, 'order');
    const order = await db().order.findUnique({ where: { id: paidOrderId, userId: actor.id, deletedAt: null } });
    const source = order && await db().portfolioFulfillment.findFirst({ where: { identityId: actor.id,
      payload: { path: ['paymentId'], equals: order.paymentId } }, select: { id: true } });
    if (!source) throw new ApiError(404, 'order');
    id = source.id;
  }
  return db().$transaction(async tx => {
    const job = await lockFulfillment(tx, id);
    if (portal !== 'customer' || job.identityId !== actor.id) throw new ApiError(404, 'fulfillment');
    if (job.state === 'CANCELLED') return { state: job.state };
    const payload = job.payload as any;
    const payment = await tx.payment.findUnique({ where: { id: payload.paymentId } });
    if (paidOrderId) {
      if (!payment || payment.userId !== actor.id ||
          job.state !== 'READY' || !payload.orders.some((o: any) => o.id === paidOrderId))
        throw new ApiError(409, 'payment-state');
      await tx.$queryRaw`SELECT id FROM "prisma_probe"."Payment" WHERE id=${payment.id} FOR UPDATE`;
      const order = await tx.order.findUnique({ where: { id: paidOrderId, userId: actor.id, paymentId: payment.id,
        paymentMethod: payment.method, deletedAt: null } });
      if (order?.status === 'CANCELLED')
        return { state: 'CANCELLED', paymentStatus: order.paymentStatus };
      if (!order || (order.paymentStatus!=='SUCCESS'&&order.paymentStatus!=='PENDING') ||
          (payment.method === 'WALLET' && order.paymentStatus !== 'SUCCESS') ||
          (payment.method === 'COD' && order.grandTotal > 0 && order.paymentStatus !== 'PENDING') ||
          !['CONFIRMED','PENDING'].includes(order.status) || !await tx.paymentAllocation.count({
            where: { orderId: order.id, paymentId: payment.id, amount: order.grandTotal, status: order.paymentStatus } }))
        throw new ApiError(409, 'order-state');
      payload.orders = payload.orders.filter((o: any) => o.id === paidOrderId);
      if (payload.orders[0].grandTotal !== order.grandTotal) throw new ApiError(409, 'amount');
    } else if (payment && ['SUCCESS','REFUND_PENDING','REFUNDED'].includes(payment.status)) {
      throw new ApiError(409, 'paid-order-needs-refund');
    }
    const skuIds = [...new Set<string>(payload.orders.flatMap((o: any) => o.items.map((i: any) => i.skuId)))].sort();
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "prisma_probe"."SKU" WHERE id IN (${Prisma.join(skuIds)}) ORDER BY id FOR UPDATE`);
    await tx.$queryRaw`SELECT id FROM "prisma_probe"."Wallet" WHERE "userId"=${actor.id} FOR UPDATE`;
    if (payload.promotion) await tx.$queryRaw`SELECT id FROM "prisma_probe"."Promotion" WHERE id=${payload.promotion.id} FOR UPDATE`;
    const client = facade(tx);
    // Compensations and cancellation fencing commit together. Repositories have
    // stable business keys, including tombstones for effects not yet executed.
    let lastStatus = 'CANCELLED';
    for (const order of payload.orders) {
      const original = await tx.order.findUnique({where:{id:order.id,userId:actor.id,paymentId:payload.paymentId,deletedAt:null}});
      if (!original || !['CONFIRMED','PENDING'].includes(original.status) || original.grandTotal !== order.grandTotal)
        throw new ApiError(409,'order-state');
      await new SKURepository(client).release({ orderId: order.id, userId: actor.id, items: order.items.map((i: any) => ({ skuId: i.skuId, quantity: i.quantity })) });
      const debit = await tx.walletTransaction.findFirst({ where: { userId: actor.id, referenceId: order.id, source: 'ORDER_PAYMENT' } });
      if (debit) await new WalletRepository(client).adjust({ userId: actor.id, type: 'CREDIT', source: 'REFUND', referenceId: order.id,
        amount: debit.amount, description: 'Hoàn V-Xu do hủy checkout thử' } as any);
      await new RedemptionRepository(client).releaseOrder({ orderId: order.id, eventId: 'cancel:' + order.id });
      if (payment && original.grandTotal===0) {
        await tx.paymentAllocation.updateMany({where:{orderId:order.id,paymentId:payment.id,status:'SUCCESS'},data:{status:'CANCELLED'}});
      }
      const target = await new PaymentRepository(client).cancelOrderPayment({ eventId: 'cancel:' + order.id, cancellationId: job.id,
        orderId: order.id, paymentId: payload.paymentId, userId: actor.id, amount: order.grandTotal, reasonCode: 'PREVIEW_CANCEL' });
      const walletPaid = original.paymentMethod === 'WALLET' && original.paymentStatus === 'SUCCESS' && original.grandTotal > 0;
      if (walletPaid) {
        const referenceId = 'wallet:' + order.id;
        const charge = await tx.walletTransaction.findFirst({where:{userId:actor.id,referenceId,source:'ORDER_PAYMENT',type:'DEBIT'}});
        if (!charge || charge.amount !== original.grandTotal) throw new ApiError(409,'wallet-mismatch');
        await new WalletRepository(client).adjust({userId:actor.id,type:'CREDIT',source:'REFUND',referenceId,
          amount:charge.amount,description:'Hoàn phần thanh toán bằng ví thử'} as any);
        await tx.paymentAllocation.update({where:{orderId:order.id,paymentId:original.paymentId},data:{status:'REFUNDED'}});
      }
      const paymentStatus = walletPaid ? 'REFUNDED' : target;
      lastStatus = paymentStatus;
      const at = new Date();
      const changed = await tx.order.updateMany({where:{id:order.id,status:original.status,paymentStatus:original.paymentStatus},
        data:{status:'CANCELLED',paymentStatus,
          timeline:[...(Array.isArray(original.timeline)?original.timeline:[]),{status:'CANCELLED',at:at.toISOString()}]}});
      if (changed.count !== 1) throw new ApiError(409,'order-state');
      await tx.orderCancellation.create({data:{orderId:order.id,processId:id,actorId:actor.id,actorType:'CUSTOMER',
        reasonCode:'PREVIEW_CANCEL',cancelledAt:at,steps:{create:[
          {effect:'INVENTORY',status:'COMPLETED',completedAt:at},
          {effect:'PAYMENT',status:paymentStatus==='REFUND_PENDING'?'PENDING':'COMPLETED',completedAt:paymentStatus==='REFUND_PENDING'?null:at},
          {effect:'WALLET',status:debit||walletPaid?'COMPLETED':'NOT_REQUIRED',completedAt:at},
          {effect:'PROMOTION',status:payload.promotion?'COMPLETED':'NOT_REQUIRED',completedAt:at}
        ]}}});
      await tx.outboxEvent.updateMany({ where: { aggregateId: order.id, eventType: 'INVENTORY_RESERVE' }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
    }
    if (payment) {
      // An unpaid multi-shop checkout can still be captured for the remaining
      // allocations. Never change the original captured amount after success.
      if (payment.method==='ONLINE' && payment.status==='PENDING' && paidOrderId) {
        const open = await tx.paymentAllocation.findMany({where:{paymentId:payment.id,status:'PENDING'}});
        if (open.length) {
          const amount = open.reduce((sum,part)=>sum+part.amount,0);
          await tx.payment.update({where:{id:payment.id,status:'PENDING'},data:{amount}});
          if (amount===0) {
            await tx.paymentAllocation.updateMany({where:{paymentId:payment.id,status:'PENDING'},data:{status:'SUCCESS'}});
            await new OrderRepository(client).paid({paymentId:payment.id});
          }
        }
      }
      await aggregatePayment(tx,payment.id);
    }
    if (paidOrderId && await tx.order.count({ where: { paymentId: payload.paymentId, status: { not: 'CANCELLED' } } }))
      return { state: 'CANCELLED', paymentStatus: lastStatus };
    await tx.portfolioResourceHold.updateMany({ where: { effect: { fulfillmentId: id } }, data: { state: 'RELEASED' } });
    await tx.portfolioEffect.updateMany({ where: { fulfillmentId: id, state: { not: 'DONE' } }, data: { state: 'CANCELLED', lease: null } });
    await tx.portfolioFulfillment.update({ where: { id }, data: { state: 'CANCELLED' } });
    return { state: 'CANCELLED' };
  }, { maxWait: 15000, timeout: 25000 });
}

export function sandboxSignature(timestamp: string, raw: string) {
  const root = process.env.VIEDORA_CUSTOMER_SESSION_KEY ?? '';
  if (!/^[a-f0-9]{64}$/.test(root)) throw new ApiError(503, 'unavailable');
  const key = createHmac('sha256', Buffer.from(root, 'hex')).update('sandbox-payments-v1').digest();
  return createHmac('sha256', key).update(timestamp + '.' + raw).digest('hex');
}
export async function sandboxPayment(raw: string, timestamp: string, signature: string) {
  if (!/^\d{13}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp)) > 300000 || !/^[a-f0-9]{64}$/.test(signature)
    || !timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(sandboxSignature(timestamp, raw), 'hex'))) throw new ApiError(401, 'signature');
  const data = JSON.parse(raw);
  if (!data || typeof data.eventId !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(data.eventId)
    || typeof data.fulfillmentId !== 'string' || !Number.isSafeInteger(data.amount) || data.amount < 0) throw new ApiError(400, 'payment-event');
  return db().$transaction(async tx => {
    const job = await lockFulfillment(tx, data.fulfillmentId);
    if (job.state !== 'READY') throw new ApiError(409, 'fulfillment-not-ready');
    const payload = job.payload as any;
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: payload.paymentId } });
    if (payment.method !== 'ONLINE' || payment.amount !== data.amount) throw new ApiError(409, 'payment-amount');
    const fingerprint = digest(JSON.stringify({ id: job.id, amount: data.amount }));
    const old = await tx.portfolioSandboxEvent.findUnique({ where: { eventId: data.eventId } });
    if (old) {
      if (old.fingerprint !== fingerprint) throw new ApiError(409, 'payment-event-conflict');
      return { accepted: true, replayed: true };
    }
    if (!['PENDING', 'SUCCESS'].includes(payment.status)) throw new ApiError(409, 'payment-state');
    await tx.payment.updateMany({ where: { id: payment.id, status: 'PENDING' }, data: { status: 'SUCCESS' } });
    await tx.paymentAllocation.updateMany({ where: { paymentId: payment.id, status: 'PENDING' }, data: { status: 'SUCCESS' } });
    await new OrderRepository(facade(tx)).paid({ paymentId: payment.id });
    await tx.portfolioSandboxEvent.create({ data: { eventId: data.eventId, paymentId: payment.id, fingerprint } });
    return { accepted: true, replayed: false };
  });
}
