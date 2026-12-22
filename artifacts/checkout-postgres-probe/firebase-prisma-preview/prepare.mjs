import { readFile, writeFile, mkdir, cp } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const stage = resolve(here, '../.wrangler/customer-firebase-preview/portal-stage');
const isolated = process.argv.includes('--isolated-shell');
if (isolated && (dirname(root) !== resolve('tmp') || !process.argv.includes('--pages-only')))
  throw Error('Expected a temporary release snapshot');
const app = isolated ? resolve(root, 'apps/webs/preview') : resolve(stage, 'apps/webs/customer-web');
const tools = isolated ? resolve('artifacts/checkout-postgres-probe/firebase-prisma-preview') : here;
async function put(path, text) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, text); }
async function applyOverrides() {
  const require = createRequire(resolve(tools,'package.json'));
  const {build}=require('esbuild');
  const runtime=resolve(tools,'model-runtime/node_modules/onnxruntime-node');
  const aiDir=resolve(app,'private-ai');
  await mkdir(aiDir,{recursive:true});
  for(const file of ['libonnxruntime.so.1','onnxruntime_binding.node']){
    await cp(resolve(runtime,'bin/napi-v6/linux/x64',file),resolve(aiDir,file));
  }
  await build({entryPoints:[resolve(here,'model-runtime/worker.cjs')],outfile:resolve(aiDir,'worker.cjs'),
    nodePaths:[resolve(tools,'model-runtime/node_modules')],
    platform:'node',target:'node22',bundle:true,format:'cjs',external:['./onnxruntime_binding.node'],
    plugins:[{name:'linux-ort',setup(plugin){
      plugin.onLoad({filter:/onnxruntime-node[\\/]dist[\\/]binding\.js$/},async({path})=>{
        const source=await readFile(path,'utf8');
        const code=source.replace(/require\(\x60\.\.\/bin\/napi-v6\/[^\x60]+\x60\)/,"require('./onnxruntime_binding.node')");
        if(code===source)throw Error('Unexpected native binding');
        return {contents:code,loader:'js'};
      });
    }}]});
  const core = dirname(require.resolve('@ffmpeg/core'));
  const mediaDir=resolve(app,'private-media');
  await mkdir(mediaDir,{recursive:true});
  await cp(resolve(here,'media-worker.cjs'),resolve(mediaDir,'media-worker.cjs'));
  await cp(resolve(core,'ffmpeg-core.js'),resolve(mediaDir,'ffmpeg-core.cjs'));
  await cp(resolve(core,'ffmpeg-core.wasm'),resolve(mediaDir,'ffmpeg-core.wasm'));
  await cp(resolve(here, 'overrides'), resolve(app, 'src'), { recursive: true });
  await cp(resolve(root, 'apps/webs/admin-web/src/app/(dashboard)/orders/[id]/RefundReview.tsx'),
    resolve(app, 'src/app/orders/[id]/RefundReview.tsx'));
  const detail = resolve(app, 'src/app/profile/orders/[id]/page.tsx');
  const source = await readFile(resolve(root,'apps/webs/customer-web/src/app/profile/orders/[id]/page.tsx'),'utf8');
  const customer = source
    .replace("import { CancelOrderButton } from './CancelOrderButton';", "import { CancelPaidOrder } from './CancelPaidOrder';")
    .replace('{canCancel ? <CancelOrderButton orderId={order.id} /> : null}',
      "{canCancel ? <CancelPaidOrder id={order.id} online={order.paymentMethod === 'ONLINE' && order.paymentStatus === 'SUCCESS' && order.grandTotal > 0} /> : null}")
    .replace("import { getMyReviewByOrderItemId } from '../../../../lib/review';",
      "import { getOrderReviews } from '../../../../lib/firebase-preview-orders';")
    .replace("import { ReportButton } from '../../../../components/ReportButton';",
      "import { ReportButton } from './OrderReviews';")
    .replace(/const reviewEntries = canReview[\s\S]*?const initialReviews = Object.fromEntries\(reviewEntries \?\? \[\]\)/,
      'const reviewEntries = canReview ? await getOrderReviews(order.id).catch(() => null) : {};\n  const initialReviews = (reviewEntries ?? {})');
  if (!customer.includes('<CancelPaidOrder id={order.id} online=') || !customer.includes('await getOrderReviews(order.id)'))
    throw new Error('Unexpected customer order detail template');
  await put(detail,customer);
  // The Preview layout serves Be Vietnam Pro through next/font.
  const path = resolve(app, 'src/app/global.css');
  const css = await readFile(path, 'utf8');
  const local = css.replace(/^@import url\(['"]https:\/\/fonts\.googleapis\.com\/css2\?family=Be\+Vietnam\+Pro:[^'"]+['"]\);\r?\n/m, '');
  if (local !== css) await put(path, local);
  const configPath = resolve(app, 'next.config.js');
  let config = await readFile(configPath, 'utf8');
  if (!config.includes('outputFileTracingIncludes:')) {
    config=config.replace('  nx: {},',"  nx: {},\n  outputFileTracingIncludes: { '/api/firebase-preview/media': ['./private-media/**/*'] },");
  }
  if(!config.includes("'/api/firebase-preview/inventory':")){
    config=config.replace('outputFileTracingIncludes: {',"outputFileTracingIncludes: { '/api/firebase-preview/inventory': ['./private-media/**/*'],");
  }
  if(!config.includes("'/api/firebase-preview/chat':")){
    config=config.replace('outputFileTracingIncludes: {',"outputFileTracingIncludes: { '/api/firebase-preview/chat': ['./private-media/**/*'],");
  }
  if(!config.includes("'/api/firebase-preview/ai':")){
    config=config.replace('outputFileTracingIncludes: {',"outputFileTracingIncludes: { '/api/firebase-preview/ai': ['./private-ai/**/*'],");
  }
  if (!config.includes('inlineCss: true')) {
    if (!config.includes('experimental: {')) throw new Error('Unexpected Preview Next config');
    config=config.replace('experimental: {', 'experimental: {\n    inlineCss: true,');
  }
  await put(configPath,config);
}
if (process.argv.includes('--pages-only')) {
  await applyOverrides();
  console.log('Applied Preview adapters without rebuilding the existing Prisma backend.');
} else if (process.argv.includes('--bundle')) {
  const require = createRequire(resolve(here, 'package.json'));
  const { build } = require('esbuild');
  await build({ entryPoints: [resolve(here, 'backend.ts')], bundle: true, platform: 'node', format: 'esm',
    target: 'node22', packages: 'external', tsconfig: resolve(here, 'tsconfig.json'),
    outfile: resolve(app, 'src/lib/prisma-preview/backend.mjs') });
  await applyOverrides();
  const configPath = resolve(app, 'next.config.js');
  let config = await readFile(configPath, 'utf8');
  if (!config.includes('serverExternalPackages:')) config = config.replace('  nx: {},',
    "  nx: {},\n  serverExternalPackages: ['@nestjs/common', '@prisma/client', '@prisma/adapter-pg', 'reflect-metadata'],");
  await writeFile(configPath, config);
  console.log('Bundled Prisma backend and applied three-portal Preview adapters.');
} else {
  const hashes = {};
  async function source(path) {
    const bytes = await readFile(resolve(root, path));
    hashes[path] = createHash('sha256').update(bytes).digest('hex');
    return bytes.toString('utf8');
  }
  const models = text => text.replace(/generator\s+\w+\s*\{[^}]*\}/g, '').replace(/datasource\s+\w+\s*\{[^}]*\}/g, '').trim();
  const utility = await source('apps/services/utility-service/prisma/schema.prisma');
  const reviews = utility.match(/enum ReportTargetType\s*\{[\s\S]*?model RatingAggregate\s*\{[^}]*\}/)?.[0];
  if (!reviews) throw new Error('Unexpected utility schema');
  let schema = `generator client {
  provider = "prisma-client"
  output = "./generated"
  moduleFormat = "esm"
}
datasource db {
  provider = "postgresql"
}
${models(await source('apps/services/order-service/prisma/schema.prisma'))}
${models(await source('apps/services/shop-service/prisma/schema.prisma'))}
${models(await source('apps/services/catalog-service/prisma/schema.prisma'))}
${models(await source('apps/services/wallet-service/prisma/schema.prisma'))}
${models(await source('apps/services/promotion-service/prisma/schema.prisma'))}
${models(await source('apps/services/payment-service/prisma/schema.prisma')).replace(/enum PaymentStatus\s*\{[^}]*\}/, '').replace(/enum PaymentMethod\s*\{[^}]*\}/, '')}
${reviews}
model PortfolioIdentity {
  id String @id @default(uuid())
  provider String
  subject String
  enabled Boolean @default(true)
  grants PortfolioGrant[]
  sessions PortfolioSession[]
  @@unique([provider, subject])
}
model PortfolioGrant {
  id String @id @default(uuid())
  identityId String
  identity PortfolioIdentity @relation(fields: [identityId], references: [id])
  portal String
  shopId String?
  merchantId String?
  kind String @default("member")
  permissions Json
  enabled Boolean @default(true)
  @@unique([identityId, portal])
}
model PortfolioSession {
  digest String @id
  identityId String
  identity PortfolioIdentity @relation(fields: [identityId], references: [id])
  portal String
  expiresAt DateTime
  revokedAt DateTime?
  lastSeenAt DateTime @default(now())
  checkedAt DateTime @default(now())
  refreshCipher String?
  @@index([identityId, portal])
}
`;
  schema += `
model PortfolioOrderScope {
  orderId String @id
  scope String
  @@index([scope])
}
model PortfolioAudit {
  id String @id @default(uuid())
  actorId String
  operation String
  target String
  before String
  createdAt DateTime @default(now())
}
model PortfolioCartItem {
  id String @id @default(uuid())
  identityId String
  shopId String
  productId String
  skuId String
  productName String
  quantity Int
  price Int
  consumedAt DateTime?
  @@index([identityId])
}
model PortfolioCheckout {
  id String @id @default(uuid())
  identityId String
  key String
  fingerprint String
  result Json
  @@unique([identityId, key])
}
model PortfolioFulfillment {
  id String @id @default(uuid())
  identityId String
  key String
  fingerprint String
  state String @default("PENDING")
  payload Json
  effects PortfolioEffect[]
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  @@unique([identityId, key])
  @@index([state, createdAt])
}
model PortfolioEffect {
  id String @id @default(uuid())
  fulfillmentId String
  fulfillment PortfolioFulfillment @relation(fields: [fulfillmentId], references: [id])
  kind String
  target String
  ordinal Int
  payload Json
  state String @default("PENDING")
  attempts Int @default(0)
  dueAt DateTime @default(now())
  lease String?
  leasedAt DateTime?
  completedAt DateTime?
  error String?
  holds PortfolioResourceHold[]
  @@unique([fulfillmentId, kind, target])
  @@index([state, dueAt])
}
model PortfolioResourceHold {
  id String @id @default(uuid())
  effectId String
  effect PortfolioEffect @relation(fields: [effectId], references: [id])
  kind String
  resource String
  amount Int
  state String @default("HELD")
  @@unique([effectId, kind, resource])
  @@index([kind, resource, state])
}
model PortfolioSandboxEvent {
  eventId String @id
  paymentId String
  fingerprint String
  createdAt DateTime @default(now())
}
`;
  await put(resolve(here, '.runtime/before-review-r71.prisma'), schema.replace(reviews, ''));
  await put(resolve(here, '.runtime/schema.prisma'), schema);
  const repository = (await source('apps/services/order-service/src/app/modules/order/repositories/order.repository.ts'))
    .replace("'../../../../generated/prisma-client/client'", "'./generated/client'")
    .replace("import { PrismaService } from '../../../prisma/prisma.service';", "import type { PrismaClient as PrismaService } from './generated/client';")
    .replace("'../services/order-cancellation.policy'", "'./order-cancellation.policy'");
  await put(resolve(here, '.runtime/order.repository.ts'), repository);
  await put(resolve(here, '.runtime/order-cancellation.policy.ts'), await source('apps/services/order-service/src/app/modules/order/services/order-cancellation.policy.ts'));
  const repositories = [
    ['sku.repository.ts', 'catalog-service', 'sku'],
    ['wallet.repository.ts', 'wallet-service', 'wallet'],
    ['redemption.repository.ts', 'promotion-service', 'redemption'],
    ['payment.repository.ts', 'payment-service', 'payment'],
    ['refund.repository.ts', 'payment-service', 'refund'],
    ['cart-item.repository.ts', 'order-service', 'cart'],
  ];
  for (const [name, service, module] of repositories) {
    const text = (await source(`apps/services/${service}/src/app/modules/${module}/repositories/${name}`))
      .replaceAll('../../../../generated/prisma-client/client', './generated/client')
      .replace("import { PrismaService } from '../../../prisma/prisma.service';", "import type { PrismaClient as PrismaService } from './generated/client';")
      .replace('../services/payment-cancellation.policy', './payment-cancellation.policy');
    await put(resolve(here, '.runtime', name), text);
  }
  for (const name of ['order-allocation.ts']) await put(resolve(here, '.runtime', name),
    await source('apps/services/order-service/src/app/modules/order/services/' + name));
  await put(resolve(here, '.runtime/payment-cancellation.policy.ts'),
    await source('apps/services/payment-service/src/app/modules/payment/services/payment-cancellation.policy.ts'));
  for (const path of ['libs/configurations/src/lib/pagination.config.ts', 'libs/constants/src/lib/order.constant.ts',
    'libs/constants/src/lib/payment.constant.ts', 'libs/constants/src/lib/wallet.constant.ts',
    'libs/constants/src/lib/promotion.constant.ts', 'libs/utils/src/lib/order-code.util.ts'])
    await put(resolve(here, '.runtime/snapshot', path), await source(path));
  await put(resolve(here, '.runtime/source-manifest.json'), JSON.stringify({
    preparedAt: new Date().toISOString(), schema: createHash('sha256').update(schema).digest('hex'),
    hashes, changes: ['OrderRepository imports and type-only PrismaService injection; business logic unchanged',
      'Combined original Shop/Order/Catalog/Wallet/Promotion/Payment models; identical payment enums deduplicated',
      'Additional repositories use import/type-only PrismaService changes; business logic unchanged',
      'Durable Preview fulfillment, effect leases and resource holds added'],
  }, null, 2));
  console.log('Prepared additive Prisma schema and original OrderRepository snapshot.');
}
