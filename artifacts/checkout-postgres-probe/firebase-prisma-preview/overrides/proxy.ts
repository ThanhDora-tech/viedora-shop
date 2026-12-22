import { NextResponse, type NextRequest } from 'next/server';
export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const catalogAdmin=process.env.VIEDORA_TRIAL_PORTAL==='admin'&&(
    (request.method==='GET'&&['/budget','/api/firebase-preview/budget'].includes(path))||
    (request.method==='GET'&&path==='/catalog-settings')||
    (path==='/api/firebase-preview/catalog-options'&&['GET','POST'].includes(request.method)));
  const photo=request.method==='GET'&&path==='/api/firebase-preview/product-image'&&process.env.VIEDORA_TRIAL_PORTAL!=='admin';
  const inventory = process.env.VIEDORA_TRIAL_PORTAL==='seller'&&(
    (request.method==='GET'&&['/inventory','/api/firebase-preview/locations'].includes(path))||
    (path==='/api/firebase-preview/inventory'&&['GET','POST'].includes(request.method)));
  const staff = ['seller', 'admin'].includes(process.env.VIEDORA_TRIAL_PORTAL ?? '');
  const staffOrders = staff && (path === '/orders'
    || /^\/orders\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(path));
  const media = !staff && path==='/api/firebase-preview/media' && ['GET','POST','PUT'].includes(request.method);
  const merchant=(request.method==='GET'&&(path==='/api/firebase-preview/merchant'||(staff&&path==='/merchants')))||
    (request.method==='POST'&&path==='/api/firebase-preview/merchant'&&process.env.VIEDORA_TRIAL_PORTAL!=='seller');
  const shop = !staff && ((request.method==='GET' && (['/profile/merchant','/profile','/profile/password','/profile/addresses','/cart','/payment','/search','/api/firebase-preview/locations'].includes(path)
    || /^\/(product|shop)\/[0-9a-f-]{36}$/i.test(path))) ||
    (['/api/firebase-preview/account','/api/firebase-preview/cart','/api/firebase-preview/addresses'].includes(path) && ['GET','POST'].includes(request.method)));
  const read = request.method === 'GET' && (path === '/firebase-preview' || staffOrders || path === '/finance' || path === '/api/firebase-preview/finance'
    || path === '/api/firebase-preview/orders' || path === '/api/firebase-preview/fulfillment' || path === '/profile/orders' || /^\/profile\/orders\/[^/]+$/.test(path));
  const write = request.method === 'POST' && ['/api/firebase-preview/session', '/api/firebase-preview/orders', '/api/firebase-preview/operation',
    '/api/firebase-preview/fulfillment', '/api/firebase-preview/sandbox-payment', '/api/firebase-preview/sandbox-refund',
    '/api/firebase-preview/recovery', '/api/firebase-preview/finance', '/api/firebase-preview/feedback'].includes(path);
  const ai=(process.env.VIEDORA_TRIAL_PORTAL==='customer'&&path==='/api/firebase-preview/ai'&&request.method==='POST')||
    (process.env.VIEDORA_TRIAL_PORTAL==='admin'&&((path==='/knowledge'&&request.method==='GET')||
      (path==='/api/firebase-preview/knowledge'&&['GET','POST'].includes(request.method))));
  const inbox=(path==='/notifications'&&request.method==='GET')||
    (path==='/api/firebase-preview/notifications'&&['GET','POST'].includes(request.method));
  const chat=(path==='/messages'&&request.method==='GET')||
    (path==='/api/firebase-preview/chat'&&['GET','POST'].includes(request.method));
  const placement=staff&&((path==='/placements'&&request.method==='GET')||
    (path==='/api/firebase-preview/placements'&&['GET','POST'].includes(request.method)));
  const home=process.env.VIEDORA_TRIAL_PORTAL==='customer'&&request.method==='GET'&&path==='/';
  const mailPortal=process.env.VIEDORA_TRIAL_PORTAL;
  const marketing=(mailPortal==='admin'||mailPortal==='customer')&&(
    (path==='/marketing'&&request.method==='GET')||
    (path==='/api/firebase-preview/marketing'&&['GET','POST'].includes(request.method))||
    (request.method==='POST'&&path==='/api/firebase-preview/marketing/'+(mailPortal==='admin'?'events':'unsubscribe')));
  if (process.env.VIEDORA_CUSTOMER_PREVIEW !== '1' || process.env.VERCEL_ENV === 'production' || (!read && !write && !media && !shop && !merchant && !inventory && !catalogAdmin && !photo && !chat && !inbox && !ai && !placement && !home && !marketing))
    return new NextResponse('Not found', { status: 404 });
  if(path==='/profile'||path.startsWith('/profile/')){
    const headers=new Headers(request.headers);
    headers.set('x-viedora-profile-path',path);
    return NextResponse.next({request:{headers}});
  }
  return NextResponse.next();
}
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|placeholder.png).*)'] };
