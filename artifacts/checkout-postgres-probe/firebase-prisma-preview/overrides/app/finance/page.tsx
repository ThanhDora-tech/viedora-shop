import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { portal, sessionCookie } from '../../lib/firebase-preview';
import { finance, ApiError } from '../../lib/prisma-preview/backend.mjs';
import { FinancePanel } from './FinancePanel';

export default async function FinancePage() {
  try {
    const data=await finance((await cookies()).get(sessionCookie)?.value,portal);
    return <FinancePanel portal={portal} data={data}/>;
  } catch(e) {
    if(e instanceof ApiError && e.status===401)redirect('/firebase-preview');
    return <p role="alert" className="card p-5">{e instanceof ApiError&&e.status===403
      ?'Tài khoản này chưa được cấp quyền xem tài chính.':'Chưa tải được thông tin tài chính. Vui lòng thử lại.'}</p>;
  }
}
