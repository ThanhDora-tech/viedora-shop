import {NextResponse} from 'next/server';
import {ApiError,mailEvent} from '../../../../../lib/prisma-preview/backend.mjs';
export async function POST(req:Request){
  try{
    const raw=await req.text();
    if(Buffer.byteLength(raw)>65536)return new NextResponse(null,{status:413});
    return NextResponse.json(await mailEvent(raw,req.headers));
  }catch(e){return new NextResponse(null,{status:e instanceof ApiError?e.status:e instanceof SyntaxError?400:503});}
}
