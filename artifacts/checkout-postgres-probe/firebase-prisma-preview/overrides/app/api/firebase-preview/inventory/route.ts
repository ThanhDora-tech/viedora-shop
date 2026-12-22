import {NextRequest,NextResponse} from 'next/server';
import {cookies} from 'next/headers';
import {portal,sessionCookie} from '../../../../lib/firebase-preview';
import {inventoryView,inventoryCommand,productImageIntent,ApiError} from '../../../../lib/prisma-preview/backend.mjs';
import {allowedOrigin} from '../session/origin';
const headers={'Cache-Control':'private, no-store'};
const token=async()=>(await cookies()).get(sessionCookie)?.value;
function fail(e:unknown){
  return NextResponse.json({error:e instanceof ApiError?e.code:'unavailable'},
    {status:e instanceof ApiError?e.status:e instanceof SyntaxError?400:503,headers});
}
export async function GET(){
  try{return NextResponse.json(await inventoryView(await token(),portal),{headers});}
  catch(e){return fail(e);}
}
export async function POST(req:NextRequest){
  if(!allowedOrigin(req))return new NextResponse(null,{status:403});
  const type=req.headers.get('content-type')?.split(';')[0].trim();
  try{
    if(type==='multipart/form-data'){
      const size=Number(req.headers.get('content-length'));
      if(!size||size>3500000)return NextResponse.json({error:'media-invalid'},{status:413,headers});
      const form=await req.formData();
      const raw=form.get('body'),proof=form.get('proof'),parts=form.getAll('files');
      if(typeof raw!=='string'||Buffer.byteLength(raw)>49152||typeof proof!=='string'||proof.length>4096||
        !parts.length||parts.length>4||parts.some(f=>typeof f==='string'))
        return NextResponse.json({error:'media-invalid'},{status:400,headers});
      const files=await Promise.all((parts as File[]).map(async f=>Buffer.from(await f.arrayBuffer())));
      return NextResponse.json(await inventoryCommand(await token(),portal,JSON.parse(raw),{proof:JSON.parse(proof),files}),{headers});
    }
    if(type!=='application/json')return new NextResponse(null,{status:415});
    const raw=await req.text();
    if(Buffer.byteLength(raw)>49152)return new NextResponse(null,{status:413});
    const body=JSON.parse(raw);
    return NextResponse.json(body?.action==='image-intent'?await productImageIntent(await token(),portal,body.meta):
      await inventoryCommand(await token(),portal,body),{headers});
  }catch(e){return fail(e);}
}
