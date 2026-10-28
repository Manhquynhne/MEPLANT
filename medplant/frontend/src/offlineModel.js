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

export const getLocalInfo = () => get("info", store).catch(() => null);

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

/**
 * Nhận diện ngay trên máy. area = vùng crop {x,y,width,height} theo pixel ảnh gốc.
 * Trả về object cùng dạng kết quả của server để trang Nhận diện hiển thị như nhau.
 */
export async function recognizeOffline(imageUrl, area) {
  const info = await getLocalInfo();
  if (!info) throw new Error("Chưa tải model nhận diện offline");
  const img = await loadImage(imageUrl);
  const S = info.image_size || 224;
  const a = area || (() => {
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    return { x: (img.naturalWidth - s) / 2, y: (img.naturalHeight - s) / 2, width: s, height: s };
  })();

  // Tiền xử lý giống lúc train: crop -> resize S×S -> chuẩn hóa theo mean/std -> [1,3,S,S]
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, a.x, a.y, a.width, a.height, 0, 0, S, S);
  const d = ctx.getImageData(0, 0, S, S).data;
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
  const isUnknown = !candidates.length || candidates[0].confidence < (info.threshold ?? 0.6);
  let best = null;
  if (!isUnknown) best = await loadSpeciesDetail(candidates[0].species_id).catch(() => byId.get(candidates[0].species_id));

  return {
    id: null, offline: true, is_unknown: isUnknown, best, candidates, warnings: [],
    message: isUnknown ? "Không xác định được loài. Hãy chụp lại rõ hơn hoặc loài này chưa có trong hệ thống." : "Nhận diện thành công",
    model_version: `${info.version} (trên máy)`,
  };
}
