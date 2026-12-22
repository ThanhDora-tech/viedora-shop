import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {portal,sessionCookie} from '../../lib/firebase-preview';
import {loginPath} from '../../lib/return-path';
import {ApiError,merchantView,locations} from '../../lib/prisma-preview/backend.mjs';
import {MerchantPanel} from './MerchantPanel';
export async function MerchantView(){
  try{
    const rows=await merchantView((await cookies()).get(sessionCookie)?.value,portal);
    return <MerchantPanel rows={rows} portal={portal} provinces={portal==='customer'?locations():[]}/>;
  }catch(e){
    if(e instanceof ApiError&&e.status===401)redirect(loginPath(portal==='customer'?'/profile/merchant':undefined));
    return <p className="card p-5 container-page my-6" role="alert">{e instanceof ApiError&&e.status===403?
      (portal==='admin'?'Chỉ chủ dự án được xem và duyệt hồ sơ người bán.':'Tài khoản này không có quyền quản lý hồ sơ bán hàng cá nhân.'):'Chưa tải được hồ sơ bán hàng. Vui lòng thử lại.'}</p>;
  }
}
