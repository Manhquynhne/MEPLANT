"""Nạp model nhận diện cây thuốc (VietHerb70) và dự đoán.

Model triển khai trong bài/notebook là MỘT pipeline:
    ảnh 224×224 -> BioCLIP 2 (visual) -> chuẩn hóa L2 -> LinearSVC (W, b)
               -> Platt từng lớp: p_k = 1 / (1 + exp(A_k·f_k + B_k)) -> chia tổng = 1
Đầu ra ĐÃ là xác suất -> KHÔNG được softmax lại, và τ (0.51) áp trực tiếp lên xác suất lớn nhất.

Cấu hình bằng model/config.json. Ba cách nạp (checkpoint_type):

  "onnx"       (khuyên dùng) model_fp32.onnx / model_int8.onnx xuất ở mục 11 của notebook.
               Chỉ cần onnxruntime + numpy + Pillow, không cần torch/open_clip.
  "svm_platt"  backbone open_clip + đầu SVM/Platt từ svm_calibrated_seed42.joblib
               (hoặc head_svm_platt.npz do export_head.py tạo).
  "linear_head" | "full_model" | "zero_shot"  giữ như bản cũ (đầu softmax).

Ví dụ config cho ONNX:
{
  "version": "v1-bioclip2-svm-seed42",
  "checkpoint_type": "onnx",
  "checkpoint": "model_fp32.onnx",
  "labels": "labels.json",
  "app_meta": "app_meta.json",      # tùy chọn: lấy mean/std/τ và đối chiếu thứ tự lớp
  "tau": 0.51,
  "tau_high": 0.80,
  "device": "auto",
  "num_threads": 0
}
"""
import hashlib
import json
import logging
import threading
from pathlib import Path

import numpy as np
from PIL import Image as PILImage

log = logging.getLogger("predictor")

# Thông số Normalize của BioCLIP 2 (open_clip, in ở output cell 35 của notebook)
CLIP_MEAN = (0.48145466, 0.4578275, 0.40821073)
CLIP_STD = (0.26862954, 0.26130258, 0.27577711)
DEFAULT_TAU = 0.51


# ---------------- tiền xử lý dùng chung ----------------
def resize_center_crop(img: PILImage.Image, size: int = 224) -> PILImage.Image:
    """Giống torchvision Resize(size, bicubic) + CenterCrop(size) mà open_clip dùng lúc train."""
    w, h = img.size
    if (w, h) != (size, size):
        if w <= h:
            nw, nh = size, int(size * h / w)
        else:
            nw, nh = int(size * w / h), size
        img = img.resize((nw, nh), PILImage.BICUBIC)
        left, top = int(round((nw - size) / 2.0)), int(round((nh - size) / 2.0))
        img = img.crop((left, top, left + size, top + size))
    return img


def to_chw_array(img: PILImage.Image, size=224, mean=CLIP_MEAN, std=CLIP_STD) -> np.ndarray:
    """PIL -> mảng float32 (3, size, size) đã chuẩn hóa, đúng layout NCHW của ONNX."""
    img = resize_center_crop(img.convert("RGB"), size)
    x = np.asarray(img, dtype=np.float32) / 255.0
    x = (x - np.asarray(mean, np.float32)) / np.asarray(std, np.float32)
    return np.ascontiguousarray(x.transpose(2, 0, 1))


def _read_labels(path: Path) -> tuple[list[str], list]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    # chấp nhận ["bac_ha", ...] hoặc [{"id": "...", ...}, ...] hoặc {"0": "...", ...}
    if isinstance(raw, dict):
        raw = [raw[k] for k in sorted(raw, key=lambda x: int(x))]
    return [x["id"] if isinstance(x, dict) else str(x) for x in raw], raw


# tên khóa ở config cũ của app -> tên khóa dùng trong file này
_ALIASES = {"model": "checkpoint", "metadata": "app_meta", "confidence_threshold": "tau"}


