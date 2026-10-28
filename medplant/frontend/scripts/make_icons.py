"""Tạo icon app (màn hình chính điện thoại, tab trình duyệt) từ logo trường.

1. Đặt logo vào frontend/public/brand/logo.png
2. Chạy trong thư mục frontend:   python scripts/make_icons.py
   (dùng Pillow đã cài cho backend; nền icon mặc định màu trắng, đổi bằng --bg "#12408a")
"""
import argparse
from pathlib import Path

from PIL import Image

PUBLIC = Path(__file__).resolve().parent.parent / "public"


def square(logo: Image.Image, size: int, pad: float, bg) -> Image.Image:
    """Đặt logo vào giữa ô vuông, chừa lề `pad` (tỉ lệ) mỗi cạnh."""
    canvas = Image.new("RGBA", (size, size), bg)
    inner = int(size * (1 - 2 * pad))
    lg = logo.copy()
    lg.thumbnail((inner, inner), Image.LANCZOS)
    canvas.alpha_composite(lg, ((size - lg.width) // 2, (size - lg.height) // 2))
    return canvas


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--logo", default=str(PUBLIC / "brand" / "logo.png"))
    ap.add_argument("--bg", default="#ffffff", help="màu nền icon, vd #ffffff hoặc #12408a")
    a = ap.parse_args()

    src = Path(a.logo)
    if not src.exists():
        raise SystemExit(f"Không thấy {src}. Hãy lưu logo trường vào đó trước.")
    logo = Image.open(src).convert("RGBA")
    bbox = logo.getbbox()  # cắt phần trong suốt thừa quanh logo
    if bbox:
        logo = logo.crop(bbox)

    outputs = {
        "favicon.png": (64, 0.04),
        "apple-touch-icon.png": (180, 0.10),
        "icon-192.png": (192, 0.08),
        "icon-512.png": (512, 0.08),
        "icon-maskable-512.png": (512, 0.20),  # Android cắt tròn/bo góc -> chừa lề rộng hơn
    }
    for name, (size, pad) in outputs.items():
        img = square(logo, size, pad, a.bg)
        # icon iPhone không hỗ trợ trong suốt -> luôn có nền
        img.convert("RGB").save(PUBLIC / name, "PNG")
        print(f"  đã tạo public/{name} ({size}×{size})")
    print("Xong. Chạy lại npm run build (nếu dùng bản build) và cài lại app trên điện thoại để thấy icon mới.")


if __name__ == "__main__":
    main()
