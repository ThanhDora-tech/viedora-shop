import Link from 'next/link';
import {redirect} from 'next/navigation';
import {customerPath} from '../../lib/return-path';
import { portal, readSession } from '../../lib/firebase-preview';
import {Registration} from './AccountForms';
import {budgetMessages} from '../../lib/budget-messages';
const messages: Record<string, string> = {
  ...budgetMessages,
  permission: 'Tài khoản đã xác minh cần được cấp quyền cho cổng này.',
  verification: 'Hãy mở link xác minh trong thư rồi đăng nhập lại.',
  credentials: 'Kiểm tra lại địa chỉ email và mật khẩu.',
  changed: 'Đã đổi mật khẩu và đăng xuất trên mọi thiết bị. Hãy đăng nhập bằng mật khẩu mới.',
  'password-uncertain': 'Chưa xác nhận được kết quả đổi mật khẩu. Các phiên cũ đã đóng. Hãy đợi 15 giây rồi đăng nhập lại.',
  'slow-down': 'Bạn thao tác quá nhanh. Vui lòng thử lại sau.',
  unavailable: 'Tạm thời chưa kết nối được dịch vụ. Hãy thử lại.',
};
export default async function Login({ searchParams }: { searchParams: Promise<{ message?: string;returnTo?:string;mode?:string }> }) {
  const { message,returnTo,mode } = await searchParams;
  const target=portal==='customer'?customerPath(returnTo):undefined;
  const session = await readSession();
  if(session&&target)redirect(target);
  if(!session&&portal==='customer'&&(mode==='register'||mode==='resend'))
    return <Registration key={mode} mode={mode} target={target}/>;
  return <div className="container-page mx-auto max-w-lg space-y-5 py-10">
    <h1 className="text-2xl font-semibold">Đăng nhập {portal === 'customer' ? 'Customer' : portal === 'seller' ? 'Seller' : 'Admin'}</h1>
    {typeof message==='string'&&Object.hasOwn(messages,message)&&<p role="status">{messages[message]}</p>}
    {session ? <form action="/api/firebase-preview/session" method="post" className="flex flex-wrap gap-4">
      {portal==='customer'&&session.kind==='member'&&<Link href="/profile" className="btn-primary btn-md">Hồ sơ của tôi</Link>}
      {portal==='customer'&&<Link href="/profile/addresses" className="btn-outline btn-md">Sổ địa chỉ</Link>}
      <Link className="btn-primary btn-md" href={portal === 'customer' ? '/profile/orders' : '/orders'}>Đơn hàng</Link>
      <button name="intent" value="logout" className="btn-outline btn-md">Đăng xuất</button>
    </form> : <form action="/api/firebase-preview/session" method="post" className="grid gap-4">
      {target&&<input type="hidden" name="returnTo" value={target}/>}
      <label>Email<input name="email" type="email" autoComplete="username" maxLength={254} required className="mt-1 w-full rounded-md border px-3 py-2" /></label>
      <label>Mật khẩu<input name="password" type="password" autoComplete="current-password" minLength={8} maxLength={128} required className="mt-1 w-full rounded-md border px-3 py-2" /></label>
      <button name="intent" value="login" className="btn-primary btn-md">Đăng nhập</button>
      {portal==='customer'&&<div className="flex flex-wrap gap-4 justify-between text-sm text-primary">
        <Link href={{pathname:'/firebase-preview',query:{mode:'register',returnTo:target}}}>Tạo tài khoản</Link>
        <Link href={{pathname:'/firebase-preview',query:{mode:'resend',returnTo:target}}}>Gửi lại thư xác minh</Link>
      </div>}
    </form>}
  </div>;
}
