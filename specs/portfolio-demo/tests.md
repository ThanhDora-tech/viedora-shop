# VieDora-Shop — Bộ kiểm thử trước triển khai

**TEST-VD-001/r1 · 18/12/2026 · Ứng viên để QA duyệt**

[Spec r13](spec.md) · [Plan r52](plan.md) · [Task r2](tasks.md) · [Ma trận r2](analysis.md) · [Kết quả gốc đã lọc đường dẫn máy](evidence/baseline-r1.tap)

## 1. Kết quả cục bộ

Đã chạy 15 ca, **10 đạt và 5 chưa đạt**, không bỏ qua ca nào. Mã thoát 1 do các khẳng định nghiệp vụ thất bại. Mốc nguồn là `02599c4d25cb37800fb7c9464e781dcc2c9657f9`. Chưa thay đổi ứng dụng. Đơn vị kiểm tra là hàm, lớp dịch vụ hoặc hàm xử lý Convex với phụ thuộc thay thế trong bộ nhớ. Các kết quả này chưa chứng minh hành vi của hệ thống triển khai, quyền đầu cuối hoặc giao dịch PostgreSQL đồng thời.

| Ca | Phần được kiểm | Kết quả và bằng chứng |
| --- | --- | --- |
| O01–O03 | AC-07.1, AC-07.2, AC-07.3, AC-04.1 | PASS. Phân bổ voucher rồi xu, không âm, ma trận trạng thái, từ chối sai người và không hủy hai lần |
| O04 | AC-07.4 | PASS. Giảm 40.000 trên hai đơn 30.000 và 70.000. Cả hai nhận giảm, hủy hết trả đúng một lượt |
| O05, O06 | AC-07.4 · T17 | RED. Giảm 12.000 chỉ trên A. Sau khi hủy cả A và B theo cả hai thứ tự, số lượt đã dùng còn 1, kỳ vọng 0. Repository hủy chỉ phát sự kiện trả lượt với đơn giảm dương |
| P01, P02 | AC-08.1, AC-08.2 | PASS. Hủy khi chưa thu, hoàn theo đúng phần ONLINE đã thu. Gửi lặp không tạo thêm yêu cầu và giữ phần shop khác |
| P03 | AC-08.4 · T21 | RED. Dịch vụ chấp nhận đổi từ REJECTED về PENDING qua lệnh chung không có lý do. Cần chặn cả đường tắt này |
| K01, K04 | AC-11.3 | PASS. Khách không có quyền bị chặn, định danh chủ dự án có vai trò Admin xóa được tệp giả lập |
| K02, K03 | AC-11.3 · T27 | RED. Hàm xóa chấp nhận danh tính Admin dùng chung. Hàm liệt kê trả tài liệu chưa phân loại công khai. Chưa có kiểm soát riêng cho chủ dự án và tài liệu mẫu |
| M01, M02 | AC-12.1, AC-12.4 | PASS một phần. Hai lựa chọn độc lập, rút đồng ý lặp và lọc theo chủ đề. Chưa kiểm xác minh email, loại tài khoản demo, nhà cung cấp hay gửi thật |

## 2. Cách chạy và phạm vi QA

Chạy từ gốc kho mã trên Node.js 22.20.0. Cài cục bộ hai phụ thuộc với phiên bản và mã toàn vẹn khớp khóa pnpm của dự án. Dùng npm riêng cho thư mục kiểm thử vì máy chưa có bộ phụ thuộc Nx ở gốc. Không cần biến bí mật, DB, dịch vụ mạng hoặc tài khoản người dùng.

```powershell
npm.cmd ci --prefix tests/portfolio-demo --offline --ignore-scripts --no-audit --no-fund
npm.cmd --prefix tests/portfolio-demo test
```

Nếu máy mới chưa có cache, bỏ riêng `--offline` khi được phép tải các gói đã khóa. Lỗi tải gói hay lỗi nạp module là BLOCKED. Không coi đó là RED nghiệp vụ.

