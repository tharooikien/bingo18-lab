# Bingo18 LAB 12.2

Ứng dụng web tiếng Việt để lưu lịch sử Bingo18, kiểm định tính ngẫu nhiên của mẫu đã ghi nhận và phân tích kết quả xổ số miền Trung (XSMT) theo đài.

## Điểm mới ở phiên bản 12.2

- **Nguồn chính thức Vietlott (`server.py`, `index.html`).** Ưu tiên đọc trực tiếp từ `https://vietlott.vn/vi/choi/bingo/thong-ke-so-trung?tab=1&subtab=0&nocatche=1` (bảng thời gian thực, kiểm tra khớp dòng `Tổng`), tự động dự phòng sang Minh Ngọc nếu Vietlott tạm lỗi.
- **Tăng tốc độ cập nhật.** Giảm chu kỳ giới hạn làm mới trên máy chủ và trình duyệt từ 90 giây xuống **30 giây** để bắt kỳ quay mới nhanh hơn.
- **Service Worker & API.** Nâng bộ đệm lên `bingo18-shell-12.2`, `/api/storage` trả `"version": "12.2"`.

## Điểm mới ở phiên bản 12.1

- **Độ chính xác số học cao cho mẫu nhỏ (`stats.js`, `lab10.js`).** Thay thế khoảng tin cậy xấp xỉ bằng **Clopper–Pearson chính xác** (nghịch đảo hàm beta không đầy đủ `regBeta`) cho tỉ lệ nhị thức và phân phối **Student-t** cho số trùng trung bình. Chuẩn hóa hàm chuẩn dùng `erfc` chính xác (~`10⁻¹⁴`) thay cho xấp xỉ Abramowitz–Stegun, bổ sung hiệu chỉnh liên tục (±0,5) cho runs test Wald–Wolfowitz và dùng `z = 1,959963984540054`.
- **Backtest khách quan walk-forward.** Trong tab **Kiểm định**, thêm bảng kiểm thử 4 chiến lược (cố định tổng 10 / bộ `2–3–5`, số nóng, số lạnh/gan, lặp lại kỳ trước) chỉ đọc dữ liệu trước kỳ cần đoán. Mỗi chiến lược được so với kỳ vọng lý thuyết chính xác tính trên 216 khả năng công bằng của đúng các bộ số nó chọn.
- **Service Worker & API.** Nâng bộ đệm lên `bingo18-shell-12.1`, `/api/storage` trả `"version": "12.1"`.

## Điểm mới ở phiên bản 12.0

