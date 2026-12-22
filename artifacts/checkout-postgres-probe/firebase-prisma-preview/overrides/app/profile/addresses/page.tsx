import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {portal,sessionCookie} from '../../../lib/firebase-preview';
import {loginPath} from '../../../lib/return-path';
import {ApiError,addressBook,locations} from '../../../lib/prisma-preview/backend.mjs';
import {AddressBook} from './AddressBook';

export default async function AddressesPage(){
  try{
    const rows=await addressBook((await cookies()).get(sessionCookie)?.value,portal);
    return <AddressBook initial={rows} provinces={locations()}/>;
  }catch(e){
    if(e instanceof ApiError&&e.status===401)redirect(loginPath('/profile/addresses'));
    return <div className="container-page py-6"><p role="alert" className="card p-5">
      {e instanceof ApiError&&e.code==='address-private'?'Hãy đăng nhập bằng tài khoản cá nhân để lưu địa chỉ.':'Chưa tải được sổ địa chỉ. Vui lòng thử lại.'}
    </p></div>;
  }
}
