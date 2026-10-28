// Hàng đợi offline: lưu ảnh + metadata vào IndexedDB khi mất mạng, tự gửi khi có mạng lại.
import { createStore, del, entries, set } from "idb-keyval";
import { api, ApiError, getToken } from "./api";

const store = createStore("medplant", "upload-queue");
const failedStore = createStore("medplant-failed", "items"); // ảnh bị máy chủ từ chối, giữ lại kèm lý do
const listeners = new Set();

export const onQueueChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const notify = async () => { const n = await queueCount(); listeners.forEach((fn) => fn(n)); };

export const newClientId = () =>
  (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

export async function enqueue(form) {
  // form: { file: Blob, species_id, plant_part, crop_x..., latitude..., captured_at, client_id, ... }
  // Lưu ẢNH DẠNG BYTE (không lưu thẳng File/Blob): Safari trên iPhone hay làm hỏng Blob cất trong IndexedDB
  const id = form.client_id || newClientId();
  const { file, ...rest } = form;
  const file_data = await file.arrayBuffer();
  await set(id, {
    ...rest, client_id: id, queued_at: new Date().toISOString(),
    file_data, file_type: file.type || "image/jpeg", file_name: file.name || "image.jpg",
  }, store);
  notify();
  return id;
}

/** Ảnh đã lưu -> Blob để xem trước */
export const itemBlob = (item) =>
  item.file_data ? new Blob([item.file_data], { type: item.file_type }) : item.file || null;

/** Mục đã lưu -> dữ liệu gửi lên máy chủ */
function toForm(item) {
  const { queued_at, error, failed_at, file_data, file_type, file_name, file, ...rest } = item;
  const f = file_data ? new File([file_data], file_name || "image.jpg", { type: file_type || "image/jpeg" }) : file;
  return { ...rest, file: f };
}

export async function queueCount() {
  try { return (await entries(store)).length; } catch { return 0; }
}

export async function queueItems() {
  return (await entries(store)).map(([, v]) => v);
}

export async function removeQueued(id) {
  await del(id, store);
  notify();
}

let syncing = false;
export async function syncQueue() {
  if (syncing || !navigator.onLine || !getToken()) return { sent: 0, failed: [] };
  syncing = true;
  let sent = 0;
  const failed = [];
  try {
    for (const [id, item] of await entries(store)) {
      const form = toForm(item);
      if (!form.file || !form.file.size || !form.species_id) {
        await set(id, { ...item, error: "Dữ liệu ảnh bị hỏng khi lưu trên máy — hãy xóa và chụp lại", failed_at: new Date().toISOString() }, failedStore);
        await del(id, store);
        failed.push({ id, reason: "Dữ liệu ảnh bị hỏng khi lưu trên máy" });
        continue;
      }
      try {
        await api("/api/images", { method: "POST", form });
        await del(id, store);
        sent++;
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) break; // lại mất mạng
        if (e.status === 409 || e.status === 422 || e.status === 400) {
          // ảnh trùng / không đạt -> chuyển sang danh sách "bị loại" (không xóa), báo người dùng
          await set(id, { ...item, error: e.message, failed_at: new Date().toISOString() }, failedStore);
          await del(id, store);
          failed.push({ id, reason: e.message });
        }
      }
    }
  } finally {
    syncing = false;
    notify();
  }
  return { sent, failed };
}

// ---------- Ảnh bị loại ----------
export async function failedItems() {
  try { return (await entries(failedStore)).map(([, v]) => v); } catch { return []; }
}

export async function removeFailed(id) {
  await del(id, failedStore);
  notify();
}

/** Đưa ảnh bị loại về lại hàng đợi (vd: sau khi Admin mở lại loài) */
export async function retryFailed(id) {
  const all = await failedItems();
  const it = all.find((x) => x.client_id === id);
  if (!it) return;
  const { error, failed_at, ...form } = it;
  await set(id, form, store);
  await del(id, failedStore);
  notify();
}