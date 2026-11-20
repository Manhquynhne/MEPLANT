"""In cây thư mục dự án MedPlant kèm mô tả (để dán vào báo cáo).

Đặt file này trong thư mục medplant/ rồi chạy:
    python cay_thu_muc.py                 # in ra màn hình + ghi cay_thu_muc.txt
    python cay_thu_muc.py D:\\khac\\medplant   # chỉ định thư mục khác

Sửa mô tả: thêm/sửa trong MO_TA (khóa = đường dẫn tương đối, dùng dấu /).
"""
import sys
import textwrap
from pathlib import Path

# ---------------- Mô tả từng file / thư mục ----------------
MO_TA = {
    "chay_app.bat": "chạy app (bấm đúp)",
    "README.md": "hướng dẫn cài đặt, sử dụng",
    "cay_thu_muc.py": "in cây thư mục này",

    "backend/.env": "cấu hình (không chia sẻ file này)",
    "backend/.env.example": "mẫu file cấu hình",
    "backend/requirements.txt": "thư viện Python cần cài",
    "backend/medplant.db": "database (tự tạo)",
    "backend/app/main.py": "khởi động, tạo admin, nạp model, API model offline (/api/model/offline)",
    "backend/app/config.py": "cấu hình",
    "backend/app/database.py": "kết nối database",
    "backend/app/models.py": "bảng dữ liệu (recognitions có cột saved)",
    "backend/app/schemas.py": "dữ liệu trả về (thời gian UTC → giờ VN)",
    "backend/app/security.py": "mật khẩu, token, phân quyền",
    "backend/app/image_utils.py": "EXIF, chất lượng ảnh, chống trùng, crop, resize cạnh ngắn + cắt giữa",
    "backend/app/services.py": "di chuyển ảnh temporary/dataset/rejected",
    "backend/app/ml/predictor.py": "nạp model ONNX (hoặc open_clip), ba mức tin cậy",
    "backend/app/routers": "auth, species (+ nhập Excel), images, recognition (lưu, xem lại, xóa, "
                           "đóng góp), admin (duyệt, thống kê, đánh giá ảnh thật, xuất dataset)",
    "backend/model": "model nhận diện đang dùng",
    "backend/model/config.json": "cấu hình model (ngưỡng τ = 0,51, τ_high = 0,75)",
    "backend/model/labels.json": "70 mã loài",
    "backend/model/app_meta.json": "thứ tự lớp lúc train, mean/std, τ",
    "backend/model/model_int8.onnx": "model BioCLIP 2 + SVM + Platt, nén INT8",
    "backend/model/model_fp32.onnx": "model bản FP32",
    "backend/model/web": "model_int8.onnx + meta.json cho nhận diện offline (prepare_web_model)",
    "backend/scripts/import_species.py": "nhập loài bằng dòng lệnh",
    "backend/scripts/evaluate.py": "đánh giá model",
    "backend/scripts/prepare_web_model.py": "chuẩn bị model offline cho điện thoại",
    "backend/scripts/export_onnx.py": "(cũ, không dùng với model hiện tại)",
    "backend/storage": "(tự tạo) ảnh nhận diện, đóng góp, dataset, xuất file",

    "frontend/package.json": "thư viện JavaScript + lệnh build",
    "frontend/vite.config.js": "cấu hình Vite",
    "frontend/index.html": "trang gốc của app",
    "frontend/scripts/copy-ort.mjs": "chép file WebAssembly của onnxruntime-web",
    "frontend/scripts/make_icons.py": "tạo icon app từ logo trường",
    "frontend/public/brand/logo.png": "logo trường",
    "frontend/public/ort": "(tự tạo khi npm install)",
    "frontend/public/sw.js": "service worker (chạy offline)",
    "frontend/public/manifest.webmanifest": "khai báo PWA (cài như app)",
    "frontend/src/brand.js": "thông tin thương hiệu",
    "frontend/src/App.jsx": "menu, phân quyền trang, thanh trạng thái offline/hàng đợi, lưu sẵn Mục lục",
    "frontend/src/main.jsx": "điểm khởi động React",
    "frontend/src/api.js": "gọi API, token",
    "frontend/src/auth.jsx": "trạng thái đăng nhập",
    "frontend/src/styles.css": "giao diện, màu thương hiệu",
    "frontend/src/offline.js": "hàng đợi offline + ảnh bị từ chối (không gửi khi chưa có token)",
    "frontend/src/offlineModel.js": "nhận diện trên điện thoại (resize đúng như lúc train, ba mức tin cậy)",
    "frontend/src/components": "thành phần dùng chung",
    "frontend/src/pages": "các trang",
    "frontend/src/pages/admin": "trang quản trị",
    "frontend/dist": "(tự tạo khi npm run build)",
}

