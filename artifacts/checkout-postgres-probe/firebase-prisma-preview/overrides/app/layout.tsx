import type { Metadata } from 'next';
import { Be_Vietnam_Pro } from 'next/font/google';
import Link from 'next/link';
import type { ReactNode } from 'react';
import './global.css';

const textFont = Be_Vietnam_Pro({
  weight: ['300', '400', '500', '600', '700'],
  subsets: ['latin', 'vietnamese'],
  display: 'swap',
  preload: false,
});

const role = process.env.VIEDORA_TRIAL_PORTAL;
const portal = role === 'admin' ? 'Admin' : role === 'seller' ? 'Seller' : role === 'customer' ? 'Customer' : '';
const brand = portal ? `VieDora-Shop · ${portal}` : 'VieDora-Shop';

export const metadata: Metadata = {
  title: brand,
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className={textFont.className}>
      <body className="min-h-screen bg-surface-alt text-ink">
        <header className="bg-white">
          <div className="container-page flex flex-wrap items-center justify-between gap-3 py-4">
            <a href={role === 'customer' ? '/' : '/firebase-preview'}>{brand}</a>
            <nav className="flex flex-wrap gap-x-4 gap-y-2 text-sm items-center">
              {process.env.VIEDORA_TRIAL_PORTAL==='seller'&&<Link href="/inventory">Shop và sản phẩm</Link>}
              {process.env.VIEDORA_TRIAL_PORTAL==='admin'&&<a href="/knowledge">Tài liệu chatbot</a>}
              {process.env.VIEDORA_TRIAL_PORTAL==='admin'&&<a href="/budget">Hạn mức</a>}
              {process.env.VIEDORA_TRIAL_PORTAL==='admin'&&<Link href="/catalog-settings">Danh mục sản phẩm</Link>}
              {process.env.VIEDORA_TRIAL_PORTAL==='customer'&&<Link href="/search">Sản phẩm</Link>}
              {process.env.VIEDORA_TRIAL_PORTAL==='customer'&&<><Link href="/cart">Giỏ hàng</Link><Link href="/profile/addresses">Sổ địa chỉ</Link></>}
              <Link href={process.env.VIEDORA_TRIAL_PORTAL==='customer'?'/profile/orders':'/orders'}>Đơn hàng</Link>
              {process.env.VIEDORA_TRIAL_PORTAL!=='customer'&&<a href="/placements">Quảng bá</a>}
              <a href="/messages">Tin nhắn</a>
              <a href="/notifications">Thông báo</a>
              {process.env.VIEDORA_TRIAL_PORTAL!=='seller'&&<a href="/marketing">{process.env.VIEDORA_TRIAL_PORTAL==='admin'?'Chiến dịch email':'Email ưu đãi'}</a>}
              <Link href="/finance">{process.env.VIEDORA_TRIAL_PORTAL==='customer'?'Ví xu':'Tài chính'}</Link>
              <Link href="/firebase-preview">Tài khoản</Link>
              {process.env.VIEDORA_TRIAL_PORTAL!=='customer'&&<Link href="/merchants">{process.env.VIEDORA_TRIAL_PORTAL==='admin'?'Duyệt người bán':'Trạng thái shop'}</Link>}
            </nav>
          </div>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
