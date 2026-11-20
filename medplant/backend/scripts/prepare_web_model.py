"""Chuẩn bị model nhận diện OFFLINE (chạy trong trình duyệt) — THAY cho scripts/export_onnx.py.

export_onnx.py được viết cho model cũ (Linear + softmax): nó gắn softmax chồng lên đầu ra Platt
(làm sai xác suất và ngưỡng) và nén int8 cả Conv (ConvInteger không chạy trên onnxruntime-web).
Model triển khai đúng là model_int8.onnx xuất ở mục 11 của notebook (BioCLIP 2 + L2 + SVM + Platt,
chỉ nén MatMul/Gemm). Script này chỉ chép file đó sang thư mục web và ghi meta.json khớp với backend.

Chạy trong thư mục backend (KHÔNG cần torch/open_clip):
    python -m scripts.prepare_web_model
    python -m scripts.prepare_web_model --model model_fp32.onnx      # nếu muốn bản FP32 (nặng ~1,2 GB)

Kết quả trong backend/model/web/:  model_int8.onnx  +  meta.json
"""
import argparse
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import numpy as np  # noqa: E402

from app import config  # noqa: E402
from app.ml.predictor import (CLIP_MEAN, CLIP_STD, DEFAULT_TAU, _check_classes, _read_labels,  # noqa: E402
                              _read_meta, load_config)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(config.MODEL_CONFIG))
    ap.add_argument("--out", default=str(config.MODEL_WEB_DIR))
    ap.add_argument("--model", help="tên file ONNX trong thư mục model (mặc định: lấy từ config.json)")
    a = ap.parse_args()

    cfg_path = Path(a.config)
    root = cfg_path.parent
    cfg = load_config(cfg_path)
    meta_train = _read_meta(root, cfg)
    labels, _ = _read_labels(root / cfg.get("labels", "labels.json"))
    labels = _check_classes(labels, meta_train)          # đúng thứ tự đầu ra của model

    src = root / (a.model or cfg["checkpoint"])
    if not src.is_file():
        sys.exit(f"Không tìm thấy {src}")
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    dst = out / src.name

    # ---- kiểm tra model trước khi đưa lên web ----
    try:
        import onnx
        g = onnx.load(str(src), load_external_data=False).graph
        if any(n.op_type == "ConvInteger" for n in g.node):
            sys.exit("Model có ConvInteger -> không chạy được trên trình duyệt. Hãy dùng model_int8.onnx của notebook.")
        # Softmax bên trong attention của ViT là bình thường; chỉ cảnh báo nếu ĐẦU RA cuối cùng là Softmax
        out_names = {o.name for o in g.output}
        if any(n.op_type == "Softmax" and set(n.output) & out_names for n in g.node):
            print("⚠ Đầu ra cuối của model là Softmax — model notebook (SVM + Platt) kết thúc bằng phép chia tổng, "
                  "không phải Softmax. Có thể đây là model xuất bằng export_onnx.py cũ.")
    except ImportError:
        print("(Bỏ qua kiểm tra toán tử vì chưa cài gói onnx)")
    import onnxruntime as ort
    sess = ort.InferenceSession(str(src), providers=["CPUExecutionProvider"])
    size = int(meta_train.get("input_size", 224))
    p = sess.run(None, {sess.get_inputs()[0].name: np.zeros((1, 3, size, size), np.float32)})[0][0]
    if len(p) != len(labels):
        sys.exit(f"Model trả {len(p)} lớp nhưng labels có {len(labels)}")
    print(f"Model chạy được: {len(p)} lớp, tổng xác suất = {p.sum():.4f} (phải ≈ 1)")

    if src.resolve() != dst.resolve():
        print(f"Chép {src.name} ({src.stat().st_size / 1e6:.0f} MB) -> {out}")
        shutil.copy2(src, dst)

    meta = {
        "version": cfg.get("version", "v1"),
        "file": dst.name,
        "labels": labels,
        "mean": list(meta_train.get("mean", CLIP_MEAN)),
        "std": list(meta_train.get("std", CLIP_STD)),
        "image_size": size,
        "threshold": float(cfg.get("tau", meta_train.get("tau", DEFAULT_TAU))),
        "threshold_high": float(cfg.get("tau_high", meta_train.get("tau_high", 0.75))),
        "top_k": int(cfg.get("top_k", 3)),
    }
    (out / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Xong: {dst} + meta.json (τ={meta['threshold']}, τ_high={meta['threshold_high']})")
    print("Khởi động lại backend; trên điện thoại vào Nhận diện -> 'Cập nhật model mới' hoặc 'Tải model'.")


if __name__ == "__main__":
    main()