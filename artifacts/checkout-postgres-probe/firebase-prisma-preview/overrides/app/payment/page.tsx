import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {portal,sessionCookie} from '../../lib/firebase-preview';
import {ApiError,addressBook,cartView,paymentView,locations} from '../../lib/prisma-preview/backend.mjs';
import {loginPath} from '../../lib/return-path';
import type {Cart} from '../cart/shop';
import {Checkout,Receipt} from './PaymentPanel';

export default async function PaymentPage({searchParams}:{searchParams:Promise<{items?:string;job?:string}>}){
  const {items,job}=await searchParams;
  const token=(await cookies()).get(sessionCookie)?.value;
  try{
    if(typeof job==='string')return <Receipt initial={await paymentView(token,portal,job)}/>;
    const cart:Cart=await cartView(token,portal);
    const ids=typeof items==='string'?items.split(','):[];
    const selected=cart.items.filter(i=>ids.includes(i.id));
    if(selected.length>0&&selected.length===ids.length&&selected.length<=20){
      const saved=await addressBook(token,portal).catch(e=>{
        if(e instanceof ApiError&&e.code==='address-private')return null;
        throw e;
      });
      return <Checkout items={selected} provinces={locations()} saved={saved}/>;
    }
  }catch(e){
    if(e instanceof ApiError&&e.status===401)redirect(loginPath('/payment?'+(typeof job==='string'?'job='+job:'items='+items)));
    return <p role="alert" className="card p-5">Chưa tải được thanh toán. <a className="underline" href="/cart">Về giỏ hàng</a></p>;
  }
  redirect('/cart');
}
