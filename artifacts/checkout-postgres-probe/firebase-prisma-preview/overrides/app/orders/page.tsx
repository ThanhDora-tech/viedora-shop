import { headers } from 'next/headers';
import { portal } from '../../lib/firebase-preview';
import { listProbe } from '../../lib/portal-orders';
import SellerPage from '../../trial-pages/seller';
import AdminPage from '../../trial-pages/admin';

export default async function Orders(props: {
  searchParams: Promise<{ status?: string; page?: string; shopId?: string; code?: string }>;
}) {
  if (portal === 'admin') return AdminPage(props);
  if (portal !== 'seller' || process.env.VERCEL_ENV !== 'preview' ||
      (await headers()).get('x-viedora-timing') !== '1') return SellerPage(props);

  const probe = listProbe();
  probe.timing = {};
  const start = performance.now();
  const page = await SellerPage(props);
  const pageMs = Math.round(performance.now() - start);
  return <>{page}<span hidden data-list-timing={JSON.stringify({ ...probe.timing, pageMs })} /></>;
}
