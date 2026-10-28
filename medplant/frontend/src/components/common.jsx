import { useEffect, useMemo, useRef, useState } from "react";
import { createStore, get as idbGet, set as idbSet } from "idb-keyval";
import { api, PLANT_PARTS, speciesImageUrl } from "../api";

// ---------- Lưu danh sách loài trên máy để dùng khi offline ----------
const cacheStore = createStore("medplant-cache", "kv");

/** Tải danh sách loài; có mạng thì lưu lại, mất mạng thì lấy bản đã lưu. */
export async function loadSpecies() {
  try {
    const d = await api("/api/species");
    idbSet("species", d, cacheStore).catch(() => {});
    return { data: d, offline: false };
  } catch (e) {
    const d = await idbGet("species", cacheStore).catch(() => null);
    if (d) return { data: d, offline: true };
    throw e;
  }
}

/** Chi tiết 1 loài, có lưu lại để xem offline. */
export async function loadSpeciesDetail(id) {
  try {
    const d = await api(`/api/species/${id}`);
    idbSet(`sp:${id}`, d, cacheStore).catch(() => {});
    return d;
  } catch (e) {
    const d = await idbGet(`sp:${id}`, cacheStore).catch(() => null);
    if (d) return d;
    throw e;
  }
}

// ---------- Danh sách loài (dùng chung, tải 1 lần) ----------
let speciesCache = null;
export function useSpecies(refreshKey = 0) {
  const [list, setList] = useState(speciesCache || []);
  const [error, setError] = useState("");
  useEffect(() => {
    if (speciesCache && !refreshKey) return;
    loadSpecies()
      .then(({ data, offline }) => { if (!offline) speciesCache = data; setList(data); })
      .catch(() => setError("Chưa có danh sách loài trên máy. Hãy mở app một lần khi có mạng."));
  }, [refreshKey]);
  return { species: list, error };
}
export const invalidateSpecies = () => { speciesCache = null; };

// ---------- Chọn loài có tìm kiếm ----------
export function SpeciesSelect({ value, onChange, species, placeholder = "Tìm và chọn loài…" }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const selected = species.find((s) => s.id === value);

  useEffect(() => {
    const close = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const norm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").toLowerCase();
  const filtered = useMemo(() => {
    const k = norm(q.trim());
    return species.filter((s) => !k || norm(`${s.scientific_name} ${s.common_name}`).includes(k)).slice(0, 50);
  }, [q, species]);

  return (
    <div className="combo" ref={box}>
      <input
        value={open ? q : selected ? `${selected.scientific_name} — ${selected.common_name}` : ""}
        placeholder={placeholder}
        onFocus={() => { setOpen(true); setQ(""); }}
        onChange={(e) => setQ(e.target.value)}
      />
      {open && (
        <ul className="combo-list">
          {filtered.length === 0 && <li className="muted">Không có loài phù hợp</li>}
          {filtered.map((s) => (
            <li key={s.id} className={s.id === value ? "active" : ""}
                onMouseDown={() => { onChange(s.id); setOpen(false); }}>
              <i>{s.scientific_name}</i> <span className="muted">— {s.common_name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PartSelect({ value, onChange }) {
  return (
    <div className="chips">
      {PLANT_PARTS.map(([k, label]) => (
        <button type="button" key={k} className={`chip ${value === k ? "on" : ""}`} onClick={() => onChange(k)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function Disclaimer() {
  return (
    <div className="note warn">
      <b>Lưu ý:</b> Kết quả nhận diện chỉ mang tính tham khảo. Không sử dụng cây làm thuốc chỉ dựa trên kết quả này.
      Hãy hỏi ý kiến thầy thuốc hoặc chuyên gia. Nhiều cây thuốc có loài độc trông rất giống.
    </div>
  );
}

export function Alert({ type = "error", children, onClose }) {
  if (!children) return null;
  return (
    <div className={`alert ${type}`}>
      <span>{children}</span>
      {onClose && <button className="x" onClick={onClose}>×</button>}
    </div>
  );
}

export function SpeciesThumb({ sp, size = 56 }) {
  const img = sp?.images?.[0]?.file_path || sp?.image;
  return img ? (
    <img className="thumb" style={{ width: size, height: size }} src={speciesImageUrl(img)} alt="" loading="lazy" />
  ) : (
    <div className="thumb ph" style={{ width: size, height: size }}>🌿</div>
  );
}

export function Spinner({ text = "Đang xử lý…" }) {
  return <div className="spinner"><span className="dot" />{text}</div>;
}

// Đọc file -> object URL, tự giải phóng
export function useObjectUrl(blob) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!blob) { setUrl(null); return; }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

// Lấy vị trí GPS hiện tại (null nếu bị từ chối / không có)
export function getPosition(timeout = 10000) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    const ok = (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, gps_accuracy: p.coords.accuracy });
    navigator.geolocation.getCurrentPosition(
      ok,
      (e) => {
        if (e.code === 1) return resolve(null); // người dùng từ chối
        // GPS chưa bắt được -> thử vị trí theo mạng (kém chính xác hơn nhưng nhanh)
        navigator.geolocation.getCurrentPosition(ok, () => resolve(null),
          { enableHighAccuracy: false, timeout: 5000, maximumAge: 120000 });
      },
      { enableHighAccuracy: true, timeout, maximumAge: 30000 }
    );
  });
}
// ---------- Ô mật khẩu có nút con mắt (hiện / ẩn) ----------
const EyeOpen = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" /><circle cx="12" cy="12" r="3" />
  </svg>
);
const EyeOff = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a20.8 20.8 0 0 1 5.06-5.94" />
    <path d="M9.9 4.24A10.5 10.5 0 0 1 12 4c7 0 11 7 11 7a20.6 20.6 0 0 1-2.16 3.19" />
    <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" />
  </svg>
);

export function PasswordInput(props) {
  const [show, setShow] = useState(false);
  return (
    <div className="pw-field">
      <input {...props} type={show ? "text" : "password"} />
      <button type="button" className="pw-eye" onClick={() => setShow((v) => !v)}
              aria-label={show ? "Ẩn mật khẩu" : "Hiện mật khẩu"} title={show ? "Ẩn mật khẩu" : "Hiện mật khẩu"}>
        {show ? <EyeOff /> : <EyeOpen />}
      </button>
    </div>
  );
}