- [Runner](../../tests/portfolio-demo/package.json) dùng Node Test Runner, báo cáo TAP và lấy toàn bộ `suite/**/*.test.cjs`. Không lọc tên ca. [Khóa phụ thuộc](../../tests/portfolio-demo/package-lock.json) gồm TypeScript và Zod.
- [Bộ nạp](../../tests/portfolio-demo/suite/source.cjs) chuyển mã TS trong bộ nhớ, đọc enum từ schema đơn, nạp trực tiếp hàm nghiệp vụ từ repo. Thay thế decorator, lớp kết nối và khung đăng ký Convex. Không khởi động Nest, dịch vụ AI hay xử lý lưu trữ thật. Lỗi biên dịch hoặc phụ thuộc ngoài phạm vi phải được điều tra riêng.
- [Đơn và voucher](../../tests/portfolio-demo/suite/orders.test.cjs), [thanh toán và hoàn](../../tests/portfolio-demo/suite/refunds.test.cjs), [tài liệu và marketing](../../tests/portfolio-demo/suite/access.test.cjs) chứa cả dữ liệu mẫu và khẳng định. Dùng cùng đầu vào khi chạy lại sau thay đổi. Dữ liệu trong bộ nhớ không mô phỏng khóa DB, rollback, lớp xác thực mạng hoặc nhà cung cấp thật.
- Bản kê khóa cả thư mục suite, cấu hình, hướng dẫn và dữ liệu phụ thuộc. Mã ứng dụng là đối tượng cần sửa. Bản kê được tạo ở trạng thái ứng viên. Sau khi QA duyệt ghi SHA-256 vào [workflow](workflow.md). Trước Implement và Converge phải kiểm lại với chính hash đã duyệt.

**Thay đổi trình QA.** Đây là bộ đầu tiên của quy trình portfolio. Toàn bộ ba tệp ca tự động, bộ nạp, cấu hình, khóa phụ thuộc và 21 nhóm thủ công ở đây đều mới. Không thay đổi các tệp kiểm thử có sẵn. Bản kê `test-lock.v1.json` bao gồm cả kết quả lần chạy đầu. Khi chạy lại, lưu kết quả ở tệp mới. Không ghi đè mốc này hoặc thay điều kiện để hết lỗi.

## 3. Phép kiểm tích hợp, thủ công và vận hành

Mỗi nhóm MAN-xx bao phủ các AC của REQ-xx theo ma trận. Các nhóm chưa chạy trên bản tích hợp. Trạng thái **BLOCKED** ghi thiếu điều kiện cụ thể. **UNVERIFIED** ghi đã xác định cách kiểm, chưa có kết quả. Khi chạy, ghi revision, môi trường, điều kiện, kết quả mong đợi và thực tế theo từng AC cùng bằng chứng đã loại dữ liệu nhạy cảm. Đối chiếu cả giao diện, phản hồi server và dữ liệu sau khi tải lại. Kiểm quyền phải lặp qua API trực tiếp.

Dùng môi trường cô lập, hai người mua A và B có email thử được phép, hai shop khác chủ, một shop demo, hai phiên độc lập của cùng bộ tài khoản demo và tài khoản riêng chủ dự án. Dùng SKU có tồn hữu hạn, mã giảm giá, số dư thử, tệp ảnh và video đã có quyền sử dụng. Lưu trạng thái trước mỗi ca ghi và so lại sau ca. Chỉ dùng người nhận thử đã cho phép khi kiểm email. Không gửi tiền, không tạo vận đơn thật, không khôi phục đè dữ liệu public. Không đưa token, hộp thư, UID thật hoặc thông tin đơn lên báo cáo.

### MAN-01 — Truy cập công khai

AC-01.1, AC-01.2 · **BLOCKED · chưa có ba địa chỉ public đã xác nhận**

Dùng trình duyệt sạch từ mạng khác, không đăng nhập hosting, mở cả ba cổng. Tắt máy phát triển rồi mở chi tiết sản phẩm và đăng nhập. Kiểm phản hồi API và dữ liệu thật, không gọi localhost hay tunnel.

