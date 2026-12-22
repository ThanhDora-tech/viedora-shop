import {NextRequest,NextResponse} from 'next/server';
import {cookies} from 'next/headers';
import {portal,sessionCookie} from '../../../../lib/firebase-preview';
import {customerProfile,accountCommand,ApiError} from '../../../../lib/prisma-preview/backend.mjs';
import {allowedOrigin} from '../session/origin';

const headers={'Cache-Control':'private, no-store'};
const session=async()=>(await cookies()).get(sessionCookie)?.value;
function clear(response:NextResponse){
  response.cookies.set(sessionCookie,'',{secure:true,httpOnly:true,path:'/',sameSite:'lax',maxAge:0});
  return response;
}
function fail(e:unknown){
  const code=e instanceof ApiError?e.code:'unavailable';
  const res=NextResponse.json({error:code},{status:e instanceof ApiError?e.status:e instanceof SyntaxError?400:503,headers});
  return code==='password-uncertain'||code==='session'?clear(res):res;
}
export async function GET(){
  try{return NextResponse.json(await customerProfile(await session(),portal),{headers});}
  catch(e){return fail(e);}
}
export async function POST(req:NextRequest){
  if(!allowedOrigin(req))return new NextResponse(null,{status:403});
  if(req.headers.get('content-type')?.split(';')[0].trim()!=='application/json')return new NextResponse(null,{status:415});
  try{
    const raw=await req.text();
    if(Buffer.byteLength(raw)>4096)return new NextResponse(null,{status:413});
    const result=await accountCommand(await session(),portal,JSON.parse(raw));
    const res=NextResponse.json(result,{headers});
    return result.status==='changed'?clear(res):res;
  }catch(e){return fail(e);}
}
