# Ứng dụng nhận diện & thu thập dữ liệu cây thuốc (BioCLIP)

Khoa Công nghệ Thông tin – Trường Đại học Công nghiệp TP. Hồ Chí Minh

- **backend/** — FastAPI + SQLAlchemy (SQLite mặc định, đổi sang PostgreSQL bằng `DATABASE_URL`), mô hình BioCLIP.
- **frontend/** — React + Vite, dạng PWA: một app dùng chung cho máy tính và điện thoại (camera có khung căn chỉnh, GPS, chạy offline, nhận diện offline).
- **Đưa lên mạng:** Tailscale Funnel → link HTTPS cố định `https://caythuoc.tail3cec87.ts.net`.

---

## 1. Cài đặt lần đầu (Windows)

Cần có: **Python 3.12**, **Node.js LTS** (https://nodejs.org), **Tailscale** (https://tailscale.com/download/windows).

### Backend

```powershell
cd C:\KLTN\medplant\backend
pip install -r requirements.txt
pip install onnx onnxruntime          # chỉ cần nếu dùng nhận diện offline
copy .env.example .env                # rồi sửa .env (xem mục 5)
```

Máy không có GPU NVIDIA đời mới thì dùng bản `torch` CPU mặc định (máy có GT 730 cũng dùng CPU vì PyTorch không còn hỗ trợ card này). Nhận diện bằng CPU khoảng 1–2 giây/ảnh.

### Frontend

```powershell
cd C:\KLTN\medplant\frontend
npm install           # tự chép bộ chạy WebAssembly vào public/ort (dùng cho nhận diện offline)
npm run build         # tạo frontend/dist để backend phục vụ giao diện
```

Lần chạy đầu backend tự tạo database `backend/medplant.db` và tài khoản **admin / admin123** (đổi ngay).

---

## 2. Chạy app hằng ngày

Bấm đúp file **`C:\KLTN\medplant\chay_app.bat`**:

```bat
@echo off
cd /d C:\KLTN\medplant\backend
python -m uvicorn app.main:app --port 8000
pause
```

Chờ dòng `Application startup complete.` rồi **giữ nguyên cửa sổ đen** (thu nhỏ được, đóng là app tắt).

- Máy tính: http://localhost:8000
- Điện thoại / người khác: **https://caythuoc.tail3cec87.ts.net**

Muốn app tự chạy khi bật máy: `Windows + R` → `shell:startup` → kéo shortcut của `chay_app.bat` vào.

**Khi sửa code giao diện:** chạy lại `npm run build` trong `frontend` rồi tải lại trang (Ctrl+F5).
**Khi sửa code backend hoặc `.env`:** đóng cửa sổ đen và chạy lại `chay_app.bat`.

### Chế độ phát triển (sửa giao diện, tự tải lại)

Mở 2 terminal:

```powershell
# Terminal 1 — backend (đúng thư mục backend, nếu không sẽ lỗi "No module named 'app'")
cd C:\KLTN\medplant\backend
python -m uvicorn app.main:app --reload --port 8000

# Terminal 2 — giao diện
cd C:\KLTN\medplant\frontend
npm run dev           # http://localhost:5173, tự chuyển /api sang cổng 8000
```

Chế độ này **không** chạy offline và không qua được link Tailscale; chỉ để sửa code trên máy.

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

---

## 5. File cấu hình `backend/.env`

```dotenv
SECRET_KEY=chuoi-ngau-nhien-that-dai
MODEL_ENABLED=true
MODEL_CONFIG=model/config.json
CONFIDENCE_THRESHOLD=0.50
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

## 6. Model BioCLIP

### Cắm model đã train

Đặt vào `backend/model/`:

| File | Nội dung |
|---|---|
| `config.json` | Sao chép từ `config.example.json` rồi sửa |
| `classifier.pt` | Checkpoint đã train |
| `labels.json` | Danh sách mã loài **theo đúng thứ tự class lúc train** (70 nhãn: `bac_ha`, `bach_bo`, …) |

`checkpoint_type`: `linear_head` (BioCLIP đóng băng + lớp tuyến tính), `full_model` (fine-tune cả backbone), `zero_shot` (không cần checkpoint). Cách lưu khác (vd. SVM scikit-learn) thì sửa `app/ml/predictor.py` cho khớp **đúng tiền xử lý lúc train** (chuẩn hóa L2, cách crop, thứ tự nhãn).

Kiểm tra: http://localhost:8000/api/health → `"model": "v1"` là đã nạp; `"dummy"` là nạp lỗi (xem log backend).

### Đánh giá model đúng như trong app

```powershell
cd C:\KLTN\medplant\backend
python -m scripts.evaluate --dir "D:\dataset\test"            # thư mục con = mã loài
python -m scripts.evaluate --dir "D:\dataset\test" --max-per-class 30
```

In ra Top-1/Top-3, độ tin cậy khi đúng/sai, bảng "nếu đặt ngưỡng X thì…", gợi ý `CONFIDENCE_THRESHOLD`, các cặp loài hay nhầm.
Lưu ý: **độ tin cậy** hiển thị (vd 55%) khác **độ chính xác** (vd 97%); với SVM/70 loài, con số tin cậy thường thấp dù đoán đúng.

### Nhận diện offline trên điện thoại

```powershell
cd C:\KLTN\medplant\backend
python -m scripts.export_onnx --check-dir "D:\dataset\test"
```

Tạo `backend/model/web/model_int8.onnx` (~90 MB) + `meta.json`. Chạy lại backend → trên điện thoại vào **Nhận diện → Tải model nhận diện offline** (khi có mạng, nên dùng Wi-Fi). Mất mạng thì app tự nhận diện ngay trên máy. Chỉ hoạt động ở bản build (`npm run build`), không chạy ở `npm run dev`. Train lại model → chạy lại lệnh trên, điện thoại sẽ hiện nút **Cập nhật model mới**.

### Train lại với dữ liệu mới

Quản trị → **Model & Dataset** → **Xuất dataset** (.zip gồm `train/ val/ test/` theo loài, `metadata.csv`, `labels.json`) → upload lên Kaggle, train → đặt file model mới vào `backend/model/` → **Thêm phiên bản** → **Kích hoạt** (không cần khởi động lại).

---

## 7. Danh sách loài và ảnh đại diện

- **Nhập 70 loài:** Quản trị → Loài → **⬆ Nhập từ Excel/CSV** → chọn `danh_sach_70_loai.xlsx` (có nút tải file mẫu; nhận tên cột tiếng Việt có/không dấu). Cột **Mã loài** phải trùng `labels.json`. Nhập lại nhiều lần không bị trùng — loài đã có được cập nhật, ô trống giữ thông tin cũ.
- **Ảnh đại diện hàng loạt:** Quản trị → Loài → **🖼 Ảnh đại diện hàng loạt** → chọn thư mục dataset (thư mục con = mã loài). App tự chọn ảnh nét nhất mỗi loài, đổi/bỏ được trước khi tải lên.
- Nhập bằng dòng lệnh (tùy chọn): `python -m scripts.import_species --from-labels model/labels.json` hoặc `python -m scripts.import_species species.csv`.
- Loài mẫu tự nạp lúc đầu đã bỏ (`model/species_seed.json` rỗng); nếu còn loài mẫu cũ thì dùng nút **Xóa hẳn**.

---

## 8. Giao diện thương hiệu IUH

- Logo trường: lưu vào `frontend/public/brand/logo.png` (chưa có thì app dùng biểu tượng lá).
- Icon app (màn hình chính, tab trình duyệt) từ logo:
  ```powershell
  cd C:\KLTN\medplant\frontend
  python scripts\make_icons.py                 # nền trắng
  python scripts\make_icons.py --bg "#12408a"  # nền xanh navy
  npm run build
  ```
  Trên điện thoại phải xóa app cũ khỏi màn hình chính rồi thêm lại để nhận icon mới.
- Chữ (tên app, khẩu hiệu, tên trường, địa chỉ): sửa trong `frontend/src/brand.js`.
- Màu chủ đạo: `--brand: #12408a;` ở đầu `frontend/src/styles.css` (dùng công cụ chọn màu lấy đúng mã trên logo). Font: Be Vietnam Pro.
- Bố cục: logo sát góc trái, tài khoản sát góc phải, tên app + menu ở giữa. Trang Nhận diện trên máy tính chia 2 cột: chức năng bên trái, thông tin cây bên phải.

---

## 9. Luồng dữ liệu

```
User chụp / upload → kiểm tra chất lượng → storage/temporary/<loài>/   (Chờ duyệt)
Mất mạng → lưu hàng đợi offline trên điện thoại (IndexedDB) → tự gửi khi có mạng
Admin duyệt  → storage/dataset/<loài>/   (Đã duyệt)
Admin từ chối → storage/rejected/        (tự xóa sau 30 ngày)
Admin → Xuất dataset (.zip) → train lại trên Kaggle → Kích hoạt model mới
```

- Ảnh gốc luôn được giữ kèm tọa độ crop; 224×224 chỉ sinh ra khi nhận diện hoặc xuất dataset.
- Thông tin ảnh (loài, người gửi, GPS, giờ chụp, thiết bị…) nằm trong `backend/medplant.db`.
- Thời gian lưu theo UTC, hiển thị theo giờ Việt Nam.
- Ảnh bị máy chủ từ chối khi tự gửi lại (trùng, quá nhỏ, hỏng dữ liệu) xem ở **Của tôi → Hàng đợi offline → Ảnh bị máy chủ từ chối** (Gửi lại / Xóa).

**Sao lưu:** chép `backend/medplant.db`, `backend/storage/`, `backend/model/` và `backend/.env`.

---

## 10. Cấu trúc thư mục

```
medplant/
  chay_app.bat               chạy app (bấm đúp)
  backend/
    .env                     cấu hình (không chia sẻ file này)
    app/
      main.py                khởi động, tạo admin, nạp model, API model offline
      config.py              cấu hình
      models.py              bảng dữ liệu
      schemas.py             dữ liệu trả về (thời gian UTC → giờ VN)
      security.py            mật khẩu, token, phân quyền
      image_utils.py         EXIF (GPS, giờ chụp, thiết bị), chất lượng ảnh, chống trùng, crop
      services.py            di chuyển ảnh temporary/dataset/rejected
      ml/predictor.py        nạp BioCLIP + classifier
      routers/               auth, species (+ nhập Excel), images, recognition, admin
    model/
      config.json, classifier.pt, labels.json
      web/                   model ONNX cho nhận diện offline (tự tạo)
    scripts/
      import_species.py      nhập loài bằng dòng lệnh
      evaluate.py            đánh giá model
      export_onnx.py         xuất model cho điện thoại
    storage/                 (tự tạo) temporary/ dataset/ rejected/ species/ recognition/ exports/
    medplant.db              database (tự tạo)
  frontend/
    scripts/
      copy-ort.mjs           chép file WebAssembly của onnxruntime-web
      make_icons.py          tạo icon app từ logo trường
    public/
      brand/logo.png         logo trường
      ort/                   (tự tạo khi npm install)
      manifest.webmanifest, sw.js, favicon.png, icon-*.png
    src/
      brand.js               thông tin thương hiệu
      api.js, auth.jsx
      offline.js             hàng đợi offline + ảnh bị từ chối
      offlineModel.js        nhận diện trên điện thoại
      components/            Brand, CameraCapture, ImageCropper, ImagePicker, OfflineModelCard, common
      pages/                 Recognize, Contribute, Catalog, Mine, AuthPages
      pages/admin/           Review, SpeciesAdmin, SpeciesImport, SpeciesImagesBulk, AdminOther
    dist/                    (tự tạo khi npm run build)
```

---

## 11. Cập nhật code từ file zip

File zip luôn bắt đầu bằng thư mục `medplant`:

1. Chuột phải file zip → **Extract All**.
2. Mở thư mục vừa giải nén → **Copy** thư mục `medplant` bên trong.
3. Mở `C:\KLTN\` → **Paste** → **Yes** → **Replace the files in the destination**.

**Không kéo thả file trong VS Code** — VS Code sẽ tự sửa sai đường dẫn import (`../../../../../frontend/src/...`). Nên tắt: Settings → tìm `update imports on file move` → JavaScript: **never**.

---

## 12. Xử lý lỗi thường gặp

| Hiện tượng | Nguyên nhân / cách sửa |
|---|---|
| `No module named 'app'` | Chạy uvicorn sai thư mục → `cd C:\KLTN\medplant\backend` trước |
| `npm` / `uvicorn` không nhận lệnh | Chưa cài Node.js / dùng `python -m uvicorn ...`; cài xong phải mở lại VS Code |
| `ECONNREFUSED` trong terminal frontend, lỗi 500 khi đăng nhập | Backend chưa chạy |
| Link `.ts.net` báo 502 | Backend chưa chạy |
| Màn hình trắng | F12 → Console xem dòng đỏ; thường do thiếu file trong `src/pages` hoặc `index.html` bị hỏng |
| `Failed to resolve import "../../../../../frontend/src/..."` | VS Code đổi sai import → sửa về `../../api`, `../../components/common` |
| `Failed to resolve import "onnxruntime-web"` | Chạy `npm install` trong `frontend` |
| `Can't find variable: store` | Thiếu dòng `const store = createStore("medplant", "upload-queue");` trong `src/offline.js` |
| Camera iPhone bung toàn màn hình | Đang mở trong Zalo/Facebook → mở bằng Safari |
| Không có GPS | Chưa HTTPS, hoặc chưa cấp quyền vị trí (mục 4) |
| Giờ lệch 7 tiếng | Các trường thời gian trong `schemas.py` phải là `UTCDateTime`; chạy lại backend |
| "Field required" khi gửi ảnh từ hàng đợi | Ảnh trong hàng đợi bị Safari làm hỏng (bản cũ) → xóa và chụp lại |
| Không nhận mail quên mật khẩu | Kiểm tra `SMTP_USER`/`SMTP_PASSWORD` (mật khẩu ứng dụng), `FRONTEND_URL` không trùng dòng, xem Spam |
| Tắt màn hình thì điện thoại không vào được | Máy đang ngủ → xem lưu ý ở mục 3 |
| Mất kết quả khi xem chi tiết loài | Đã sửa: kết quả được giữ, dùng nút "Quay lại kết quả nhận diện" |

---

## 13. Ghi chú bảo mật

- Đổi `SECRET_KEY` và mật khẩu admin mặc định; không chia sẻ file `.env`.
- Ai có link `.ts.net` đều mở được app: khách chỉ dùng Nhận diện và Mục lục; đóng góp và quản trị cần đăng nhập.
- Ảnh đóng góp chỉ chủ ảnh và Admin xem được; ảnh trả về đã xóa EXIF/GPS. Vị trí GPS chỉ Admin xem.
- Token được truyền qua query (`?token=`) để thẻ `<img>` hiển thị ảnh có phân quyền — chấp nhận cho đồ án; khi triển khai thật nên chuyển sang cookie HttpOnly.
- Logo là nhãn hiệu của Trường — hỏi Khoa/giảng viên trước khi đưa app ra công khai.
- Thông tin công dụng/độc tính của cây chỉ mang tính tham khảo; app luôn hiện cảnh báo không thay thế ý kiến thầy thuốc.