def load_config(config_path) -> dict:
    """Đọc config.json, chấp nhận cả kiểu cũ (backend/model/metadata/confidence_threshold)."""
    cfg = json.loads(Path(config_path).read_text(encoding="utf-8"))
    for old, new in _ALIASES.items():
        if old in cfg and new not in cfg:
            cfg[new] = cfg[old]
    if "checkpoint_type" not in cfg and cfg.get("backend") == "onnx":
        cfg["checkpoint_type"] = "onnx"
    return cfg


def _read_meta(root: Path, cfg: dict) -> dict:
    name = cfg.get("app_meta")
    if name and (root / name).exists():
        return json.loads((root / name).read_text(encoding="utf-8"))
    return {}


def _slug(name: str) -> str:
    """'01 bạc hà' / 'Bạc Hà' / 'bac_ha' -> 'bac_ha' (bỏ số thứ tự đầu, bỏ dấu, đ -> d)."""
    import re
    import unicodedata

    s = re.sub(r"^\s*\d+[\s._-]*", "", str(name)).replace("đ", "d").replace("Đ", "D")
    s = "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")


def _check_classes(labels: list[str], meta: dict) -> list[str]:
    """Trả về labels xếp ĐÚNG thứ tự đầu ra của model (thứ tự `classes` trong app_meta.json).

    app_meta.json lưu tên thư mục lúc train ('01 bạc hà'), labels.json lưu species_id ('bac_ha')
    -> ghép theo dạng không dấu. Nếu thứ tự hai bên khác nhau thì sắp lại theo model và ghi log.
    """
    classes = meta.get("classes")
    if not classes or list(classes) == list(labels):
        return labels
    by_slug = {_slug(x): x for x in labels}
    if len(by_slug) != len(labels):
        raise ValueError("labels.json có hai nhãn trùng nhau sau khi bỏ dấu")
    missing = [c for c in classes if _slug(c) not in by_slug]
    extra = sorted(set(by_slug) - {_slug(c) for c in classes})
    if missing or len(classes) != len(labels):
        raise ValueError(f"labels.json không khớp lớp lúc train (app_meta.json): {len(labels)} vs {len(classes)} lớp; "
                         f"không tìm thấy {missing[:10]}; thừa {extra[:10]}")
    ordered = [by_slug[_slug(c)] for c in classes]
    moved = [(i, labels[i], ordered[i]) for i in range(len(labels)) if labels[i] != ordered[i]]
    if moved:
        log.warning("labels.json khác thứ tự model ở %d vị trí -> đã sắp lại theo app_meta.json: %s",
                    len(moved), moved[:10])
    return ordered


def platt_proba(f: np.ndarray, A: np.ndarray, B: np.ndarray) -> np.ndarray:
    """Platt một-chống-tất-cả rồi chuẩn hóa — giống CalibratedClassifierCV(method='sigmoid')."""
    p = 1.0 / (1.0 + np.exp(np.clip(A * f + B, -50, 50)))
    s = p.sum(-1, keepdims=True)
    return np.where(s > 0, p / np.maximum(s, 1e-30), 1.0 / p.shape[-1])


def load_svm_platt(path: Path):
    """Đọc W, b, A, B từ .npz (export_head.py) hoặc .joblib (CalibratedClassifierCV, ensemble=False)."""
    if path.suffix == ".npz":
        d = np.load(path)
        return (d["W"].astype(np.float32), d["b"].astype(np.float32),
                d["A"].astype(np.float32), d["B"].astype(np.float32))
    import joblib  # cần scikit-learn cùng phiên bản lúc train

    cal = joblib.load(path)
    cc = cal.calibrated_classifiers_[0]
    est = getattr(cc, "estimator", None) or getattr(cc, "base_estimator")
    return (est.coef_.astype(np.float32), est.intercept_.astype(np.float32),
            np.array([c.a_ for c in cc.calibrators], dtype=np.float32),
            np.array([c.b_ for c in cc.calibrators], dtype=np.float32))


# ---------------- các predictor ----------------
class BasePredictor:
    version = "unknown"
    labels: list[str] = []
    tau: float = DEFAULT_TAU
    tau_high: float = 0.80
    top_k: int = 3

    def predict(self, img_224) -> list[tuple[str, float]]:
        """Trả về [(species_id, xác suất), ...] sắp giảm dần, tổng xác suất = 1."""
        raise NotImplementedError

    def _rank(self, p: np.ndarray) -> list[tuple[str, float]]:
        order = np.argsort(-p)
        return [(self.labels[i], float(p[i])) for i in order]


