"""Xuất model BioCLIP + classifier sang ONNX (nén int8) để nhận diện OFFLINE trên điện thoại.

Chạy trong thư mục backend (cần đã chạy được model, tức đã cài torch + open_clip):
    pip install onnx onnxruntime
    python -m scripts.export_onnx
    python -m scripts.export_onnx --check-dir D:/dataset/test     # kiểm tra độ khớp với PyTorch trên ảnh thật

Kết quả nằm trong backend/model/web/:
    model_int8.onnx   (~90 MB)  -> điện thoại tải về
    meta.json                   -> nhãn, mean/std chuẩn hóa, kích thước ảnh, phiên bản
"""
import argparse
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import numpy as np  # noqa: E402
import torch  # noqa: E402
from PIL import Image  # noqa: E402

from app import config  # noqa: E402
from app.ml.predictor import BioCLIPPredictor  # noqa: E402


class Wrapper(torch.nn.Module):
    """Ảnh đã chuẩn hóa [1,3,S,S] -> xác suất từng loài. Giống hệt BioCLIPPredictor.predict."""

    def __init__(self, p: BioCLIPPredictor):
        super().__init__()
        self.visual = p.model.visual
        self.head = p.head
        self.normalize = p.normalize
        self.t = p.temperature

    def forward(self, x):
        f = self.visual(x)
        if self.normalize:
            f = f / f.norm(dim=-1, keepdim=True)
        return torch.softmax(self.head(f.float()) / self.t, dim=-1)


def preprocess_params(p: BioCLIPPredictor):
    mean, std, size = [0.48145466, 0.4578275, 0.40821073], [0.26862954, 0.26130258, 0.27577711], 224
    for t in getattr(p.preprocess, "transforms", []):
        name = t.__class__.__name__
        if name == "Normalize":
            mean, std = [float(v) for v in t.mean], [float(v) for v in t.std]
        elif name == "CenterCrop":
            s = t.size
            size = int(s[0] if isinstance(s, (list, tuple)) else s)
    return mean, std, size


def export(w, x, path):
    kw = dict(input_names=["image"], output_names=["probs"], opset_version=17, do_constant_folding=True)
    try:
        torch.onnx.export(w, x, str(path), dynamo=False, **kw)  # torch mới: dùng exporter cũ (ổn định hơn với ViT)
    except TypeError:
        torch.onnx.export(w, x, str(path), **kw)  # torch cũ chưa có tham số dynamo


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(config.MODEL_CONFIG))
    ap.add_argument("--out", default=str(config.MODEL_WEB_DIR))
    ap.add_argument("--no-quantize", action="store_true", help="giữ bản float32 (~350 MB, chính xác nhất nhưng nặng)")
    ap.add_argument("--check-dir", help="thư mục ảnh để so sánh ONNX với PyTorch (có thư mục con theo loài càng tốt)")
    ap.add_argument("--check-n", type=int, default=150)
    a = ap.parse_args()

    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    print("Nạp model PyTorch…")
    p = BioCLIPPredictor(Path(a.config))
    p.model.to("cpu"); p.head.to("cpu")
    mean, std, size = preprocess_params(p)
    w = Wrapper(p).eval()

    fp32 = out / "model_fp32.onnx"
    print(f"Xuất ONNX float32 (ảnh {size}×{size})…")
    with torch.no_grad():
        export(w, torch.randn(1, 3, size, size), fp32)

    final = fp32
    if not a.no_quantize:
        from onnxruntime.quantization import QuantType, quantize_dynamic
        final = out / "model_int8.onnx"
        print("Nén int8…")
        quantize_dynamic(str(fp32), str(final), weight_type=QuantType.QInt8)

    # ---- kiểm tra độ khớp ----
    import onnxruntime as ort
    sess = ort.InferenceSession(str(final), providers=["CPUExecutionProvider"])
    files = []
    if a.check_dir:
        files = [f for f in Path(a.check_dir).rglob("*") if f.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")]
        random.seed(0)
        files = random.sample(files, min(a.check_n, len(files)))
    agree = correct_pt = correct_ox = labelled = 0
    max_diff = 0.0
    with torch.no_grad():
        samples = files or [None] * 5
        for f in samples:
            x = p.preprocess(Image.open(f).convert("RGB")).unsqueeze(0) if f else torch.randn(1, 3, size, size)
            pt = w(x)[0].numpy()
            ox = sess.run(None, {"image": x.numpy().astype(np.float32)})[0][0]
            max_diff = max(max_diff, float(np.abs(pt - ox).max()))
            agree += int(pt.argmax() == ox.argmax())
            if f and f.parent.name in p.labels:
                labelled += 1
                correct_pt += int(p.labels[pt.argmax()] == f.parent.name)
                correct_ox += int(p.labels[ox.argmax()] == f.parent.name)
    n = len(samples)
    print(f"\nTop-1 ONNX trùng PyTorch: {agree}/{n} ({agree / n:.1%}) · chênh xác suất lớn nhất {max_diff:.4f}")
    if labelled:
        print(f"Độ chính xác trên {labelled} ảnh: PyTorch {correct_pt / labelled:.1%} · ONNX {correct_ox / labelled:.1%}")
    if not files:
        print("(Mới thử bằng ảnh ngẫu nhiên. Thêm --check-dir <thư mục ảnh test> để kiểm tra trên ảnh thật.)")

    meta = {"version": p.version, "file": final.name, "labels": p.labels,
            "mean": mean, "std": std, "image_size": size}
    (out / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    if final != fp32:
        fp32.unlink(missing_ok=True)
    print(f"\nXong: {final} ({final.stat().st_size / 1e6:.0f} MB) + meta.json")
    print("Khởi động lại backend rồi vào trang Nhận diện trên điện thoại -> 'Tải model nhận diện offline'.")


if __name__ == "__main__":
    main()
