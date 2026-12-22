import Link from 'next/link';

const preview = process.env.VIEDORA_CUSTOMER_PREVIEW === '1';
const role = process.env.VIEDORA_TRIAL_PORTAL;
const staff = preview && (role === 'seller' || role === 'admin');
const groups = [
  {
    title: staff ? 'Quản lý' : 'Mua sắm',
    links: staff ? [
      role === 'seller' ? ['Shop và sản phẩm', '/inventory'] : ['Danh mục sản phẩm', '/catalog-settings'],
      ['Quảng bá', '/placements'],
      [role === 'seller' ? 'Trạng thái shop' : 'Duyệt người bán', '/merchants'],
    ] : [
      ['Trang chủ', '/'],
      ['Tìm sản phẩm', '/search'],
      ['Giỏ hàng', '/cart'],
    ],
  },
  {
    title: 'Tài khoản',
    links: [
      ['Tài khoản của tôi', preview ? '/firebase-preview' : '/profile'],
      ['Đơn hàng', staff ? '/orders' : '/profile/orders'],
      ['Thông báo', preview ? '/notifications' : '/profile/notifications'],
    ],
  },
  {
    title: preview ? 'Tiện ích' : 'Hỗ trợ khách hàng',
    links: preview ? [
      ['Tin nhắn', '/messages'],
      [staff ? 'Tài chính' : 'Ví xu', '/finance'],
      ...(role === 'seller' ? [] : [[role === 'admin' ? 'Chiến dịch email' : 'Email ưu đãi', '/marketing']]),
    ] : [
      ['Tin nhắn', '/chat'],
      ['Chính sách mua bán', '/policies'],
      ['Đổi trả và hoàn tiền', '/policies#returns'],
      ['Bảo hành', '/policies#warranty'],
      ['Giải quyết khiếu nại', '/policies#complaints'],
      ['Vận chuyển', '/policies#shipping'],
    ],
  },
];

export function Footer() {
  return (
    <footer className="hidden md:block bg-white border-t border-border-subtle mt-12">
      <div className="container-page py-10 grid grid-cols-1 md:grid-cols-4 gap-8 text-sm">
        <div>
          <div className="flex items-center gap-2 mb-3">
            <span aria-hidden="true" className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-primary text-white font-bold">
              V
            </span>
            <span className="text-base font-bold">VieDora-Shop</span>
          </div>
          <p className="text-ink-muted leading-relaxed text-xs">
            {staff ? 'Theo dõi đơn hàng, tin nhắn và tình hình kinh doanh.'
              : 'Khám phá sản phẩm từ nhiều cửa hàng, trò chuyện với người bán và theo dõi đơn hàng của bạn.'}
          </p>
        </div>
        {groups.map(({ title, links }) => (
          <nav key={title} aria-label={`Chân trang · ${title}`}>
            <h4 className="font-semibold mb-3">{title}</h4>
            <ul className="space-y-2 text-ink-muted text-xs">
              {links.map(([label, href]) => (
                <li key={href}>
                  <Link className="hover:text-primary transition-colors" href={href}>{label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-border-subtle">
        <div className="container-page py-4 text-xs text-ink-subtle text-center">
          © 2026 VieDora-Shop
        </div>
      </div>
    </footer>
  );
}