DEFAULT_TAU_HIGH = 0.80

LEVELS = {
    "high": "Độ tin cậy cao",
    "uncertain": "Chưa chắc chắn — hãy đối chiếu ảnh mẫu và đặc điểm",
    "unknown": "Không xác định được loài",
}


def decide(results: list[tuple[str, float]], tau: float = DEFAULT_TAU,
           tau_high: float = DEFAULT_TAU_HIGH, k: int = 3) -> dict:
    """Top-k + phân mức theo độ tin cậy của loài đứng đầu:
         p <  tau              -> "unknown"   (không hiện loài)
         tau <= p < tau_high   -> "uncertain" (hiện loài, cảnh báo chưa chắc chắn)
         p >= tau_high         -> "high"      (độ tin cậy cao)
    """
    top = results[:k]
    p1 = top[0][1] if top else 0.0
    level = "high" if p1 >= tau_high else "uncertain" if p1 >= tau else "unknown"
    accepted = level != "unknown"
    return {"top": [{"species_id": s, "confidence": round(p, 4)} for s, p in top],
            "accepted": accepted,
            "species_id": top[0][0] if accepted else None,
            "level": level,
            "level_text": LEVELS[level],
            "tau": tau,
            "tau_high": tau_high}


class DummyPredictor(BasePredictor):
    """Model giả — chỉ để chạy thử giao diện khi chưa có file model."""

    def __init__(self, labels: list[str], tau: float = DEFAULT_TAU):
        self.labels, self.version, self.tau = labels, "dummy", tau

    def predict(self, img_224):
        if not self.labels:
            return []
        seed = int(hashlib.md5(img_224.tobytes()).hexdigest()[:8], 16)
        logits = np.random.default_rng(seed).normal(0, 2, len(self.labels))
        p = np.exp(logits - logits.max())
        return self._rank(p / p.sum())


class OnnxPredictor(BasePredictor):
    """Chạy model ONNX đã gộp (backbone + L2 + SVM + Platt). Đầu ra 'probs' là xác suất 70 lớp."""

    def __init__(self, config_path: Path):
        import onnxruntime as ort

        cfg = load_config(config_path)
        root = Path(config_path).parent
        meta = _read_meta(root, cfg)
        self.version = cfg.get("version", "v1")
        self.labels, _ = _read_labels(root / cfg.get("labels", "labels.json"))
        self.labels = _check_classes(self.labels, meta)
        self.tau = float(cfg.get("tau", meta.get("tau", DEFAULT_TAU)))
        self.tau_high = float(cfg.get("tau_high", 0.80))
        self.size = int(meta.get("input_size", 224))
        self.mean = tuple(meta.get("mean", CLIP_MEAN))
        self.std = tuple(meta.get("std", CLIP_STD))
        self.top_k = int(cfg.get("top_k", 3))
        # Model xuất từ notebook KHÔNG tự chuẩn hóa -> predictor phải chuẩn hóa mean/std (mặc định true).
        # Chỉ đặt false nếu graph ONNX đã có bước Normalize bên trong.
        self.normalize_input = bool(cfg.get("normalize_input", True))
        if "input_is_normalized" in cfg:
            log.warning("Bỏ qua khóa cũ 'input_is_normalized' (nghĩa dễ nhầm); dùng 'normalize_input' = %s",
                        self.normalize_input)
        self.output_is_probs = bool(cfg.get("output_is_probabilities", True))

        so = ort.SessionOptions()
        if int(cfg.get("num_threads", 0)) > 0:
            so.intra_op_num_threads = int(cfg["num_threads"])
        avail = ort.get_available_providers()
        dev = cfg.get("device", "auto")
        want_gpu = dev in ("auto", "cuda") and "CUDAExecutionProvider" in avail
        providers = (["CUDAExecutionProvider"] if want_gpu else []) + ["CPUExecutionProvider"]
        self.sess = ort.InferenceSession(str(root / cfg["checkpoint"]), so, providers=providers)
        self.in_name = cfg.get("input_name") or self.sess.get_inputs()[0].name
        self.out_name = cfg.get("output_name") or self.sess.get_outputs()[0].name
        n_out = self.sess.get_outputs()[0].shape[-1]
        if isinstance(n_out, int) and n_out != len(self.labels):
            raise ValueError(f"Model có {n_out} lớp nhưng labels.json có {len(self.labels)}")
        self.device = self.sess.get_providers()[0]
        log.info("Đã nạp ONNX %s (%d loài, τ=%.2f, mức cao ≥ %.2f) trên %s",
                 self.version, len(self.labels), self.tau, self.tau_high, self.device)

    def predict(self, img_224):
        mean, std = (self.mean, self.std) if self.normalize_input else ((0, 0, 0), (1, 1, 1))
        x = to_chw_array(img_224, self.size, mean, std)[None]
        p = self.sess.run([self.out_name], {self.in_name: x})[0][0].astype(np.float64)
        if not self.output_is_probs:  # model trả logit -> softmax
            p = np.exp(p - p.max())
        p = np.clip(p, 0, None)
        return self._rank(p / p.sum() if p.sum() > 0 else np.full_like(p, 1 / len(p)))


