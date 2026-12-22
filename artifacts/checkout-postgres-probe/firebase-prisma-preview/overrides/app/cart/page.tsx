import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {portal,sessionCookie} from '../../lib/firebase-preview';
import {ApiError,cartView} from '../../lib/prisma-preview/backend.mjs';
import {CartPanel} from './CartPanel';
import {loginPath} from '../../lib/return-path';

export default async function CartPage(){
  try{
    const data=await cartView((await cookies()).get(sessionCookie)?.value,portal);
    return <CartPanel initial={data}/>;
  }catch(e){
    if(e instanceof ApiError&&e.status===401)redirect(loginPath('/cart'));
    return <p role="alert" className="card p-5">Chưa tải được giỏ hàng. Vui lòng thử lại.</p>;
  }
}
