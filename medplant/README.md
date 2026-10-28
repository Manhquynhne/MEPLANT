# Ứng dụng nhận diện & thu thập dữ liệu cây thuốc (BioCLIP)

- **backend/** — FastAPI + SQLAlchemy (SQLite mặc định, đổi sang PostgreSQL bằng `DATABASE_URL`)
- **frontend/** — React + Vite, dạng PWA: một app dùng chung cho Desktop và Mobile (camera, GPS, offline)

## 1. Chạy backend

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate    |  Linux/Mac: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # Windows: copy .env.example .env  — rồi sửa SECRET_KEY
uvicorn app.main:app --reload --port 8000
```

- Lần chạy đầu tự tạo database, tài khoản **admin / admin123** (đổi ngay) và nạp loài mẫu từ `model/species_seed.json`.
- Tài liệu API: http://localhost:8000/docs
- Chưa có model / chưa cài torch: đặt `MODEL_ENABLED=false` trong `.env` để dùng model giả, vẫn chạy thử được toàn bộ giao diện.

## 2. Cắm model BioCLIP đã train

Đặt vào `backend/model/`:

| File | Nội dung |
|---|---|
| `config.json` | Sao chép từ `config.example.json` rồi sửa |
| `classifier.pt` | Checkpoint của bạn |
| `labels.json` | Danh sách `species_id` **theo đúng thứ tự class lúc train** |

`checkpoint_type` trong config:

- `linear_head`: BioCLIP đóng băng + `nn.Linear` (checkpoint là state_dict của head, hoặc dict chứa key `head`/`classifier`/`state_dict`).
- `full_model`: fine-tune cả backbone; checkpoint dạng `{"backbone": ..., "head": ...}`.
- `zero_shot`: không cần checkpoint, so khớp ảnh với tên khoa học.

Cách lưu khác thì sửa `_load_head` / `_load_full_model` trong `app/ml/predictor.py`.
Lưu ý: tiền xử lý dùng `preprocess` của open_clip — phải giống lúc train.

`species_id` trong `labels.json` phải trùng mã loài trong database. Tạo nhanh 70 loài:

```bash
python -m scripts.import_species --from-labels model/labels.json   # tạo loài từ labels
python -m scripts.import_species species.csv                       # nạp mô tả, ảnh đại diện từ CSV
```

Hoặc nhập trên giao diện: **Quản trị → Loài → ⬆ Nhập từ Excel/CSV** (có nút tải file mẫu, nhận cả tên cột tiếng Việt).

CSV cho script có cột `scientific_name` (bắt buộc) và tùy chọn: `id, common_name, other_names, family, description, features, used_parts, uses, toxicity, lookalikes, extra_info, image`.

Đổi model sau khi train lại: Admin → **Model & Dataset** → thêm phiên bản (đường dẫn `config.json` mới) → **Kích hoạt** (không cần khởi động lại server).

## 3. Chạy frontend

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173 — tự proxy /api sang :8000
```

**Triển khai một server duy nhất:** `npm run build` → backend tự phục vụ thư mục `frontend/dist`, mở http://localhost:8000.

### Dùng trên điện thoại

Camera và GPS trên trình duyệt **bắt buộc HTTPS** (trừ localhost). Cách nhanh để test:

```bash
npm run build                      # rồi chạy backend ở cổng 8000
cloudflared tunnel --url http://localhost:8000     # hoặc: ngrok http 8000
```

Mở link HTTPS trên điện thoại → menu trình duyệt → **Thêm vào màn hình chính** để cài như app.
Nhớ thêm domain đó vào `CORS_ORIGINS` và `FRONTEND_URL` nếu frontend và backend khác địa chỉ.

## 4. Luồng dữ liệu

```
User upload / camera → kiểm tra chất lượng → storage/temporary/<loài>/  (PENDING)
Admin duyệt → storage/dataset/<loài>/ (APPROVED)  |  storage/rejected/ (REJECTED, tự xóa sau 30 ngày)
Admin → Xuất dataset → .zip gồm train/ val/ test/ + metadata.csv + labels.json → train lại
```

Ảnh gốc luôn được giữ, kèm tọa độ crop; 224×224 chỉ được sinh ra khi nhận diện hoặc xuất dataset.

## 5. Các thông số chỉnh trong `.env`

`CONFIDENCE_THRESHOLD` (0.60), `TOP_K` (3), `MAX_UPLOAD_MB` (10), `MIN_IMAGE_SIDE` (224),
`BLUR_THRESHOLD`, `DARK_THRESHOLD`, `BRIGHT_THRESHOLD`, `DUPLICATE_HASH_DISTANCE`, `REJECTED_KEEP_DAYS`.

Ngưỡng của khung camera (độ nét, tỷ lệ màu lá, kích thước khung) ở đầu file
`frontend/src/components/CameraCapture.jsx` — chỉnh sau khi thử thực tế.

## 6. Cấu trúc thư mục

```
backend/
  app/
    main.py            khởi động, tạo admin, nạp model
    config.py          cấu hình
    models.py          bảng: Users, Species, SpeciesImages, Images, Recognition, ModelVersions, SpeciesProposals
    image_utils.py     EXIF, kiểm tra chất lượng, hash chống trùng, crop/resize
    ml/predictor.py    nạp BioCLIP + classifier
    routers/           auth, species, images (đóng góp), recognition, admin
  model/               config, labels, checkpoint, species_seed.json
  scripts/import_species.py
  storage/             (tự tạo) temporary/ dataset/ rejected/ species/ recognition/ exports/
frontend/
  public/              manifest, service worker, icon
  src/
    pages/             Recognize, Contribute, Catalog, Mine, AuthPages, admin/*
    components/        CameraCapture, ImageCropper, ImagePicker, common
    offline.js         hàng đợi offline (IndexedDB)
```

## 7. Ghi chú bảo mật khi triển khai thật

- Đổi `SECRET_KEY` và mật khẩu admin mặc định.
- Ảnh đóng góp chỉ chủ ảnh và Admin xem được; ảnh trả về đã xóa EXIF/GPS.
- Để `<img>` hiển thị ảnh có phân quyền, token được truyền qua query (`?token=`); chấp nhận được cho đồ án, khi triển khai thật nên chuyển sang cookie HttpOnly.