### MAN-02 — Thương hiệu

AC-02.1, AC-02.2 · **BLOCKED · chưa có tệp gốc LOGO-VD-01 đã đối chiếu**

So ba cổng với ảnh gốc trên desktop, mobile và bằng bàn phím. Đối chiếu logo, tên, favicon, thư, chatbot và footer. Thử tải chậm, rỗng, sai dữ liệu. Không mất điều khiển hay có hướng dẫn demo ngoài phạm vi.

### MAN-03 — Đăng ký và phiên

AC-03.1, AC-03.2, AC-03.3, AC-03.4 · **UNVERIFIED**

Đăng ký, dùng liên kết sai, hết hạn rồi xác minh thật. Chỉ cấp Customer, từ chối yêu cầu tự cấp quyền. Kiểm reload, refresh đồng thời, logout và phiên cũ. Hai phiên demo cùng danh tính vẫn độc lập. Chặn đổi và khôi phục email hoặc mật khẩu demo, vẫn cho người đăng ký đổi của mình.

### MAN-04 — Phân quyền và G1

AC-04.1, AC-04.2, AC-04.3, AC-04.4, AC-04.5 · **UNVERIFIED**

Đổi ID giữa A và B với hồ sơ, đơn, ví, media và chat. Gọi lệnh nhạy cảm trực tiếp và qua đường thay thế bằng Admin demo rồi chủ dự án. Đơn của A tại shop demo chỉ chủ dự án xử lý phía shop, A vẫn hủy hợp lệ. Seller demo chỉ xem tổng hợp. Dò danh sách, chi tiết, bộ lọc, xuất, cache và thông báo để loại lộ mã đơn, liên hệ, ghi chú và tọa độ.

### MAN-05 — Catalog

AC-05.1, AC-05.2 · **BLOCKED · cần catalog gốc đã lọc**

Chọn trước bộ lọc và biến thể có kết quả biết trước. Đối chiếu thứ tự, phân trang, trạng thái thiếu, danh mục và shop. Tạo, sửa, thử sai chủ hoặc sai dữ liệu rồi tải lại. Chỉ thay đổi hợp lệ tồn tại.

### MAN-06 — Merchant

AC-06.1, AC-06.2, AC-06.3, AC-06.4, AC-06.5 · **UNVERIFIED**

Đổi hồ sơ đúng và sai chủ. Gửi hồ sơ Merchant, thử quyền khi chờ, từ chối rồi duyệt bởi chủ dự án. Tạm khóa khi Seller có phiên và giỏ đang checkout. Không tạo đơn sau khi khóa. Giữ quyền Customer, chỉ chủ dự án tiếp quản. Đơn thường chỉ lộ mã, trạng thái, mốc và số liệu shop. Đơn G1 chỉ tổng hợp kể cả sau mở lại.

### MAN-07 — Giỏ, đơn và G2

AC-07.1, AC-07.2, AC-07.3, AC-07.4 · **UNVERIFIED**

Thêm, đổi số lượng và xóa dòng. So giá, phí và tổng. Thử SKU hết hàng, voucher hết hạn, gửi lặp và tranh mua đơn vị cuối. Xác nhận, giao, hoàn tất, thử nhảy bước và hủy sai trạng thái. Lặp O04–O06 trên DB với hai giao dịch đồng thời, sự kiện đến muộn và sau khi dùng lại mã. So giỏ, giữ chỗ, tồn, sổ ví và lượt voucher. Chỉ trả một lần sau lần hủy cuối.

### MAN-08 — Sandbox và G3

AC-08.1, AC-08.2, AC-08.3, AC-08.4 · **UNVERIFIED**

