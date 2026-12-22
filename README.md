# VieDora-Shop

VieDora-Shop là dự án portfolio thương mại điện tử với ba cổng dùng chung nghiệp vụ đơn hàng. Bản mã nguồn này tập trung vào cách dựng Preview từ một revision, kiểm tra quyền theo cổng và quay lui cả bộ khi có lỗi.

| Cổng | Công việc chính |
| --- | --- |
| Customer | Tìm sản phẩm, thêm vào giỏ và theo dõi đơn hàng |
| Seller | Quản lý hàng hóa, tồn kho và đơn của cửa hàng |
| Admin | Quản lý danh mục, duyệt người bán và theo dõi hoạt động |

## Trải nghiệm dự kiến trong 3–5 phút

Preview đang được bảo vệ. Chưa có đường dẫn hoặc tài khoản công khai trong bản này. Khi có quyền truy cập, hãy dùng tài khoản thử đúng vai trò. Dữ liệu của cùng một tài khoản thử được chia sẻ giữa các phiên và có thể được khôi phục theo lịch. Chỉ dùng thông tin giả lập. Thanh toán và giao hàng đều được mô phỏng.

1. Ở Customer, tìm sản phẩm, xem thông tin cửa hàng và đặt một đơn thử. Ghi lại mã đơn.
2. Ở Seller của cửa hàng đó, tìm mã đơn, kiểm tra số lượng và trạng thái xử lý.
3. Quay lại Customer để kiểm tra lịch sử đơn. Ở Admin, xem danh mục hoặc trạng thái duyệt cửa hàng. Giữ nguyên phân quyền của từng tài khoản.

## Lần theo một đơn hàng trong mã nguồn

- [Giao diện đơn hàng](apps/webs/customer-web/src/app/profile/orders/page.tsx) hiển thị dữ liệu của người mua.
- [Mã chuẩn bị Preview](artifacts/checkout-postgres-probe/firebase-prisma-preview/prepare.mjs) tạo bản dùng riêng cho Preview từ các mô hình và lớp truy cập dữ liệu.
- [Lớp truy cập đơn hàng](apps/services/order-service/src/app/modules/order/repositories/order.repository.ts) và [schema](apps/services/order-service/prisma/schema.prisma) thể hiện quan hệ dữ liệu.
- [Kiểm thử đơn hàng](tests/portfolio-demo/suite/orders.test.cjs) và [kiểm thử hoàn tiền](tests/portfolio-demo/suite/refunds.test.cjs) minh họa các tình huống cần giữ đúng khi thay đổi nghiệp vụ.

## Kiểm tra cục bộ

Dùng Node.js 22.20.0, pnpm 10.25.0 và Git. Chạy từ gốc một checkout sạch. Các lệnh sau dùng Bash và npm để cài phụ thuộc kiểm thử từ lockfile.

```bash
export GITHUB_SHA="$(git rev-parse HEAD)"
node scripts/portfolio/release/publication.mjs --exact
node scripts/portfolio/release/verify.mjs --ci --inputs
npm ci --prefix tests/portfolio-demo --ignore-scripts --no-audit --no-fund
(cd tests/portfolio-demo && node --test --test-reporter=tap "suite/**/*.test.cjs")
```

[Quy trình CI](.github/workflows/portfolio.yml) ghi các bước cài bổ sung, kiểm migration bằng dữ liệu tổng hợp, cố ý làm hỏng Seller và dựng lại gói hợp lệ trên Linux. Cần mạng để tải các phụ thuộc chưa có trong cache. Các phép thử HTTP chạy trên máy, không cần tài khoản hạ tầng. Thư mục ứng dụng trong gói sau khi [kiểm tra và giải nén](scripts/portfolio/release/stage.mjs) là `apps/webs/customer-web`.

Đây là phần nguồn đã chọn cho Preview. Không dùng các lệnh Nx của monorepo gốc để khởi chạy toàn hệ thống từ bản này. [Diễn tập quay lui](scripts/portfolio/release/switch.mjs) kiểm việc đổi đồng bộ ba cổng trên máy. Khôi phục dữ liệu cần quy trình riêng. Workflow chưa phát hành lên hosting.
