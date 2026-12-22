import {NextRequest,NextResponse} from 'next/server';
import {cookies} from 'next/headers';
import {portal,sessionCookie} from '../../../../lib/firebase-preview';
import {notifications,readNotification,ApiError} from '../../../../lib/prisma-preview/backend.mjs';
import {allowedOrigin} from '../session/origin';
const headers={'Cache-Control':'private, no-store','Vary':'Cookie'};
const token=async()=>(await cookies()).get(sessionCookie)?.value;
function fail(e:unknown){
  return NextResponse.json({error:e instanceof ApiError?e.code:'unavailable'},
    {status:e instanceof ApiError?e.status:e instanceof SyntaxError?400:503,headers});
}
export async function GET(req:NextRequest){
  try{return NextResponse.json(await notifications(await token(),portal,Object.fromEntries(req.nextUrl.searchParams)),{headers});}
  catch(e){return fail(e);}
}
export async function POST(req:NextRequest){
  if(!allowedOrigin(req))return new NextResponse(null,{status:403});
  if(req.headers.get('content-type')?.split(';')[0].trim()!=='application/json')return new NextResponse(null,{status:415});
  try{
    const raw=await req.text();
    if(Buffer.byteLength(raw)>4096)return new NextResponse(null,{status:413});
    return NextResponse.json(await readNotification(await token(),portal,JSON.parse(raw)),{headers});
  }catch(e){return fail(e);}
}
