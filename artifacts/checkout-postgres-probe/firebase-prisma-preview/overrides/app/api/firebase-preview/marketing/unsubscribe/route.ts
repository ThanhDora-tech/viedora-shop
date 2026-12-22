import {NextResponse} from 'next/server';
import {ApiError,unsubscribe} from '../../../../../lib/prisma-preview/backend.mjs';
export async function POST(req:Request){
  try{
    const body=await req.text();
    if(body.length>512)return new NextResponse(null,{status:413});
    const form=new URLSearchParams(body);
    if(form.get('List-Unsubscribe')!=='One-Click')return new NextResponse(null,{status:400});
    await unsubscribe(new URL(req.url).searchParams.get('token')??'');
    return new NextResponse('Đã xử lý yêu cầu hủy đăng ký.',{headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
  }catch(e){return new NextResponse(null,{status:e instanceof ApiError?e.status:503});}
}