class BioCLIPPredictor(BasePredictor):
    def __init__(self, config_path: Path):
        import open_clip
        import torch

        self.torch = torch
        cfg = load_config(config_path)
        root = Path(config_path).parent
        meta = _read_meta(root, cfg)
        self.version = cfg.get("version", "v1")
        self.normalize = cfg.get("normalize_features", True)
        self.temperature = float(cfg.get("temperature", 1.0))
        self.tau = float(cfg.get("tau", meta.get("tau", DEFAULT_TAU)))
        self.tau_high = float(cfg.get("tau_high", 0.80))
        self.top_k = int(cfg.get("top_k", 3))
        dev = cfg.get("device", "auto")
        self.device = ("cuda" if torch.cuda.is_available() else "cpu") if dev == "auto" else dev

        self.labels, raw_labels = _read_labels(root / cfg.get("labels", "labels.json"))
        self.labels = _check_classes(self.labels, meta)

        backbone = cfg.get("backbone", "hf-hub:imageomics/bioclip-2")
        self.model, _, self.preprocess = open_clip.create_model_and_transforms(backbone)
        self.model.eval().to(self.device)

        ctype = cfg.get("checkpoint_type", "svm_platt")
        ckpt = root / cfg["checkpoint"] if cfg.get("checkpoint") else None
        self.head_outputs_probs = False
        if ctype == "svm_platt":
            self.head = self._svm_platt_head(ckpt)
            self.head_outputs_probs, self.normalize = True, True
        elif ctype == "linear_head":
            self.head = self._load_head(ckpt)
        elif ctype == "full_model":
            self.head = self._load_full_model(ckpt)
        elif ctype == "zero_shot":
            self.head = self._zero_shot_head(open_clip, backbone, raw_labels)
        else:
            raise ValueError(f"checkpoint_type không hỗ trợ: {ctype}")
        self.head.eval().to(self.device)
        self._lock = threading.Lock()
        log.info("Đã nạp BioCLIP %s [%s] (%d loài, τ=%.2f) trên %s",
                 self.version, ctype, len(self.labels), self.tau, self.device)

    # ---- các kiểu checkpoint ----
    def _svm_platt_head(self, ckpt: Path):
        torch = self.torch
        W, b, A, B = load_svm_platt(ckpt)
        if W.shape[0] != len(self.labels):
            raise ValueError(f"Đầu SVM có {W.shape[0]} lớp nhưng labels.json có {len(self.labels)}")

        class PlattHead(torch.nn.Module):
            def __init__(self):
                super().__init__()
                for k, v in dict(W=W, b=b, A=A, B=B).items():
                    self.register_buffer(k, torch.tensor(v))

            def forward(self, z):
                f = z @ self.W.T + self.b
                p = torch.sigmoid(-(self.A * f + self.B))
                return p / p.sum(-1, keepdim=True).clamp_min(1e-30)

        return PlattHead()

    def _find_state_dict(self, obj):
        for key in ("head", "classifier", "head_state_dict", "classifier_state_dict", "state_dict", "model_state_dict"):
            if isinstance(obj, dict) and key in obj and isinstance(obj[key], dict):
                return obj[key]
        return obj

    def _load_head(self, ckpt: Path):
        torch = self.torch
        obj = torch.load(ckpt, map_location="cpu", weights_only=False)
        if isinstance(obj, torch.nn.Module):
            return obj
        return self._load_head_from_sd(self._find_state_dict(obj))

    def _load_full_model(self, ckpt: Path):
        torch = self.torch
        obj = torch.load(ckpt, map_location="cpu", weights_only=False)
        bb = obj.get("backbone") or obj.get("model") or {}
        bb = {k.replace("module.", "").replace("backbone.", ""): v for k, v in bb.items()}
        missing, unexpected = self.model.load_state_dict(bb, strict=False)
        log.info("Nạp backbone: thiếu %d key, thừa %d key", len(missing), len(unexpected))
        return self._load_head_from_sd(obj["head"])

    def _load_head_from_sd(self, sd):
        torch = self.torch
        n = len(self.labels)
        w_key = next(k for k, v in sd.items() if k.endswith("weight") and v.ndim == 2 and v.shape[0] == n)
        head = torch.nn.Linear(sd[w_key].shape[1], n)
        head.weight.data = sd[w_key].float()
        b_key = w_key[:-6] + "bias"
        if b_key in sd:
            head.bias.data = sd[b_key].float()
        return head

    def _zero_shot_head(self, open_clip, backbone, raw_labels):
        torch = self.torch
        tok = open_clip.get_tokenizer(backbone)
        names = [(x.get("scientific_name") or x["id"]) if isinstance(x, dict) else str(x).replace("_", " ")
                 for x in raw_labels]
        with torch.no_grad():
            t = self.model.encode_text(tok([f"a photo of {n}." for n in names]).to(self.device))
            t = t / t.norm(dim=-1, keepdim=True)
        head = torch.nn.Linear(t.shape[1], len(names), bias=False)
        head.weight.data = t * 100.0
        self.normalize = True
        return head

    # ---- dự đoán ----
    def predict(self, img_224):
        torch = self.torch
        x = self.preprocess(img_224).unsqueeze(0).to(self.device)
        with self._lock, torch.no_grad():
            f = self.model.encode_image(x).float()
            if self.normalize:
                f = f / f.norm(dim=-1, keepdim=True).clamp_min(1e-12)
            out = self.head(f)
            p = out if self.head_outputs_probs else (out / self.temperature).softmax(-1)
            p = p[0].cpu().numpy()
        return self._rank(p)


