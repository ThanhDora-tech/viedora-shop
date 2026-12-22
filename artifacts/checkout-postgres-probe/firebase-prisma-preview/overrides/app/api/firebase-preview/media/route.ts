import {NextRequest,NextResponse} from 'next/server';
import {cookies} from 'next/headers';
import {portal,sessionCookie} from '../../../../lib/firebase-preview';
import {ApiError,feedback,mediaIntent,prepareMedia,readMedia} from '../../../../lib/prisma-preview/backend.mjs';
import {allowedOrigin} from '../session/origin';

export const runtime='nodejs';
export const maxDuration=45;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'};
const token=async()=>(await cookies()).get(sessionCookie)?.value;
const fail=(e:unknown)=>NextResponse.json({error:e instanceof ApiError?e.code:'unavailable'},
  {status:e instanceof ApiError?e.status:e instanceof SyntaxError?400:503,headers});
function guard(req:NextRequest,limit:number){
  if(!allowedOrigin(req)||portal!=='customer')return new NextResponse(null,{status:403});
  const size=Number(req.headers.get('content-length'));
  if(!Number.isSafeInteger(size)||size<=0||size>limit)return new NextResponse(null,{status:413});
}
export async function POST(req:NextRequest){
  const denied=guard(req,1024);
  if(denied)return denied;
  try{return NextResponse.json(await mediaIntent(await token(),portal,await req.json()),{headers});}
  catch(e){return fail(e);}
}
export async function PUT(req:NextRequest){
  const denied=guard(req,3*1024*1024+16000);
  if(denied)return denied;
  try{
    const session=await token();
    if(!session)return new NextResponse(null,{status:401});
    const form=await req.formData();
    const file=form.get('file');
    if(!(file instanceof File)||file.size>3145728)return new NextResponse(null,{status:413});
    const {metadata,proof,body}=JSON.parse(String(form.get('data')));
    if(!metadata||file.type!==metadata.mime||body?.orderItemId!==metadata.orderItemId)
      return new NextResponse(null,{status:400});
    const ready=await prepareMedia(session,portal,metadata,proof,Buffer.from(await file.arrayBuffer()));
    return NextResponse.json(await feedback(session,portal,body,ready),{headers});
  }catch(e){return fail(e);}
}
export async function GET(req:NextRequest){
  try{
    const params=req.nextUrl.searchParams;
    const source=params.get('original')==='1';
    const {mime,content}=await readMedia(await token(),portal,params.get('id')??'',source);
    const total=content.length;
    const result=new Headers(headers);
    result.set('Content-Type',source?'application/octet-stream':mime);
    if(source)result.set('Content-Disposition','attachment; filename="review.'+mime.split('/')[1]+'"');
    result.set('Accept-Ranges','bytes');
    const range=req.headers.get('range');
    let start=0,end=total-1;
    if(range){
      const m=/^bytes=(\d*)-(\d*)$/.exec(range);
      if(m){
        start=m[1]?Number(m[1]):Math.max(0,total-Number(m[2]));
        if(m[1]&&m[2])end=Math.min(Number(m[2]),end);
      }
      if(!m||start>end||start>=total){
        result.set('Content-Range','bytes */'+total);
        return new NextResponse(null,{status:416,headers:result});
      }
      result.set('Content-Range','bytes '+start+'-'+end+'/'+total);
    }
    result.set('Content-Length',String(end-start+1));
    return new NextResponse(new Uint8Array(content.subarray(start,end+1)),{status:range?206:200,headers:result});
  }catch(e){return fail(e);}
}