Thử đủ COD, WALLET, ONLINE, nạp, rút, giao và hoàn. Kiểm lời nhắc trước xác nhận và chặn lệnh live bằng cấu hình cùng nhật ký kết nối. Thử callback sai chữ ký, sai tiền, lặp, thu muộn. Với khoản 30.000 đã thu bị từ chối hoàn, giữ đơn hủy, hiện “Bị từ chối, chờ xử lý”. Chỉ chủ dự án mở lại cùng ID với lý do. Duyệt lại chưa ghi có. Biên nhận hợp lệ mới hoàn một lần, giữ nguyên 70.000 của shop kia. Kiểm thưởng, đối soát ở hai phía mốc 3 ngày bằng đồng hồ kiểm thử.

### MAN-09 — Media, đánh giá, báo cáo

AC-09.1, AC-09.2 · **BLOCKED · cần kho và xử lý video thật**

Tải ảnh, video đúng quyền rồi tệp sai loại, vượt cỡ hoặc khác chủ. Kiểm trạng thái, phát lại và lỗi xử lý. Đánh giá đúng dòng hàng đã hoàn tất, thử lặp, sửa, xóa và gửi lại. Kiểm tổng điểm, quyền gửi và xử lý báo cáo, từ chối Admin demo đọc dữ liệu riêng.

### MAN-10 — Chat và thông báo

AC-10.1, AC-10.2, AC-10.3 · **UNVERIFIED**

Trao đổi tin và ảnh giữa hai thành viên, ngắt mạng, nối lại và đọc lịch sử. Người ngoài thay ID, mở URL tệp hoặc dùng phiên đã thu hồi phải bị chặn. Với G1 chỉ A và chủ dự án tham gia. Kiểm thông báo đúng người, đánh dấu đọc, không lặp khi phát lại và không hiện nội dung riêng cho tài khoản chung.

### MAN-11 — Tri thức và AI

AC-11.1, AC-11.2, AC-11.3 · **BLOCKED · cần model, quyền và quota thật**

Chủ dự án thêm, thay và xóa tài liệu có câu trả lời kiểm chứng được. Admin demo chỉ đọc tài liệu mẫu công khai, không thấy tệp chưa phân loại và không sửa qua API. Tạo ba đánh giá riêng cùng khen “gói chắc”, hai đánh giá chê “giao chậm”. Trên sản phẩm mới, kiểm tóm tắt tiếng Việt có hai ý đúng chiều, không bịa, không đưa nội dung riêng của B. Thử dưới ba nhận xét khi chưa có cache, thiếu nguồn và hết quota. Phân biệt kết quả lưu cũ với lần tạo mới. Giữ bằng chứng đã gọi dịch vụ thật, không lưu nội dung riêng.

### MAN-12 — Marketing và quảng bá

AC-12.1, AC-12.2, AC-12.3, AC-12.4 · **BLOCKED · chưa xác minh dịch vụ gửi và nhận sự kiện thật**

Dùng hộp thử được phép. A đã xác minh chỉ chọn ưu đãi, B chỉ chọn nhắc voucher. Thêm ca chưa xác minh, demo, chưa đồng ý và rút đồng ý sau xếp hàng. Chỉ chủ dự án khởi chạy chiến dịch. Kiểm hộp thư, mã thư, webhook lặp hoặc giả và hủy đăng ký kể cả sau reset. Không chặn thư xác minh. Với quảng bá, so giá 1, 3, 7 ngày, hết chỗ, sai shop, gửi lặp, hết hạn và hủy ngay không hoàn phí.

### MAN-13 — Nguồn dữ liệu

AC-13.1, AC-13.2 · **BLOCKED · chưa có bộ nguồn được xác nhận đầy đủ**

Lập manifest ID, số lượng, checksum và quyền. So trước sau hai lần nhập trên bản sao. Nguồn gốc không đổi, liên kết mở được, không lẫn dữ liệu cá nhân hoặc credential cũ. Ghi rõ phần thiếu, không tự thay bộ mẫu.

### MAN-14 — Reset

AC-14.1, AC-14.2, AC-14.3, AC-14.4, AC-14.5 · **UNVERIFIED**