# ---------------- quản lý model đang dùng ----------------
_current: BasePredictor | None = None
_swap_lock = threading.Lock()


def build_predictor(config_path: Path) -> BasePredictor:
    cfg = load_config(config_path)
    if cfg.get("checkpoint_type") == "onnx":
        return OnnxPredictor(Path(config_path))
    return BioCLIPPredictor(Path(config_path))


def load_predictor(config_path: Path | None, enabled: bool, fallback_labels: list[str] | None = None) -> BasePredictor:
    """Nạp model thật. KHÔNG âm thầm chuyển sang model giả.

    Gọi lại hàm này để kích hoạt phiên bản mới; nếu bản mới lỗi thì giữ model đang chạy và ném lỗi.
    """
    global _current
    if not enabled:
        raise RuntimeError("MODEL_ENABLED=false. Hãy bật model trong file .env.")
    if not config_path:
        raise ValueError("Chưa cấu hình MODEL_CONFIG.")
    if not Path(config_path).is_file():
        raise FileNotFoundError(f"Không tìm thấy file cấu hình model: {config_path}")
    new = build_predictor(Path(config_path))  # lỗi -> ném ra, _current giữ nguyên
    with _swap_lock:
        _current = new
    return _current


def get_predictor() -> BasePredictor | None:
    return _current


ONNXPredictor = OnnxPredictor  # tên lớp ở bản cũ