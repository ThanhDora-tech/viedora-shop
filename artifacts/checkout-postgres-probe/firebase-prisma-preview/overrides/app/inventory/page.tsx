import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {portal,sessionCookie} from '../../lib/firebase-preview';
import {ApiError,inventoryView,locations} from '../../lib/prisma-preview/backend.mjs';
import {Inventory} from './Inventory';

export default async function InventoryPage(){
  try{
    const data=await inventoryView((await cookies()).get(sessionCookie)?.value,portal);
    return <Inventory {...data} provinces={locations()}/>;
  }catch(e){
    if(e instanceof ApiError&&e.status===401)redirect('/firebase-preview');
    return <div className="container-page py-6"><p role="alert" className="card p-5">
      {e instanceof ApiError&&e.status===403?'Shop chưa có quyền quản lý sản phẩm hoặc đang tạm khóa.':'Chưa tải được kho hàng. Vui lòng thử lại.'}
      <a className="block text-primary mt-3" href="/merchants">Xem trạng thái shop</a>
    </p></div>;
  }
}
