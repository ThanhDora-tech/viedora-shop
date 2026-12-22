import {NextRequest,NextResponse} from 'next/server';
import {cookies} from 'next/headers';
import {portal,sessionCookie} from '../../../../lib/firebase-preview';
import {readPhoto,ApiError} from '../../../../lib/prisma-preview/backend.mjs';
export async function GET(req:NextRequest){
  const query=req.nextUrl.searchParams;
  const original=query.get('original')==='1';
  const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
  try{
    const result=await readPhoto((await cookies()).get(sessionCookie)?.value,portal,query.get('id')??'',original);
    return new NextResponse(new Uint8Array(result.content),{headers:{...headers,'Content-Type':result.mime,
      ...(original?{'Content-Disposition':'attachment; filename="product.'+(result.mime==='image/png'?'png':'jpg')+'"'}:{})}});
  }catch(e){return new NextResponse(null,{status:e instanceof ApiError?e.status:503,headers});}
}
