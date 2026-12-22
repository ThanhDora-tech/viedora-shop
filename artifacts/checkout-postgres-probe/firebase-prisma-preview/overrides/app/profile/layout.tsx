import {headers} from 'next/headers';
import {redirect} from 'next/navigation';
import type {ReactNode} from 'react';
import {MainShell} from '../../components/MainShell';
import {portal,readSession} from '../../lib/firebase-preview';
import {loginPath} from '../../lib/return-path';

export default async function ProfileLayout({children}:{children:ReactNode}){
  const session=await readSession();
  if(!session){
    const path=(await headers()).get('x-viedora-profile-path');
    redirect(loginPath(portal==='customer'?path:undefined));
  }
  return <MainShell>
    <div className="container-page py-4 md:py-6 grid grid-cols-1 md:grid-cols-[210px_minmax(0,1fr)] gap-4 md:gap-6">
      <nav aria-label="Tài khoản" className="card p-4 text-sm flex flex-wrap md:flex-col gap-4 items-start self-start">
        {portal==='customer'&&session.kind==='member'&&<a href="/profile">Hồ sơ của tôi</a>}
        {portal==='customer'&&session.kind==='member'&&<a href="/profile/merchant">Đăng ký bán hàng</a>}
        <a href={portal==='customer'?'/profile/orders':'/orders'}>Đơn hàng</a>
        {portal==='customer'&&<a href="/profile/addresses">Sổ địa chỉ</a>}
        <a href="/finance">{portal==='customer'?'Ví xu':'Tài chính'}</a>
        <form action="/api/firebase-preview/session" method="post">
          <button type="submit" name="intent" value="logout" className="text-primary">Đăng xuất</button>
        </form>
      </nav>
      <div className="min-w-0">{children}</div>
    </div>
  </MainShell>;
}
