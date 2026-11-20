# Ứng dụng nhận diện & thu thập dữ liệu cây thuốc (MedPlant)

Khoa Công nghệ Thông tin – Trường Đại học Công nghiệp TP. Hồ Chí Minh

- **backend/** — FastAPI + SQLAlchemy (SQLite mặc định, đổi sang PostgreSQL bằng `DATABASE_URL`). Nhận diện bằng model ONNX: **BioCLIP 2 + Linear SVM + Platt** (70 loài, VietHerb70).
- **frontend/** — React + Vite, dạng PWA: một app dùng chung cho máy tính và điện thoại (camera có khung căn chỉnh, GPS, chạy offline, nhận diện offline).
- **Đưa lên mạng:** Tailscale Funnel → link HTTPS cố định `https://caythuoc.tail3cec87.ts.net`.

Thư mục dự án trong tài liệu này: `C:\KLTN\MEPLANT\medplant` (đổi cho đúng máy của bạn).

---

## 1. Cài đặt lần đầu (Windows)

Cần có: **Python 3.12**, **Node.js LTS** (https://nodejs.org), **Tailscale** (https://tailscale.com/download/windows).

### Backend

```powershell
cd C:\KLTN\MEPLANT\medplant\backend
pip install -r requirements.txt
pip install onnxruntime onnx          # chạy model ONNX (onnx chỉ dùng để kiểm tra model offline)
copy .env.example .env                # rồi sửa .env (xem mục 5)
```

Model ONNX chạy bằng CPU, **không cần torch / open_clip / GPU**. Thời gian nhận diện khoảng 0,5–1 giây/ảnh.

### Frontend

```powershell
cd C:\KLTN\MEPLANT\medplant\frontend
npm install           # tự chép bộ chạy WebAssembly vào public/ort (dùng cho nhận diện offline)
npm run build         # tạo frontend/dist để backend phục vụ giao diện
```

Lần chạy đầu backend tự tạo database `backend/medplant.db` và tài khoản **admin / admin123** (đổi ngay).

---

## 2. Chạy app hằng ngày

Bấm đúp file **`C:\KLTN\MEPLANT\medplant\chay_app.bat`**:

```bat
@echo off
cd /d C:\KLTN\MEPLANT\medplant\backend
python -m uvicorn app.main:app --port 8000
pause
```

Chờ các dòng sau rồi **giữ nguyên cửa sổ đen** (thu nhỏ được, đóng là app tắt):

```
Đã nạp ONNX bioclip2_svm_int8 (70 loài, τ=0.51, mức cao ≥ 0.75) trên CPUExecutionProvider
Application startup complete.
```

- Máy tính: http://localhost:8000
- Điện thoại / người khác: **https://caythuoc.tail3cec87.ts.net**

Muốn app tự chạy khi bật máy: `Windows + R` → `shell:startup` → kéo shortcut của `chay_app.bat` vào.

**Chỉ chạy MỘT backend.** Nếu còn server cũ chạy ngầm, server mới không mở được cổng 8000 và mọi thay đổi trong code sẽ “không có tác dụng”. Trước khi chạy lại:

```powershell
taskkill /IM python.exe /F
```

**Khi sửa code giao diện:** chạy lại `npm run build` trong `frontend`, rồi trên trình duyệt F12 → Application → Service Workers → **Unregister** → Ctrl+F5.
**Khi sửa code backend, `.env` hoặc `model/config.json`:** đóng cửa sổ đen và chạy lại `chay_app.bat`.

### Chế độ phát triển (sửa giao diện, tự tải lại)

Mở 2 terminal:

```powershell
# Terminal 1 — backend (đúng thư mục backend, nếu không sẽ lỗi "No module named 'app'")
cd C:\KLTN\MEPLANT\medplant\backend
python -m uvicorn app.main:app --reload --port 8000

# Terminal 2 — giao diện
cd C:\KLTN\MEPLANT\medplant\frontend
npm run dev           # http://localhost:5173, tự chuyển /api sang cổng 8000
```

- `--reload` chỉ theo dõi file `.py`; sửa `.json` thì phải chạy lại (hoặc thêm `--reload-include "*.json"`).
- Chế độ này **không** chạy offline và không qua được link Tailscale; chỉ để sửa code trên máy.

---

## 3. Link cố định bằng Tailscale Funnel (làm 1 lần)

1. Cài Tailscale, bấm biểu tượng Tailscale ở khay hệ thống → **Log in** bằng tài khoản Google.
2. Bật **Run unattended** (biểu tượng Tailscale → Preferences) để chạy cả khi khóa máy / tắt màn hình.
3. Đặt tên máy: https://login.tailscale.com/admin/machines → **⋯** → **Edit machine name** → `caythuoc`
   (hoặc PowerShell Administrator: `tailscale set --hostname=caythuoc`).
4. PowerShell **Run as administrator**:
   ```powershell
   tailscale funnel --bg 8000
   tailscale funnel status          # xem link
   ```
   Lần đầu lệnh in ra link để bật HTTPS/Funnel → mở link, bấm **Enable**, chạy lại lệnh.
5. Ghi link vào `backend/.env` (`FRONTEND_URL`, `CORS_ORIGINS`) rồi chạy lại backend.

Funnel chạy ngầm và tự bật lại sau khi khởi động máy — không cần gõ lại lệnh.

```powershell
tailscale funnel --bg off      # tắt chia sẻ ra internet
```

**Lưu ý:**
- Phần `tail3cec87` chỉ đổi được sang tên Tailscale gợi ý (DNS → Rename tailnet); muốn tên tùy ý phải có tên miền riêng + Cloudflare Named Tunnel.
- Máy tính phải bật và **không ngủ** (Power & sleep → Sleep: **Never**; laptop: *When I close the lid* → **Do nothing**; Device Manager → card Wi-Fi → Power Management → bỏ tích "Allow the computer to turn off this device").
- Mỗi lần đổi link, điện thoại phải cài lại app, đăng nhập lại, tải lại model offline (dữ liệu trình duyệt gắn theo từng link).

---

## 4. Dùng trên điện thoại

1. Mở link bằng **Safari** (iPhone) hoặc **Chrome** (Android) — **không** mở bên trong Zalo/Facebook (iPhone sẽ bung camera ra toàn màn hình). Trong Zalo: **⋯ → Mở bằng trình duyệt**.
2. Cài như app: Safari **Chia sẻ → Thêm vào MH chính**; Chrome **⋮ → Cài đặt ứng dụng**.
3. Khi chụp ảnh, bấm **Cho phép** Camera và Vị trí.

**Không lấy được vị trí trên iPhone** — bật đủ 3 nơi:
- Cài đặt → Quyền riêng tư & Bảo mật → **Dịch vụ định vị**: bật.
- Cùng chỗ đó → **Trang web Safari** (hoặc app **Chrome**) → *Khi dùng ứng dụng* + bật **Vị trí chính xác**.
- Safari → nút **aA** cạnh thanh địa chỉ → Cài đặt trang web → **Vị trí: Cho phép**.

Dòng 📍 phía trên màn hình chụp cho biết trạng thái GPS. iPhone chụp HEIC thì đổi: Cài đặt → Camera → Định dạng → **Tương thích nhất**.

**Giao diện cũ không cập nhật trên iPhone:** đóng hẳn app (vuốt lên) rồi mở lại; nếu vẫn cũ → Cài đặt → Safari → Nâng cao → Dữ liệu trang web → xóa `ts.net`.

---

## 4b. Dùng khi không có mạng (offline)

| Chức năng | Offline | Ghi chú |
|---|---|---|
| **Mục lục** (danh sách + chi tiết 70 loài) | ✅ | Khi có mạng, app tự lưu sẵn chi tiết mọi loài vào máy (ngầm, tối đa 1 lần/ngày). Lần đầu cài app: mở app **khi có mạng** và để khoảng 30 giây. |
| **Nhận diện** | ✅ nếu đã tải model offline | Nhận diện → **Tải model nhận diện offline** (~308 MB, mục 6) |
| **Đóng góp ảnh** (đã đăng nhập) | ✅ | Ảnh vào **hàng đợi** trên máy, có mạng thì tự gửi |
| **Đóng góp ảnh** (chưa đăng nhập) | ✅ | Vẫn vào được trang Đóng góp, ảnh vào hàng đợi. Có mạng lại → thanh trên cùng hiện *"Có n ảnh chụp lúc offline đang chờ gửi — **đăng nhập để gửi**"* → đăng nhập xong ảnh tự gửi |
| Đăng nhập | ❌ | Cần máy chủ kiểm tra mật khẩu. Đã đăng nhập từ trước thì vẫn giữ đăng nhập khi offline |
| Lưu lịch sử, phản hồi Đúng/Sai, đóng góp từ màn hình kết quả | ❌ | Cần máy chủ |

- Khi chưa đăng nhập, hàng đợi **không bị gửi** (không có token) nên ảnh không bị máy chủ từ chối nhầm; ảnh giữ trên máy tới khi đăng nhập.
- Khi có mạng mà chưa đăng nhập, trang Đóng góp vẫn yêu cầu đăng nhập như bình thường.
- Ảnh đại diện của loài khi offline chỉ hiện nếu service worker (`public/sw.js`) đã lưu ảnh đó.

---

## 5. File cấu hình `backend/.env`

```dotenv
SECRET_KEY=chuoi-ngau-nhien-that-dai
MODEL_ENABLED=true
MODEL_CONFIG=model/config.json
CONFIDENCE_THRESHOLD=0.51
TOP_K=3
FRONTEND_URL=https://caythuoc.tail3cec87.ts.net
CORS_ORIGINS=https://caythuoc.tail3cec87.ts.net,http://localhost:5173
INIT_ADMIN_USERNAME=admin
INIT_ADMIN_PASSWORD=admin123
INIT_ADMIN_EMAIL=admin@example.com
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=gmail_gui_thu@gmail.com
SMTP_PASSWORD=matkhauungdung16kytu
```

- **Ngưỡng nhận diện lấy từ `model/config.json`** (đi theo phiên bản model, xem mục 6). `CONFIDENCE_THRESHOLD` và `TOP_K` trong `.env` chỉ là giá trị dự phòng khi config của model không ghi.
- **Mỗi khóa chỉ ghi 1 lần** — nếu trùng, backend lấy dòng đầu tiên.
- `.env` chỉ được đọc khi backend khởi động → sửa xong phải chạy lại backend.
- `INIT_ADMIN_*` chỉ có tác dụng lần chạy đầu tiên.
- Đổi `SECRET_KEY` → mọi người phải đăng nhập lại (không mất dữ liệu).

Các thông số khác (mặc định trong `app/config.py`): `MAX_UPLOAD_MB` (10), `MIN_IMAGE_SIDE` (224), `BLUR_THRESHOLD`, `DARK_THRESHOLD`, `BRIGHT_THRESHOLD`, `DUPLICATE_HASH_DISTANCE`, `REJECTED_KEEP_DAYS` (30), `EXIF_TZ_OFFSET_HOURS` (7).

### Gửi mail "Quên mật khẩu" qua Gmail

1. Bật **Xác minh 2 bước** cho tài khoản Gmail gửi thư.
2. Tạo **mật khẩu ứng dụng**: https://myaccount.google.com/apppasswords → được 16 ký tự.
3. Điền `SMTP_USER` và `SMTP_PASSWORD` (16 ký tự **viết liền**) vào `.env`, chạy lại backend.

Chưa cấu hình SMTP thì link đặt lại mật khẩu được **in ra cửa sổ backend**. Mail chỉ gửi tới email có tài khoản trong app (admin mặc định dùng email giả `admin@example.com`). Link có hiệu lực 1 giờ; nhớ xem cả mục Spam.

---

## 6. Model nhận diện

### Kiến trúc

Một file ONNX duy nhất (xuất ở mục 11 của notebook `paper-ssrc.ipynb`):

```
ảnh 224×224 (đã chuẩn hóa mean/std) → BioCLIP 2 (ViT-L/14, đóng băng) → chuẩn hóa L2
  → Linear SVM (W, b) → Platt từng lớp → chia tổng = 1 → xác suất 70 loài
```

Đầu ra **đã là xác suất** — không lấy softmax lại. Tiền xử lý giống lúc train: crop vùng cây → cạnh ngắn = 224 (bicubic) → cắt giữa 224×224 → chuẩn hóa mean/std của CLIP.

### Cắm model

Đặt vào `backend/model/`:

| File | Nội dung |
|---|---|
| `config.json` | Cấu hình (mẫu bên dưới) |
| `model_int8.onnx` | Model nén INT8 (~308 MB) — notebook mục 11 |
| `model_fp32.onnx` | (tùy chọn) Model FP32 (~1,2 GB) — kết quả đúng như trong bài |
| `labels.json` | 70 mã loài (`bac_ha`, `bach_bo`, …) |
| `app_meta.json` | Notebook mục 11: thứ tự lớp lúc train, mean/std, τ |

```json
{
  "version": "bioclip2_svm_int8",
  "backend": "onnx",
  "model": "model_int8.onnx",
  "metadata": "app_meta.json",
  "labels": "labels.json",
  "device": "cpu",
  "confidence_threshold": 0.51,
  "tau_high": 0.75,
  "top_k": 3,
  "input_name": "pixel_values",
  "output_name": "probs",
  "normalize_input": true,
  "output_is_probabilities": true
}
```

- `normalize_input: true` — predictor chuẩn hóa mean/std trước khi đưa vào model (model notebook **không** tự chuẩn hóa). Không dùng khóa cũ `input_is_normalized` (nghĩa dễ hiểu ngược).
- **Thứ tự nhãn:** `app_meta.json` lưu tên thư mục lúc train (`01 bạc hà`), `labels.json` lưu mã loài (`bac_ha`). Predictor tự ghép theo dạng không dấu và sắp lại theo thứ tự đầu ra của model; nếu có chỗ lệch, log in `WARNING labels.json khác thứ tự model…`; nếu thiếu loài thì báo lỗi rõ ràng.
- **Server nên dùng FP32 nếu đủ RAM** (`"model": "model_fp32.onnx"`): INT8 làm lệch xác suất, đổi quyết định trả lời/từ chối ở 40/3.537 ảnh kiểm thử. INT8 giữ cho nhận diện offline.
- Nạp model lỗi → backend **báo lỗi**, không âm thầm chạy model giả.
- Các kiểu khác vẫn hỗ trợ trong `app/ml/predictor.py`: `svm_platt` (open_clip + `svm_calibrated_seed42.joblib`), `linear_head`, `full_model`, `zero_shot`.

Kiểm tra: http://localhost:8000/api/health → `"model": "bioclip2_svm_int8"`, `"threshold": 0.51`, `"threshold_high": 0.75`.

### Ba mức hiển thị trong ứng dụng

Theo độ tin cậy p của loài đứng đầu:

| Độ tin cậy | Ứng dụng xử lý |
|---|---|
| p < 0,51 (τ) | Từ chối: báo "Không xác định được loài" (thanh xám) |
| 0,51 ≤ p < 0,75 (τ_high) | Hiện loài, thanh **vàng**, nhãn "⚠ Chưa chắc chắn — hãy đối chiếu ảnh mẫu"; Top-3 hiện thành "Hãy so sánh thêm với" |
| p ≥ 0,75 | Hiện loài, thanh **xanh**, nhãn "✔ Độ tin cậy cao" |

Hai ngưỡng không được chọn theo cảm tính mà được xác định từ dữ liệu: mỗi ngưỡng là giá trị nhỏ nhất
đạt mục tiêu độ chính xác trên tập xác thực (99% với τ = 0,51 và 99,5% với τ_high = 0,75), sau đó được
kiểm chứng lại trên tập kiểm thử chưa dùng khi chọn ngưỡng (trung bình 5 lần chia), cho độ chính xác
98,9% ở mức được trả lời và [X]% ở mức độ tin cậy cao.
Các ngưỡng này được kiểm chứng trên ảnh web của VietHerb70; hiệu quả trên ảnh chụp thực tế được đo bằng
chức năng **Đánh giá model trên ảnh thật** (mục 8).

Lưu ý: **độ tin cậy** là xác suất model gán cho loài đứng đầu của **một ảnh**; **độ chính xác** là
tỷ lệ đoán đúng đo trên **cả tập ảnh** đã biết đáp án. Với model này, dự đoán đúng thường có độ tin
cậy rất cao (trung vị ≈ 0,98), dự đoán sai thường thấp (trung vị ≈ 0,57), nên ảnh có độ tin cậy
thấp được xếp vào mức "chưa chắc chắn".

Đổi ngưỡng: sửa `confidence_threshold` / `tau_high` trong `model/config.json` → chạy lại backend → chạy lại `prepare_web_model` (mục dưới) để bản offline dùng cùng ngưỡng.

### Chọn lại τ_high từ kết quả notebook

Notebook `tau_high_tu_ket_qua.ipynb` (Kaggle, không cần GPU) đọc lại thư mục `out` của lần chạy trước (`splits.csv`, `emb_bioclip2.npy`, `matrix_runs.csv`, `svm_calibrated_seed42.joblib`, `app_meta.json`) và in: bảng độ chính xác theo khoảng độ tin cậy, τ_high được chọn, bảng ba mức trên tập xác thực/kiểm thử, hình `hinh_tau_high.png`. Dòng kiểm tra phải khớp Bảng IX của bài (98,89% / 99,02%).

### Đánh giá model bằng dòng lệnh

```powershell
cd C:\KLTN\MEPLANT\medplant\backend
python -m scripts.evaluate --dir "D:\dataset\test"            # thư mục con = mã loài
python -m scripts.evaluate --dir "D:\dataset\test" --max-per-class 30
```

In ra: Top-1/Top-3; độ tin cậy trung vị khi đoán đúng và khi đoán sai; bảng "nếu đặt ngưỡng X thì
bao nhiêu % ảnh được trả lời và độ chính xác bao nhiêu"; hai ngưỡng hiển thị; các cặp loài hay nhầm.

### Nhận diện offline trên điện thoại

```powershell
cd C:\KLTN\MEPLANT\medplant\backend
python -m scripts.prepare_web_model                       # mặc định lấy model trong model/config.json
python -m scripts.prepare_web_model --model model_int8.onnx
```

Script **chép** model ONNX của notebook sang `backend/model/web/` và ghi `meta.json` (nhãn đúng thứ tự, mean/std, τ, τ_high, top_k). Trước khi chép, nó chạy thử model và chặn model có `ConvInteger` (không chạy được trên trình duyệt) hoặc kết thúc bằng Softmax.

> **Không dùng `scripts/export_onnx.py` cũ:** script đó xuất lại model theo kiểu cũ (gắn softmax lên đầu ra Platt, nén INT8 cả Conv) → xác suất sai và không chạy được trên trình duyệt.

Sau đó chạy lại backend → trên điện thoại vào **Nhận diện** (lúc chưa chọn ảnh) → ô **📴 Nhận diện khi không có mạng** → **Tải model nhận diện offline** (~308 MB, nên dùng Wi-Fi). Lần sau có model mới, ô này hiện nút **Cập nhật model mới**.

- Mất mạng (hoặc mất giữa chừng) → app tự nhận diện ngay trên máy, kết quả có dòng "Kết quả nhận diện ngay trên máy", vẫn có đủ ba mức tin cậy.
- Cần HTTPS (link `.ts.net`) hoặc `localhost`; chỉ hoạt động ở bản build (`npm run build`), không chạy ở `npm run dev`.
- iPhone RAM thấp có thể tải lại trang khi chạy model ~308 MB — giới hạn của Safari.
- Kiểm tra: `http://localhost:8000/api/model/offline` phải có `"threshold": 0.51`, `"threshold_high": 0.75`.

### Train lại với dữ liệu mới

1. Quản trị → **Model & Dataset** → **Đánh giá model trên ảnh thật** → tải CSV (lưu kết quả của model cũ **trước khi** train lại).
2. **Xuất dataset** (.zip gồm `train/ val/ test/` theo loài, `metadata.csv`, `labels.json`).
3. Gộp với VietHerb70, train trên Kaggle (notebook), xuất `model_int8.onnx` / `model_fp32.onnx` + `app_meta.json`. Nên giữ riêng một phần ảnh `camera` (chia theo người chụp / ngày chụp) để kiểm thử trên ảnh thật.
4. Đặt file vào thư mục model mới (vd `backend/model/v2/`) kèm `config.json`, `labels.json`.
5. Quản trị → **Thêm phiên bản** → **Kích hoạt** (không cần khởi động lại; nạp lỗi thì model cũ vẫn chạy).
6. Chạy `python -m scripts.prepare_web_model --config model/v2/config.json` cho bản offline.

---

## 7. Nhận diện, lịch sử và đóng góp

### Màn hình kết quả

Ngay dưới loài dự đoán và thanh độ tin cậy có hai nút (cần đăng nhập):

- **💾 Lưu vào lịch sử** — chỉ lượt nào bấm Lưu mới hiện ở **Của tôi → Lịch sử nhận diện**.
- **🌿 Đóng góp ảnh này vào dữ liệu** — chọn loài (mặc định loài model đoán, hoặc "Loài khác") và bộ phận cây → **📤 Gửi đóng góp** → ảnh vào hàng **Chờ duyệt** (nguồn `recognize`).

Bấm **Chọn ảnh khác** khi kết quả chưa lưu → app hỏi: *Lưu rồi chọn ảnh khác / Bỏ, không lưu / Hủy*.

Lượt **không lưu**: không hiện trong lịch sử, vẫn phản hồi Đúng/Sai được; ảnh trên máy chủ **tự xóa sau 24 giờ** (`UNSAVED_KEEP_HOURS` trong `routers/recognition.py`), chỉ giữ bản ghi kết quả để thống kê.

### Phản hồi Đúng/Sai (cuối trang kết quả)

| Người dùng làm | Đánh giá Đúng/Sai | Ảnh gửi cho Admin |
|---|---|---|
| ✔ Đúng | Ghi lại (tab Thống kê) | Không |
| ✘ Sai + chọn loài đúng | Ghi lại | Có — ô "Gửi ảnh" tích sẵn, bỏ tích được (nguồn `feedback`) |
| 🌿 Đóng góp ảnh này | — | Có (nguồn `recognize`) |

### Lịch sử nhận diện (Của tôi → Lịch sử nhận diện)

- Bảng hiện tên tiếng Việt + tên khoa học, độ tin cậy, phản hồi. Bấm vào một dòng (hoặc **Xem lại**) → trang `/me/history/<số>`: ảnh vùng đã crop, kết quả, ba mức tin cậy, Top-3, thông tin loài, phản hồi.
- **Xóa:** nút 🗑 cuối mỗi dòng; tích nhiều dòng (ô đầu bảng = chọn tất cả) → **🗑 Xóa đã chọn**; hoặc **🗑 Xóa lượt này** trong trang xem lại. Xóa cả file ảnh; ảnh đã gửi đóng góp là bản sao riêng nên không bị ảnh hưởng.
- Lượt cũ trước khi có nút Lưu được giữ nguyên (coi như đã lưu). Lượt nhận diện khi chưa đăng nhập không có trong lịch sử.

---

## 8. Quản trị

### Nguồn ảnh (cột `source`, ghi một lần lúc gửi, không đổi khi duyệt)

| Nguồn | Ảnh vào bằng cách |
|---|---|
| `camera` | Trang Đóng góp → 📷 Chụp ảnh |
| `upload` | Trang Đóng góp → 🖼 Chọn ảnh có sẵn |
| `recognize` | Màn hình kết quả → 🌿 Đóng góp ảnh này |
| `feedback` | Phản hồi ✘ Sai + để tích "Gửi ảnh" (ảnh model đã đoán sai) |

Mọi nguồn đều qua kiểm tra chất lượng, chống trùng ảnh và **chờ Admin duyệt**. Sau khi duyệt, ảnh nằm chung `storage/dataset/<loài>/`; nguồn vẫn lọc được nhờ cột `source` (có trong `metadata.csv` khi xuất).

### Model & Dataset

- **Xuất dataset (ảnh đã duyệt):** chia `train/val/test` theo tỉ lệ + seed. Muốn tất cả ảnh chung một chỗ: Val = 0, Test = 0. File zip **chỉ có ảnh từ app**, không có VietHerb70.
- **📊 Đánh giá model trên ảnh thật:** chạy model đang dùng lên mọi ảnh **đã duyệt** (loài Admin duyệt = đáp án), chạy nền (~0,5 giây/ảnh). Lọc theo nguồn. Kết quả: Top-1/Top-3, % ảnh được trả lời và độ chính xác, bảng ba mức (số ảnh sai ở mức "cao" tô đỏ), độ chính xác theo loài, các cặp hay nhầm, **tải CSV** từng ảnh. Kết quả giữ tới khi khởi động lại server.
  - Số liệu chính cho bài: nguồn **`camera`** (và `recognize`).
  - Nguồn `feedback` gồm ảnh model **đã đoán sai** → chấm bằng chính model đó sẽ gần 0%; dùng để xem model sai ở đâu, hoặc so model mới đã sửa được bao nhiêu lỗi cũ (với điều kiện không dùng các ảnh này để train).
- **Phiên bản model:** Thêm phiên bản (đường dẫn `config.json`) → Kích hoạt.

### Thống kê

Số ảnh mỗi loài (loài thiếu dữ liệu tô đỏ), tỉ lệ "Không xác định", độ chính xác theo phản hồi người dùng, các cặp hay nhầm theo phản hồi, bản đồ điểm thu mẫu.

---

## 9. Danh sách loài và ảnh đại diện

- **Nhập 70 loài:** Quản trị → Loài → **⬆ Nhập từ Excel/CSV** → chọn `danh_sach_70_loai.xlsx` (có nút tải file mẫu; nhận tên cột tiếng Việt có/không dấu). Cột **Mã loài** phải trùng `labels.json`. Nhập lại nhiều lần không bị trùng — loài đã có được cập nhật, ô trống giữ thông tin cũ.
- **Ảnh đại diện hàng loạt:** Quản trị → Loài → **🖼 Ảnh đại diện hàng loạt** → chọn thư mục dataset (thư mục con = mã loài). App tự chọn ảnh nét nhất mỗi loài, đổi/bỏ được trước khi tải lên.
- Nhập bằng dòng lệnh (tùy chọn): `python -m scripts.import_species --from-labels model/labels.json` hoặc `python -m scripts.import_species species.csv`.
- Loài mẫu tự nạp lúc đầu đã bỏ (`model/species_seed.json` rỗng); nếu còn loài mẫu cũ thì dùng nút **Xóa hẳn**.

---

## 10. Giao diện thương hiệu IUH

- Logo trường: lưu vào `frontend/public/brand/logo.png` (chưa có thì app dùng biểu tượng lá).
- Icon app (màn hình chính, tab trình duyệt) từ logo:
  ```powershell
  cd C:\KLTN\MEPLANT\medplant\frontend
  python scripts\make_icons.py                 # nền trắng
  python scripts\make_icons.py --bg "#12408a"  # nền xanh navy
  npm run build
  ```
  Trên điện thoại phải xóa app cũ khỏi màn hình chính rồi thêm lại để nhận icon mới.
- Chữ (tên app, khẩu hiệu, tên trường, địa chỉ): sửa trong `frontend/src/brand.js`.
- Màu chủ đạo: `--brand: #12408a;` ở đầu `frontend/src/styles.css`. Font: Be Vietnam Pro.
- Bố cục: logo sát góc trái, tài khoản sát góc phải, tên app + menu ở giữa. Trang Nhận diện trên máy tính chia 2 cột: chức năng bên trái, thông tin cây bên phải.

---

## 11. Luồng dữ liệu

```
Nhận diện   → ảnh lưu tạm storage/recognition/ (chỉ khi đã đăng nhập)
              ├ bấm 💾 Lưu       → hiện ở Lịch sử nhận diện (giữ ảnh)
              └ không lưu        → ảnh tự xóa sau 24 giờ, giữ bản ghi kết quả
Đóng góp    → kiểm tra chất lượng + chống trùng → storage/temporary/<loài>/   (Chờ duyệt)
  (camera / upload / recognize / feedback)
Mất mạng    → lưu hàng đợi offline trên điện thoại (IndexedDB) → tự gửi khi có mạng
              (chưa đăng nhập: giữ trên máy, nhắc "đăng nhập để gửi" khi có mạng)
Admin duyệt  → storage/dataset/<loài>/   (Đã duyệt)
Admin từ chối → storage/rejected/        (tự xóa sau 30 ngày)
Admin → Đánh giá trên ảnh thật → Xuất dataset (.zip) → train lại trên Kaggle → Kích hoạt model mới
```

- Ảnh gốc luôn được giữ kèm tọa độ crop; 224×224 chỉ sinh ra khi nhận diện hoặc xuất dataset.
- Thông tin ảnh (loài, nguồn, người gửi, GPS, giờ chụp, thiết bị…) nằm trong `backend/medplant.db`.
- Thời gian lưu theo UTC, hiển thị theo giờ Việt Nam.
- Ảnh bị máy chủ từ chối khi tự gửi lại (trùng, quá nhỏ, hỏng dữ liệu) xem ở **Của tôi → Hàng đợi offline → Ảnh bị máy chủ từ chối** (Gửi lại / Xóa).
- Lần đầu chạy bản mới, backend tự thêm cột `recognitions.saved` vào database cũ (không mất dữ liệu).

**Sao lưu:** chép `backend/medplant.db`, `backend/storage/`, `backend/model/` và `backend/.env`.

---

## 12. Cấu trúc thư mục

```
medplant/
  chay_app.bat               chạy app (bấm đúp)
  README.md                  hướng dẫn cài đặt, sử dụng
  backend/
    .env                     cấu hình (không chia sẻ file này)
    .env.example             mẫu file cấu hình
    medplant.db              database (tự tạo)
    requirements.txt         thư viện Python cần cài
    app/
      config.py              cấu hình
      database.py            kết nối database
      image_utils.py         EXIF, chất lượng ảnh, chống trùng, crop, resize cạnh ngắn + cắt giữa
      main.py                khởi động, tạo admin, nạp model, API model offline (/api/model/offline)
      models.py              bảng dữ liệu (recognitions có cột saved)
      schemas.py             dữ liệu trả về (thời gian UTC → giờ VN)
      security.py            mật khẩu, token, phân quyền
      services.py            di chuyển ảnh temporary/dataset/rejected
      ml/
        predictor.py         nạp model ONNX (hoặc open_clip), ba mức tin cậy
        predictor.backup.py
      routers/               auth, species (+ nhập Excel), images, recognition (lưu, xem lại, xóa, đóng góp),
                             admin (duyệt, thống kê, đánh giá ảnh thật, xuất dataset)
      image_utils.backup.py
    model/                   model nhận diện đang dùng
      app_meta.json          thứ tự lớp lúc train, mean/std, τ
      config.json            cấu hình model (ngưỡng τ = 0,51, τ_high = 0,75)
      labels.json            70 mã loài
      model_int8.onnx        model BioCLIP 2 + SVM + Platt, nén INT8
      web/                   model_int8.onnx + meta.json cho nhận diện offline (prepare_web_model)
      classifier.pt, config.backup.json, labels_vi.json
    scripts/
      export_onnx.py         (cũ, không dùng với model hiện tại)
      import_species.py      nhập loài bằng dòng lệnh
      prepare_web_model.py   chuẩn bị model offline cho điện thoại
    storage/                 dataset, exports, recognition, rejected, species, temporary — (tự tạo) ảnh nhận
                             diện, đóng góp, dataset, xuất file
  frontend/
    index.html               trang gốc của app
    package.json             thư viện JavaScript + lệnh build
    vite.config.js           cấu hình Vite
    dist/                    (tự tạo khi npm run build)
    public/
      manifest.webmanifest   khai báo PWA (cài như app)
      sw.js                  service worker (chạy offline)
      brand/
        logo.png             logo trường
        README.txt
      ort/                   (tự tạo khi npm install)
      apple-touch-icon.png, favicon.png, icon-192.png, icon-512.png, icon-maskable-512.png, icon.svg
    scripts/
      copy-ort.mjs           chép file WebAssembly của onnxruntime-web
      make_icons.py          tạo icon app từ logo trường
    src/
      api.js                 gọi API, token
      App.jsx                menu, phân quyền trang, thanh trạng thái offline/hàng đợi, lưu sẵn Mục lục
      auth.jsx               trạng thái đăng nhập
      brand.js               thông tin thương hiệu
      main.jsx               điểm khởi động React
      offline.js             hàng đợi offline + ảnh bị từ chối (không gửi khi chưa có token)
      offlineModel.js        nhận diện trên điện thoại (resize đúng như lúc train, ba mức tin cậy)
      styles.css             giao diện, màu thương hiệu
      components/            Brand, CameraCapture, common, ImageCropper, ImagePicker, OfflineModelCard — thành
                             phần dùng chung
      pages/                 AuthPages, Catalog, Contribute, HistoryDetail, Mine, Recognize — các trang
      pages/admin/           AdminOther, Review, SpeciesAdmin, SpeciesImagesBulk, SpeciesImport
    package-lock.json
  .gitignore, MK ứng dụng mail.txt, tree_folder.py

```

---

## 13. Cập nhật code từ file zip

File zip luôn bắt đầu bằng thư mục `medplant`:

1. Chuột phải file zip → **Extract All**.
2. Mở thư mục vừa giải nén → **Copy** thư mục `medplant` bên trong.
3. Mở `C:\KLTN\MEPLANT\` → **Paste** → **Yes** → **Replace the files in the destination**.

Sau khi chép: `taskkill /IM python.exe /F` → chạy lại backend → `npm run build` → Unregister Service Worker → Ctrl+F5.

**Không kéo thả file trong VS Code** — VS Code sẽ tự sửa sai đường dẫn import (`../../../../../frontend/src/...`). Nên tắt: Settings → tìm `update imports on file move` → JavaScript: **never**.

---

## 14. Xử lý lỗi thường gặp

| Hiện tượng | Nguyên nhân / cách sửa |
|---|---|
| `No module named 'app'` | Chạy uvicorn sai thư mục → `cd C:\KLTN\MEPLANT\medplant\backend` trước |
| `WinError 10013` / `10048` (cổng 8000) | Server cũ còn chạy → `netstat -ano \| findstr :8000` rồi `taskkill /PID <số> /F` (hoặc `taskkill /IM python.exe /F`) |
| Sửa backend mà không có tác dụng, `/docs` thiếu API mới | Đang chạy server cũ → tắt hết python rồi chạy lại một server |
| Sửa giao diện mà không thấy thay đổi | Chưa `npm run build`, hoặc Service Worker giữ bản cũ → F12 → Application → Service Workers → Unregister → Ctrl+F5 |
| `npm` / `uvicorn` không nhận lệnh | Chưa cài Node.js / dùng `python -m uvicorn ...`; cài xong phải mở lại VS Code |
| `ECONNREFUSED` trong terminal frontend, lỗi 500 khi đăng nhập | Backend chưa chạy |
| Link `.ts.net` báo 502 | Backend chưa chạy |
| Màn hình trắng | F12 → Console xem dòng đỏ; thường do thiếu file trong `src/pages` hoặc `index.html` bị hỏng |
| `Cannot read properties of null` ở trang xem lại | Backend chưa có API `GET /api/recognize/{rec_id}` → cập nhật `routers/recognition.py`, chạy lại server |
| `labels.json không khớp lớp lúc train` | `labels.json` thiếu/thừa loài so với `app_meta.json` |
| Log `WARNING labels.json khác thứ tự model…` | Bình thường: predictor đã tự sắp lại đúng thứ tự |
| Kết quả nhận diện lạ, sai nhiều | Kiểm tra `"normalize_input": true` trong `model/config.json` |
| Offline mở loài trong Mục lục báo "Không tải được thông tin loài" | Chưa lưu sẵn: mở app khi có mạng, để ~30 giây rồi thử lại (cần `App.jsx` bản mới) |
| Offline chưa đăng nhập bị đẩy ra trang Đăng nhập khi bấm Đóng góp | Thiếu `RequireAuthOrOffline` trong `App.jsx`, hoặc chưa build lại / Service Worker giữ bản cũ |
| Build lỗi `Failed to parse source … src/offline.js` với code có `useAuth`, `RequireAuth` | Dán nhầm nội dung `App.jsx` vào `offline.js` → chép lại đúng file (`offline.js` bắt đầu bằng `import … from "idb-keyval"`) |
| Không thấy ô "Nhận diện khi không có mạng" | Cập nhật `src/offlineModel.js` bản mới, build lại |
| Model offline cho kết quả khác online | Chạy lại `prepare_web_model`, trên máy bấm **Cập nhật model mới** |
| `Failed to resolve import "../../../../../frontend/src/..."` | VS Code đổi sai import → sửa về `../../api`, `../../components/common` |
| `Failed to resolve import "onnxruntime-web"` | Chạy `npm install` trong `frontend` |
| `Can't find variable: store` | Thiếu dòng `const store = createStore("medplant", "upload-queue");` trong `src/offline.js` |
| Camera iPhone bung toàn màn hình | Đang mở trong Zalo/Facebook → mở bằng Safari |
| Không có GPS | Chưa HTTPS, hoặc chưa cấp quyền vị trí (mục 4) |
| Giờ lệch 7 tiếng | Các trường thời gian trong `schemas.py` phải là `UTCDateTime`; chạy lại backend |
| "Field required" khi gửi ảnh từ hàng đợi | Ảnh trong hàng đợi bị Safari làm hỏng (bản cũ) → xóa và chụp lại |
| Không nhận mail quên mật khẩu | Kiểm tra `SMTP_USER`/`SMTP_PASSWORD` (mật khẩu ứng dụng), `FRONTEND_URL` không trùng dòng, xem Spam |
| Tắt màn hình thì điện thoại không vào được | Máy đang ngủ → xem lưu ý ở mục 3 |
| PowerShell hiện tiếng Việt lỗi font | Chỉ là hiển thị; dùng `Get-Content <file> -Encoding UTF8` |

---

## 15. Ghi chú bảo mật

- Đổi `SECRET_KEY` và mật khẩu admin mặc định; không chia sẻ file `.env`.
- Ai có link `.ts.net` đều mở được app: khách chỉ dùng Nhận diện và Mục lục; lưu lịch sử, đóng góp và quản trị cần đăng nhập. Riêng khi **offline**, khách được chụp ảnh đóng góp vào hàng đợi trên máy, nhưng ảnh **chỉ được gửi sau khi đăng nhập** (máy chủ luôn biết ai gửi).
- Ảnh đóng góp chỉ chủ ảnh và Admin xem được; ảnh trả về đã xóa EXIF/GPS. Vị trí GPS chỉ Admin xem.
- Ảnh lịch sử nhận diện chỉ chủ tài khoản xem được (trả về dạng ảnh thu nhỏ trong dữ liệu, không có đường dẫn công khai); ảnh lượt không lưu tự xóa sau 24 giờ.
- Token được truyền qua query (`?token=`) để thẻ `<img>` hiển thị ảnh có phân quyền — chấp nhận cho đồ án; khi triển khai thật nên chuyển sang cookie HttpOnly.
- Logo là nhãn hiệu của Trường — hỏi Khoa/giảng viên trước khi đưa app ra công khai.
- Thông tin công dụng/độc tính của cây chỉ mang tính tham khảo; app luôn hiện cảnh báo không thay thế ý kiến thầy thuốc. Kết quả mức "Chưa chắc chắn" cần đối chiếu ảnh mẫu, nhất là với loài có độc tính.