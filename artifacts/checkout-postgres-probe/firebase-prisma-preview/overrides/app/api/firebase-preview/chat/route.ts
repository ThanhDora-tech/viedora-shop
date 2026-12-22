import {NextRequest,NextResponse} from 'next/server';
import {cookies} from 'next/headers';
import {portal,sessionCookie} from '../../../../lib/firebase-preview';
import {chatView,chatSend,chatImage,chatIntent,ApiError} from '../../../../lib/prisma-preview/backend.mjs';
import {allowedOrigin} from '../session/origin';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Vary':'Cookie'};
const token=async()=>(await cookies()).get(sessionCookie)?.value;
function fail(e:unknown){
  return NextResponse.json({error:e instanceof ApiError?e.code:'unavailable'},
    {status:e instanceof ApiError?e.status:e instanceof SyntaxError?400:503,headers});
}
export async function GET(req:NextRequest){
  const q=req.nextUrl.searchParams;
  try{
    if(q.has('image')){
      const original=q.get('original')==='1';
      const image=await chatImage(await token(),portal,q.get('image')!,original);
      return new NextResponse(new Uint8Array(image.content),{headers:{...headers,'Content-Type':image.mime,
        ...(original?{'Content-Disposition':'attachment; filename="chat.'+(image.mime==='image/png'?'png':'jpg')+'"'}:{})}});
    }
    return NextResponse.json(await chatView(await token(),portal,Object.fromEntries(q)),{headers});
  }catch(e){return fail(e);}
}
export async function POST(req:NextRequest){
  if(!allowedOrigin(req))return new NextResponse(null,{status:403});
  const type=req.headers.get('content-type')?.split(';')[0].trim();
  const size=Number(req.headers.get('content-length'));
  const reject=()=>NextResponse.json({error:'chat-input'},{status:400,headers});
  try{
    if(type==='multipart/form-data'){
      if(!size||size>3300000)return reject();
      const data=await req.formData();
      const body=data.get('body'),proof=data.get('proof'),file=data.get('image');
      if(typeof body!=='string'||body.length>16384||typeof proof!=='string'||proof.length>4096||
        !file||typeof file==='string'||file.size>3145728||data.getAll('image').length!==1)return reject();
      return NextResponse.json(await chatSend(await token(),portal,JSON.parse(body),{
        proof:JSON.parse(proof),files:[Buffer.from(await file.arrayBuffer())]}),{headers});
    }
    if(type!=='application/json'||size>16384)return reject();
    const raw=await req.text();
    if(raw.length>16384)return reject();
    const body=JSON.parse(raw);
    const value=body?.action==='image-intent'?await chatIntent(await token(),portal,body.meta):
      await chatSend(await token(),portal,body);
    return NextResponse.json(value,{headers});
  }catch(e){return fail(e);}
}
