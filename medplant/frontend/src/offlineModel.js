// Nhận diện OFFLINE: tải model ONNX về máy (Cache Storage) và chạy bằng onnxruntime-web.
import { createStore, del, get, set } from "idb-keyval";
import { loadSpecies, loadSpeciesDetail } from "./components/common";

const store = createStore("medplant-model", "meta");
const CACHE = "medplant-offline-model";
let session = null;
let sessionUrl = null;

async function getOrt() {
  const ort = await import("onnxruntime-web");
  ort.env.wasm.wasmPaths = "/ort/"; // file .wasm chép sẵn vào public/ort (scripts/copy-ort.mjs)
  ort.env.wasm.numThreads = 1;      // không cần SharedArrayBuffer -> chạy được trên mọi trình duyệt
  return ort;
}

export async function fetchServerInfo() {
  const r = await fetch("/api/model/offline");
  if (!r.ok) throw new Error("Không lấy được thông tin model");
  return r.json();
}

// idb-keyval trả undefined khi chưa có -> đổi thành null, nếu không OfflineModelCard tưởng "đang tải" và ẩn mãi
export const getLocalInfo = () => get("info", store).then((v) => v ?? null).catch(() => null);

/** Tải model về máy. onProgress(tỉ lệ 0..1, số byte đã tải) */
export async function downloadModel(info, onProgress) {
  if (!("caches" in window)) throw new Error("Trình duyệt không hỗ trợ lưu model (cần HTTPS)");
  const res = await fetch(info.url);
  if (!res.ok || !res.body) throw new Error("Không tải được model");
  const total = Number(res.headers.get("content-length")) || info.size_bytes || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress?.(total ? got / total : 0, got);
  }
  await caches.delete(CACHE); // xóa bản cũ
  const cache = await caches.open(CACHE);
  await cache.put(info.url, new Response(new Blob(chunks), { headers: { "Content-Type": "application/octet-stream" } }));
  await set("info", info, store);
  session = null;

  // Chạy thử 1 lần khi còn mạng: nạp sẵn bộ chạy WebAssembly (để service worker lưu lại) và kiểm tra model
  await getSession(info);
  // Lưu sẵn thông tin chi tiết từng loài để kết quả offline hiện đầy đủ
  try {
    const { data } = await loadSpecies();
    for (const s of data) await loadSpeciesDetail(s.id).catch(() => {});
  } catch { /* không bắt buộc */ }
}

export async function removeModel() {
  await caches.delete(CACHE).catch(() => {});
  await del("info", store);
  session = null;
}

async function getSession(info) {
  if (session && sessionUrl === info.url) return session;
  const cache = await caches.open(CACHE);
  const res = await cache.match(info.url);
  if (!res) throw new Error("Chưa tải model nhận diện offline");
  const ort = await getOrt();
  session = await ort.InferenceSession.create(await res.arrayBuffer(), {
    executionProviders: ["wasm"], graphOptimizationLevel: "all",
  });
  sessionUrl = info.url;
  return session;
}

const loadImage = (url) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error("Không đọc được ảnh"));
  img.src = url;
});

// Ngưỡng hiển thị — giống backend (model/config.json); meta.json của server có thể ghi đè
const DEFAULT_TAU = 0.51;
const DEFAULT_TAU_HIGH = 0.75;
const MESSAGES = {
  unknown: "Không xác định được loài. Hãy chụp lại rõ hơn hoặc loài này chưa có trong hệ thống.",
  uncertain: "Chưa chắc chắn — hãy đối chiếu ảnh mẫu và đặc điểm của các loài gợi ý.",
  high: "Độ tin cậy cao",
};

/**
 * Vùng crop -> cạnh ngắn = S -> cắt giữa S×S (giống Resize + CenterCrop của BioCLIP 2 lúc train).
 * Thu nhỏ từng bước 1/2 để giảm răng cưa (drawImage một bước khi thu nhỏ nhiều lần sẽ mất chi tiết,
 * khác với resize bicubic của PIL lúc train).
 */
function cropResize(img, a, S) {
  const side = Math.min(a.width, a.height);
  let sx = a.x + (a.width - side) / 2, sy = a.y + (a.height - side) / 2;
  let src = img, size = side;
  while (size / 2 >= S) {
    const half = Math.round(size / 2);
    const t = document.createElement("canvas");
    t.width = t.height = half;
    const tc = t.getContext("2d");
    tc.imageSmoothingEnabled = true;
    tc.imageSmoothingQuality = "high";
    tc.drawImage(src, sx, sy, size, size, 0, 0, half, half);
    src = t; sx = 0; sy = 0; size = half;
  }
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, sx, sy, size, size, 0, 0, S, S);
  return ctx.getImageData(0, 0, S, S).data;
}

/**
 * Nhận diện ngay trên máy. area = vùng crop {x,y,width,height} theo pixel ảnh gốc.
 * Trả về object cùng dạng kết quả của server để trang Nhận diện hiển thị như nhau.
 */
export async function recognizeOffline(imageUrl, area) {
  const info = await getLocalInfo();
  if (!info) throw new Error("Chưa tải model nhận diện offline");
  const img = await loadImage(imageUrl);
  const S = info.image_size || 224;
  const a = area || { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight };

  // Tiền xử lý giống lúc train: crop -> cạnh ngắn S -> cắt giữa S×S -> chuẩn hóa mean/std -> [1,3,S,S]
  const d = cropResize(img, a, S);
  const plane = S * S;
  const x = new Float32Array(3 * plane);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    x[p] = (d[i] / 255 - info.mean[0]) / info.std[0];
    x[plane + p] = (d[i + 1] / 255 - info.mean[1]) / info.std[1];
    x[2 * plane + p] = (d[i + 2] / 255 - info.mean[2]) / info.std[2];
  }

  const ort = await getOrt();
  const sess = await getSession(info);
  const out = await sess.run({ [sess.inputNames[0]]: new ort.Tensor("float32", x, [1, 3, S, S]) });
  const probs = out[sess.outputNames[0]].data;

  const { data: list } = await loadSpecies();
  const byId = new Map(list.map((s) => [s.id, s]));
  const ranked = Array.from(probs, (p, i) => [info.labels[i], p])
    .filter(([id]) => byId.has(id))
    .sort((m, n) => n[1] - m[1]);
  const candidates = ranked.slice(0, info.top_k || 3).map(([id, p]) => {
    const s = byId.get(id);
    return { species_id: id, scientific_name: s.scientific_name, common_name: s.common_name,
             confidence: Math.round(p * 10000) / 10000, image: s.images?.[0]?.file_path || null };
  });
  const tau = info.threshold ?? DEFAULT_TAU;
  const tauHigh = info.threshold_high ?? DEFAULT_TAU_HIGH;
  const p1 = candidates[0]?.confidence ?? 0;
  const level = !candidates.length || p1 < tau ? "unknown" : p1 >= tauHigh ? "high" : "uncertain";
  const isUnknown = level === "unknown";
  let best = null;
  if (!isUnknown) best = await loadSpeciesDetail(candidates[0].species_id).catch(() => byId.get(candidates[0].species_id));

  return {
    id: null, offline: true, is_unknown: isUnknown, best, candidates, warnings: [],
    level, threshold: tau, threshold_high: tauHigh, message: MESSAGES[level],
    model_version: `${info.version} (trên máy)`,
  };
}