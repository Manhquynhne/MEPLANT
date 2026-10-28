"""Nạp model BioCLIP + classifier và dự đoán.

Cấu hình bằng file model/config.json (xem model/config.example.json):

{
  "version": "v1",
  "backbone": "hf-hub:imageomics/bioclip",
  "checkpoint_type": "linear_head",      # linear_head | full_model | zero_shot
  "checkpoint": "classifier.pt",         # đường dẫn tương đối với thư mục chứa config.json
  "labels": "labels.json",               # danh sách species_id theo ĐÚNG thứ tự class lúc train
  "normalize_features": true,            # có chuẩn hóa L2 embedding trước classifier không
  "temperature": 1.0,
  "device": "auto"
}

>>> NẾU CÁCH BẠN LƯU MODEL KHÁC: chỉ cần sửa hàm `_load_head` / `_load_full_model` bên dưới.
"""
import hashlib
import json
import logging
import threading
from pathlib import Path

import numpy as np

log = logging.getLogger("predictor")


class BasePredictor:
    version = "unknown"
    labels: list[str] = []

    def predict(self, img_224) -> list[tuple[str, float]]:
        raise NotImplementedError


class DummyPredictor(BasePredictor):
    """Model giả — chỉ để chạy thử giao diện khi chưa cài torch/open_clip."""

    def __init__(self, labels: list[str]):
        self.labels = labels
        self.version = "dummy"

    def predict(self, img_224):
        if not self.labels:
            return []
        seed = int(hashlib.md5(img_224.tobytes()).hexdigest()[:8], 16)
        rng = np.random.default_rng(seed)
        logits = rng.normal(0, 2, len(self.labels))
        p = np.exp(logits - logits.max())
        p /= p.sum()
        order = np.argsort(-p)
        return [(self.labels[i], float(p[i])) for i in order]


class BioCLIPPredictor(BasePredictor):
    def __init__(self, config_path: Path):
        import open_clip
        import torch

        self.torch = torch
        cfg = json.loads(Path(config_path).read_text(encoding="utf-8"))
        root = Path(config_path).parent
        self.version = cfg.get("version", "v1")
        self.normalize = cfg.get("normalize_features", True)
        self.temperature = float(cfg.get("temperature", 1.0))
        dev = cfg.get("device", "auto")
        self.device = ("cuda" if torch.cuda.is_available() else "cpu") if dev == "auto" else dev

        raw_labels = json.loads((root / cfg.get("labels", "labels.json")).read_text(encoding="utf-8"))
        # chấp nhận ["ocimum_tenuiflorum", ...] hoặc [{"id": "...", ...}, ...] hoặc {"0": "...", ...}
        if isinstance(raw_labels, dict):
            raw_labels = [raw_labels[k] for k in sorted(raw_labels, key=lambda x: int(x))]
        self.labels = [x["id"] if isinstance(x, dict) else str(x) for x in raw_labels]

        self.model, _, self.preprocess = open_clip.create_model_and_transforms(cfg.get("backbone", "hf-hub:imageomics/bioclip"))
        self.model.eval().to(self.device)

        ctype = cfg.get("checkpoint_type", "linear_head")
        ckpt = root / cfg["checkpoint"] if cfg.get("checkpoint") else None
        if ctype == "linear_head":
            self.head = self._load_head(ckpt)
        elif ctype == "full_model":
            self.head = self._load_full_model(ckpt)
        elif ctype == "zero_shot":
            self.head = self._zero_shot_head(open_clip, cfg.get("backbone"), raw_labels)
        else:
            raise ValueError(f"checkpoint_type không hỗ trợ: {ctype}")
        self.head.eval().to(self.device)
        self._lock = threading.Lock()
        log.info("Đã nạp BioCLIP %s (%d loài) trên %s", self.version, len(self.labels), self.device)

    # ---- các kiểu checkpoint ----
    def _find_state_dict(self, obj):
        for key in ("head", "classifier", "head_state_dict", "classifier_state_dict", "state_dict", "model_state_dict"):
            if isinstance(obj, dict) and key in obj and isinstance(obj[key], dict):
                return obj[key]
        return obj

    def _load_head(self, ckpt: Path):
        """Classifier tuyến tính trên embedding BioCLIP (backbone đóng băng)."""
        torch = self.torch
        obj = torch.load(ckpt, map_location="cpu")
        if isinstance(obj, torch.nn.Module):
            return obj
        sd = self._find_state_dict(obj)
        n = len(self.labels)
        w_key = next(k for k, v in sd.items() if k.endswith("weight") and v.ndim == 2 and v.shape[0] == n)
        b_key = w_key[:-6] + "bias"
        head = torch.nn.Linear(sd[w_key].shape[1], n)
        head.load_state_dict({"weight": sd[w_key], "bias": sd[b_key]} if b_key in sd else {"weight": sd[w_key]}, strict=False)
        return head

    def _load_full_model(self, ckpt: Path):
        """Fine-tune cả backbone. Giả định checkpoint có {'backbone': state_dict, 'head': state_dict}.
        Sửa lại cho khớp cách bạn lưu."""
        torch = self.torch
        obj = torch.load(ckpt, map_location="cpu")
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
        head.weight.data = sd[w_key]
        b_key = w_key[:-6] + "bias"
        if b_key in sd:
            head.bias.data = sd[b_key]
        return head

    def _zero_shot_head(self, open_clip, backbone, raw_labels):
        """Không cần train: so khớp ảnh với văn bản 'a photo of <tên khoa học>'."""
        torch = self.torch
        tok = open_clip.get_tokenizer(backbone)
        names = [(x.get("scientific_name") or x["id"]) if isinstance(x, dict) else str(x).replace("_", " ") for x in raw_labels]
        with torch.no_grad():
            t = self.model.encode_text(tok([f"a photo of {n}." for n in names]).to(self.device))
            t = t / t.norm(dim=-1, keepdim=True)
        head = torch.nn.Linear(t.shape[1], len(names), bias=False)
        head.weight.data = t * 100.0  # logit scale của CLIP
        self.normalize = True
        return head

    # ---- dự đoán ----
    def predict(self, img_224):
        torch = self.torch
        x = self.preprocess(img_224).unsqueeze(0).to(self.device)
        with self._lock, torch.no_grad():
            f = self.model.encode_image(x)
            if self.normalize:
                f = f / f.norm(dim=-1, keepdim=True)
            logits = self.head(f.float()) / self.temperature
            p = logits.softmax(-1)[0].cpu().numpy()
        order = np.argsort(-p)
        return [(self.labels[i], float(p[i])) for i in order]


# ---------------- quản lý model đang dùng ----------------
_current: BasePredictor | None = None


def load_predictor(config_path: Path | None, enabled: bool, fallback_labels: list[str]) -> BasePredictor:
    global _current
    if enabled and config_path and Path(config_path).exists():
        try:
            _current = BioCLIPPredictor(Path(config_path))
            return _current
        except Exception:
            log.exception("Không nạp được BioCLIP, chuyển sang model giả")
    else:
        log.warning("MODEL_ENABLED=false hoặc chưa có %s -> dùng model giả", config_path)
    _current = DummyPredictor(fallback_labels)
    return _current


def get_predictor() -> BasePredictor | None:
    return _current
