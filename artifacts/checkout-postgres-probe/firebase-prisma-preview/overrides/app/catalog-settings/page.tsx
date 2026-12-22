import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {portal,sessionCookie} from '../../lib/firebase-preview';
import {ApiError,catalogOptions} from '../../lib/prisma-preview/backend.mjs';
import {CatalogSettings} from './CatalogSettings';
export default async function Page(){
  try{
    const options=await catalogOptions((await cookies()).get(sessionCookie)?.value,portal);
    return <CatalogSettings options={options}/>;
  }catch(e){
    if(e instanceof ApiError&&e.status===401)redirect('/firebase-preview');
    return <p className="card p-5 container-page my-6" role="alert">{e instanceof ApiError&&e.status===403?
      'Chỉ chủ dự án được quản lý danh mục, thương hiệu và thuộc tính.':'Chưa tải được dữ liệu. Vui lòng thử lại.'}</p>;
  }
}
