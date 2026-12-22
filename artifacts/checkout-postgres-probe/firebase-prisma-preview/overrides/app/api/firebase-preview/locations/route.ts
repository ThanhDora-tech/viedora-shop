import {NextRequest,NextResponse} from 'next/server';
import {locations,ApiError} from '../../../../lib/prisma-preview/backend.mjs';
import {portal} from '../../../../lib/firebase-preview';
export function GET(req:NextRequest){
  if(portal!=='customer'&&portal!=='seller')return new NextResponse(null,{status:404});
  const params=req.nextUrl.searchParams;
  const id=(key:string)=>params.has(key)?Number(params.get(key)):undefined;
  try{return NextResponse.json(locations(id('province'),id('district')),{headers:{'Cache-Control':'private, max-age=3600'}});}
  catch(e){return new NextResponse(null,{status:e instanceof ApiError?e.status:503});}
}
