// Gọi API backend. Token lưu trong localStorage.
const TOKEN_KEY = "medplant_token";

export const getToken = () => {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
};
export const setToken = (t) => {
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* bỏ qua */ }
};

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function api(path, { method = "GET", body, form, raw } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) {
    payload = new FormData();
    Object.entries(form).forEach(([k, v]) => {
      if (v === undefined || v === null || v === "") return;
      if (v instanceof Blob) payload.append(k, v, v.name || "image.jpg");
      else payload.append(k, String(v));
    });
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload });
  } catch {
    throw new ApiError(0, "Không kết nối được máy chủ. Kiểm tra mạng.");
  }
  if (raw) {
    if (!res.ok) throw new ApiError(res.status, "Lỗi tải dữ liệu");
    return res;
  }
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) {
    let msg = data?.detail || `Lỗi ${res.status}`;
    if (Array.isArray(msg)) msg = msg.map((d) => `${d.loc?.[d.loc.length - 1] ?? ""}: ${d.msg}`).join("; ");
    if (res.status === 401 && token) setToken(null);
    throw new ApiError(res.status, msg);
  }
  return data;
}

// URL ảnh đại diện loài (công khai)
export const speciesImageUrl = (path) => (path ? `/files/${path}` : null);

// URL ảnh đóng góp (cần token; thẻ <img> không gửi header nên truyền qua query)
export const contributedImageUrl = (id, variant = "crop") =>
  `/api/images/${id}/file?variant=${variant}&token=${encodeURIComponent(getToken() || "")}`;

export const PLANT_PARTS = [
  ["whole", "Toàn cây"],
  ["leaf", "Lá"],
  ["flower", "Hoa"],
  ["fruit", "Quả"],
  ["stem", "Thân"],
  ["root", "Rễ"],
];
export const partLabel = (p) => PLANT_PARTS.find(([k]) => k === p)?.[1] || p;

export const STATUS_LABEL = { PENDING: "Chờ duyệt", APPROVED: "Đã duyệt", REJECTED: "Bị từ chối" };

export const fmtDate = (s) => (s ? new Date(s).toLocaleString("vi-VN") : "—");

export const deviceName = () => {
  const ua = navigator.userAgent;
  const m = ua.match(/\(([^)]+)\)/);
  return (m ? m[1] : ua).slice(0, 190);
};