# Thư mục không hiện
BO_QUA = {"node_modules", "__pycache__", ".git", ".venv", "venv", ".vscode", ".idea",
          ".pytest_cache", ".mypy_cache"}
BO_QUA_DUOI = {".pyc", ".pyo", ".log"}
BO_QUA_FILE = {"__init__.py", "cay_thu_muc.txt", ".DS_Store", "Thumbs.db"}
FILE_TRUOC = True   # True: file đứng trước thư mục con (giống mẫu báo cáo)

# Thư mục chỉ hiện 1 dòng: liệt kê tên con (bỏ đuôi file) thay vì xổ ra
GOP = {"backend/app/routers", "frontend/src/components", "frontend/src/pages",
       "frontend/src/pages/admin", "backend/storage"}
# Thư mục chỉ hiện 1 dòng, không liệt kê con (thường rất nhiều file)
AN_CON = {"frontend/dist", "frontend/public/ort", "backend/model/web"}
# Nhóm nhiều file nhỏ cùng thư mục thành 1 dòng (không có mô tả riêng)
GOP_FILE_KHONG_MO_TA = True

COT_MO_TA = 29      # cột bắt đầu phần mô tả
RONG_TOI_DA = 110   # độ rộng tối đa 1 dòng


def bo_qua(p: Path) -> bool:
    return p.name in BO_QUA or p.name in BO_QUA_FILE or p.suffix in BO_QUA_DUOI or p.name.startswith("~$")


def ten_gon(p: Path) -> str:
    return p.name if p.is_dir() else p.stem


def dong(indent: str, ten: str, mo_ta: str = "") -> list[str]:
    left = indent + ten
    if not mo_ta:
        return [left]
    pad = COT_MO_TA - len(left)
    if pad < 2:  # tên quá dài -> mô tả xuống dòng
        return [left] + [" " * COT_MO_TA + l for l in textwrap.wrap(mo_ta, RONG_TOI_DA - COT_MO_TA)]
    lines = textwrap.wrap(mo_ta, RONG_TOI_DA - COT_MO_TA)
    return [left + " " * pad + lines[0]] + [" " * COT_MO_TA + l for l in lines[1:]]


def ve(thu_muc: Path, goc: Path, indent: str, out: list[str]):
    con = sorted((c for c in thu_muc.iterdir() if not bo_qua(c)),
                 key=lambda c: (c.is_dir() if FILE_TRUOC else c.is_file(), c.name.lower()))
    file_khong_mo_ta = []
    for c in con:
        rel = c.relative_to(goc).as_posix()
        if c.is_dir():
            if rel in AN_CON:
                out += dong(indent, c.name + "/", MO_TA.get(rel, ""))
            elif rel in GOP:
                ten_con = sorted({ten_gon(x) for x in c.iterdir() if not bo_qua(x)
                                  and (x.relative_to(goc).as_posix() not in GOP or x.is_file())},
                                 key=str.lower)
                mo_ta = MO_TA.get(rel, "")
                liet_ke = ", ".join(ten_con)
                if rel in ("backend/app/routers",):  # mô tả đã nêu đủ tên router
                    out += dong(indent, c.name + "/", mo_ta)
                else:
                    out += dong(indent, c.name + "/", f"{liet_ke}" + (f" — {mo_ta}" if mo_ta else ""))
                # thư mục con cũng được gộp (vd pages/admin) thì in tiếp 1 dòng riêng
                for sub in sorted(x for x in c.iterdir() if x.is_dir() and not bo_qua(x)):
                    srel = sub.relative_to(goc).as_posix()
                    if srel in GOP:
                        ten_sub = ", ".join(sorted({ten_gon(x) for x in sub.iterdir() if not bo_qua(x)}, key=str.lower))
                        out += dong(indent, f"{c.name}/{sub.name}/", ten_sub)
            else:
                out += dong(indent, c.name + "/", MO_TA.get(rel, ""))
                ve(c, goc, indent + "  ", out)
        else:
            if rel in MO_TA or not GOP_FILE_KHONG_MO_TA:
                out += dong(indent, c.name, MO_TA.get(rel, ""))
            else:
                file_khong_mo_ta.append(c.name)
    if file_khong_mo_ta:  # các file không có mô tả gom chung 1 dòng
        for l in textwrap.wrap(", ".join(file_khong_mo_ta), RONG_TOI_DA - len(indent)):
            out.append(indent + l)


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # PowerShell in đúng tiếng Việt, τ, →
    except Exception:
        pass
    goc = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent
    if not goc.is_dir():
        sys.exit(f"Không thấy thư mục {goc}")
    out = [goc.name + "/"]
    ve(goc, goc, "  ", out)
    text = "\n".join(out)
    print(text)
    (goc / "cay_thu_muc.txt").write_text(text + "\n", encoding="utf-8")
    print(f"\n-> Đã ghi {goc / 'cay_thu_muc.txt'}")


if __name__ == "__main__":
    main()