- **Kiểm định thống kê (`stats.js`).** Tab **Kiểm định** mới cho Bingo18 (khi-bình phương tần suất số 1–6 tổng hợp và từng vị trí, phân phối tổng 3–18 có gộp nhóm đuôi kỳ vọng < 5, Nhỏ/Hòa/Lớn, runs test Wald–Wolfowitz, tự tương quan bậc 1) và bảng kiểm định đồng đều chữ số ngay trong tab **Xổ số miền Trung**. Áp dụng hiệu chỉnh Bonferroni cho ngưỡng ý nghĩa α = 0,05.
- **Lưu trữ bền vững trên máy chủ (`storage.py`, `sync.js`).** Hỗ trợ PostgreSQL qua biến môi trường `DATABASE_URL` (ví dụ Neon hoặc Supabase miễn phí) để dữ liệu Bingo18, XSMT và biên nhận gợi ý khóa còn nguyên sau khi Render Free ngủ hoặc khởi động lại. Khi chưa đặt `DATABASE_URL`, máy chủ dùng SQLite cục bộ (`DATA_DIR/bingo18.sqlite3`, mặc định `./data`) cho môi trường chạy trên máy cá nhân. Bổ sung đồng bộ lịch sử và đồng bộ gợi ý khóa giữa các thiết bị thông qua mã đồng bộ bí mật 32 ký tự.
- **Giao diện cải tiến (`ui.js`, `index.html`).** Chế độ sáng / tối / theo hệ thống, biểu đồ SVG có vạch kỳ vọng lý thuyết và đường cầu tổng có đường tham chiếu 10,5, hiển thị bóng kết quả mới nhất, thông báo nổi (toast), ghi nhớ tab đang mở qua `localStorage` và URL `#hash`.
- **Bảo mật, sửa lỗi và kiểm thử.** Máy chủ chỉ phục vụ danh sách trắng tệp tĩnh (`STATIC`), thêm CSP và các header bảo mật (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`), không ghi query string vào log, chuẩn hóa mã kỳ có số 0 đầu trước khi khử trùng lặp, kiểm tra trọn vẹn trang XSMT trước khi ghép dữ liệu, tránh làm hỏng số âm trong CSV, lập chỉ mục `Map` khi đối chiếu biên nhận, và bổ sung kiểm thử tự động Python (`test_server.py`, `test_xsmt.py`) cùng Node (`test_accuracy_export.cjs`, `test_stats.cjs`).

## Chức năng chính

- **Bingo18.** Đồng bộ kết quả từ Vietlott chính thức (giới hạn 30 giây/lần, dự phòng sang Minh Ngọc), xem kho lịch sử và thống kê, khóa gợi ý ngẫu nhiên theo biên nhận máy chủ và đối chiếu với kết quả thật. Kho trên thiết bị nằm trong IndexedDB; có thể tải thêm lịch sử từ kho máy chủ, sao lưu/khôi phục JSON, xuất Excel (.xlsx) 4 trang, xuất/nhập CSV.
- **Kiểm định.** Đánh giá mẫu đã ghi nhận so với mô hình quay công bằng độc lập (không tạo dự đoán).
- **Xổ số miền Trung.** Chọn 14 đài và giới hạn 7, 14, 30 hoặc tất cả kỳ đã đọc; hiển thị giải Tám, giải Đặc biệt, top 10 cặp hai số cuối, thống kê chữ số làm mượt `(c + 5) / (n + 50)` và kiểm định đồng đều chữ số.
- **Đối chiếu gợi ý đã khóa.** So sánh tỉ lệ trùng tổng, trùng đủ bộ 3 số (không xét thứ tự) và số trùng trung bình với mốc ngẫu nhiên tính từ 216 bộ có thứ tự kèm khoảng tin cậy 95%.

## Cấu hình lưu trữ bền vững (PostgreSQL miễn phí)

1. Tạo cơ sở dữ liệu PostgreSQL miễn phí trên Neon hoặc Supabase rồi sao chép chuỗi kết nối (`postgresql://...`).
2. Trong Render → dịch vụ Web → **Environment**, thêm biến `DATABASE_URL` với chuỗi kết nối trên rồi triển khai lại.
3. Mở `GET /api/storage` để kiểm tra phản hồi: `"backend": "postgres"`, `"durable": true`, `"ok": true`.

Khi chưa có `DATABASE_URL`, máy chủ vẫn hoạt động bình thường với SQLite cục bộ (`"backend": "sqlite"`, `"durable": false`). Trên Render Free, ổ đĩa SQLite có thể mất khi dịch vụ khởi động lại.

## Các đường dẫn API

- `GET /healthz`: trả `{"ok":true}` khi máy chủ sẵn sàng.
- `GET /api/results`: kết quả Bingo18 mới nhất, trạng thái nguồn và thông tin `storage`.
- `GET /api/history?before=<id>&limit=<n>`: phân trang kho lịch sử Bingo18 trên máy chủ (mới → cũ, tối đa 1.000 dòng/trang).
- `GET /api/xsmt`: kết quả XSMT theo đài (tối đa 7 trang/thứ, giới hạn 1 giờ/lần).
- `GET /api/storage`: trạng thái backend lưu trữ hiện tại và phiên bản `12.2`.
- `POST /api/checkpoint`: khóa một gợi ý cho kỳ đang chờ kế tiếp (yêu cầu cùng `Origin`/`Host`).
- `POST /api/receipts`: lấy lại danh sách gợi ý đã khóa gắn với `client_id` (yêu cầu cùng `Origin`/`Host`).

## Triển khai trên Render Free

| Thiết lập | Giá trị trong repository |
| --- | --- |
| Tên dịch vụ / gói | `bingo18-lab-free` / `free` |
| Runtime / biến môi trường | Python / `PYTHON_VERSION=3.12.7`, tùy chọn `DATABASE_URL` |
| Build Command | `pip install -r requirements.txt` |
| Start Command | `python server.py` |
| Health Check Path | `/healthz` |

## Dùng trên iPhone và cập nhật giao diện

1. Mở URL **HTTPS** bằng **Safari** → **Chia sẻ → Thêm vào Màn hình chính → Thêm**.
2. Khi có phiên bản mới, service worker `bingo18-shell-12.2` tải bản mới và nút **Cập nhật ứng dụng** sẽ hiện trong mục **Hướng dẫn**. Các phản hồi `/api/*` và `/healthz` luôn đi qua mạng.

## Chạy cục bộ và kiểm thử

```sh
python -m pip install -r requirements.txt
python server.py
```

Mở `http://localhost:8765`. Để chạy bộ kiểm thử tự động:

```sh
python -m unittest test_xsmt test_server -v
node test_accuracy_export.cjs
node test_stats.cjs
```

Chi tiết phân tích miền Trung nằm trong [XSMT.md](XSMT.md). [DEPLOY11.md](DEPLOY11.md) ghi lại hướng dẫn của bản 11.0.
