import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { portal, sessionCookie } from '../../../../lib/firebase-preview';
import { ApiError, financeCommand, finance } from '../../../../lib/prisma-preview/backend.mjs';
import { allowedOrigin } from '../session/origin';
const headers = { 'cache-control':'private, no-store' };
const fail=(e:unknown)=>NextResponse.json({error:e instanceof ApiError?e.code:'unavailable'},
  {status:e instanceof ApiError?e.status:e instanceof SyntaxError?400:503,headers});
export async function GET(){
  try { return NextResponse.json(await finance((await cookies()).get(sessionCookie)?.value,portal),{headers}); }
  catch(e){return fail(e);}
}
export async function POST(request:NextRequest){
  if(!allowedOrigin(request)) return new NextResponse(null,{status:403});
  try{
    const text=await request.text();
    if(Buffer.byteLength(text)>10000)return new NextResponse(null,{status:413});
    return NextResponse.json(await financeCommand((await cookies()).get(sessionCookie)?.value,portal,JSON.parse(text)),{headers});
  }catch(e){return fail(e);}
}