Tạo dữ liệu demo, tài khoản tự đăng ký, đơn G1, chat, ảnh, lượt G2 và yêu cầu G3. Xóa hợp lệ một đánh giá và từ chối xóa sai chủ. Chạy trùng, bỏ lịch, ngắt giữa chừng và thử ghi từ phiên bản cũ. So manifest và quyền sau phục hồi. Chỉ dữ liệu demo trở về mẫu, không hồi sinh nội dung đã xóa hoặc phát lại hiệu ứng.

### MAN-15 — Hạn mức

AC-15.1, AC-15.2, AC-15.3 · **BLOCKED · cần số liệu tài khoản từng dịch vụ**

Đối chiếu quyền, phí, thẻ và tự nâng cấp của từng gói. Dùng bộ đếm kiểm thử sát ngưỡng, không tiêu quota thật để gây lỗi. Kiểm cảnh báo, giới hạn tạo mới, bảo toàn dữ liệu và hiển thị gián đoạn nếu bị chặn. Đối chiếu lại với giới hạn thực.

### MAN-16 — Hiệu năng

AC-16.1, AC-16.2 · **BLOCKED · chờ bản tích hợp và tiêu chí Q-01**

Chỉ tại T37, chốt trước mạng, thiết bị, mốc nhàn rỗi, cỡ mẫu, ngưỡng và cách tổng hợp. Đo 1 và 5 phiên đi từ trang qua API và DB thật, tách lần đầu với lần lặp. Ghi trạng thái cache và hoạt động nền. Không giữ ấm hay yêu cầu đánh thức thủ công. Không dùng kết quả bản thử r50 để chấm.

### MAN-17 — Cảnh báo

AC-17.1, AC-17.2 · **BLOCKED · cần quyền hai kênh và thời hạn phát hiện**

Trong môi trường riêng được phép, tạo lỗi web, lỗi phát hành và gần hết quota. Kiểm email và issue, gộp lặp, phục hồi, thử hỏng riêng từng kênh rồi cả hai. Kiểm phát hiện độc lập, thử lại và nội dung không chứa dữ liệu riêng.

### MAN-18 — Sao lưu

AC-18.1, AC-18.2, AC-18.3 · **BLOCKED · cần kho riêng và mục tiêu phục hồi**

Kiểm mã hóa và khóa tách khỏi repo. Khôi phục DB, media, chat sang môi trường cách ly. So ID, quyền, tệp, thời gian, dữ liệu mất và tác vụ không được phát lại. Thử thiếu dung lượng, mất quyền, quá hạn và luân phiên đúng tệp của job.

### MAN-19 — CI và rollback

AC-19.1, AC-19.2, AC-19.3 · **BLOCKED · cần môi trường CI được phép**

Đưa bản hợp lệ và bản cố ý lỗi qua cùng pipeline trong môi trường riêng. Kiểm bản lỗi bị chặn, bí mật không ra client hoặc log, Preview không chạm public. Thử quay lui cả ba cổng với schema tương thích và diễn tập phục hồi dữ liệu riêng.

### MAN-20 — Bàn giao

AC-20.1, AC-20.2 · **UNVERIFIED**

Nhờ người chưa xem trước dùng đúng README tiếng Việt đi hết trải nghiệm 3–5 phút trên các link công khai. Đối chiếu đăng nhập demo, sandbox và giới hạn. Theo tài liệu chạy local, giải thích công nghệ, lần từ UI qua API đến DB, thử một sửa đổi nhỏ và tìm hướng dẫn phục hồi.

### MAN-21 — Đối chiếu cuối

AC-21.1, AC-21.2 · **UNVERIFIED**

Rà từng dòng ma trận với bản phát hành thực. Lần từ màn hình tới dữ liệu, kiểm các nhánh bị từ chối. Phần ngoài REQ-08 phải có tích hợp thật. Mỗi ngoại lệ phải có quyết định PO. Giữ trạng thái chưa đạt khi thiếu bằng chứng.
