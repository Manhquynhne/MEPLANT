import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { Alert } from "../../components/common";

/**
 * Gán ảnh đại diện hàng loạt từ thư mục dataset.
 * Chấp nhận 2 kiểu:
 *   dataset/bac_ha/xxx.jpg, dataset/train/bac_ha/yyy.jpg ...  (thư mục con = mã loài)
 *   anh/bac_ha.jpg, anh/bac_ha_1.png ...                        (tên file bắt đầu bằng mã loài)
 * Mỗi loài: lấy tối đa 6 ảnh dung lượng lớn nhất, đo độ nét, chọn ảnh nét nhất (đổi được bằng tay).
 */
const IMG = /\.(jpe?g|png|webp)$/i;
const MAX_CANDIDATES = 6;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Không đọc được ảnh")); };
    img.src = url;
  });
}

// Độ nét = phương sai Laplacian trên ảnh thu nhỏ 256px
function sharpness(img) {
  const N = 256;
  const s = Math.min(img.naturalWidth, img.naturalHeight);
  const c = document.createElement("canvas");
  c.width = c.height = N;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, N, N);
  const d = ctx.getImageData(0, 0, N, N).data;
  const g = new Float32Array(N * N);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) g[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  let m = 0, m2 = 0, n = 0;
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
    const p = y * N + x;
    const l = g[p - N] + g[p + N] + g[p - 1] + g[p + 1] - 4 * g[p];
    m += l; m2 += l * l; n++;
  }
  return m2 / n - (m / n) ** 2;
}

// Thu nhỏ còn cạnh dài 1200px trước khi gửi -> upload nhanh
async function shrink(file, img) {
  const k = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
  if (k === 1 && file.type === "image/jpeg") return file;
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * k);
  c.height = Math.round(img.naturalHeight * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
  return new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" });
}

function groupFiles(files, ids) {
  const idSet = new Set(ids);
  const byId = new Map();
  for (const f of files) {
    if (!IMG.test(f.name)) continue;
    const parts = (f.webkitRelativePath || f.name).split("/");
    let id = parts.slice(0, -1).reverse().find((p) => idSet.has(p.toLowerCase()))?.toLowerCase();
    if (!id) {
      const base = f.name.replace(/\.\w+$/, "").toLowerCase();
      id = ids.filter((x) => base === x || base.startsWith(`${x}_`) || base.startsWith(`${x}-`))
        .sort((a, b) => b.length - a.length)[0]; // ưu tiên mã dài nhất (vd: co_sua_la_nho > co)
    }
    if (!id) continue;
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(f);
  }
  return byId;
}

export default function SpeciesImagesBulk({ species, onDone, onClose }) {
  const [skipHasImage, setSkipHasImage] = useState(true);
  const [items, setItems] = useState(null); // [{sp, cands:[{file,url,img,score}], pick}]
  const [missing, setMissing] = useState([]);
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ type: "", text: "" });

  // giải phóng ảnh xem trước khi đóng khung này
  const itemsRef = useRef(null);
  itemsRef.current = items;
  useEffect(() => () => itemsRef.current?.forEach((it) => it.cands.forEach((c) => URL.revokeObjectURL(c.url))), []);

  const analyze = async (fileList) => {
    setMsg({ type: "", text: "" });
    setBusy(true);
    const ids = species.map((s) => s.id);
    const groups = groupFiles([...fileList], ids);
    const targets = species.filter((s) => !(skipHasImage && s.images?.length));
    const out = [], miss = [];
    let k = 0;
    for (const sp of targets) {
      k++;
      setProgress(`Đang chọn ảnh: ${k}/${targets.length} (${sp.id})`);
      const files = (groups.get(sp.id) || []).sort((a, b) => b.size - a.size).slice(0, MAX_CANDIDATES);
      if (!files.length) { miss.push(sp); continue; }
      const cands = [];
      for (const file of files) {
        try {
          const { img, url } = await loadImage(file);
          if (Math.min(img.naturalWidth, img.naturalHeight) < 224) { URL.revokeObjectURL(url); continue; }
          cands.push({ file, img, url, score: sharpness(img) });
        } catch { /* bỏ ảnh lỗi */ }
      }
      if (!cands.length) { miss.push(sp); continue; }
      cands.sort((a, b) => b.score - a.score);
      out.push({ sp, cands, pick: 0, status: "" });
    }
    setItems(out);
    setMissing(miss);
    setProgress("");
    setBusy(false);
    if (!groups.size) setMsg({ type: "error", text: "Không tìm thấy ảnh nào khớp mã loài. Tên thư mục con (hoặc tên file) phải là mã loài, vd: bac_ha." });
  };

  const cycle = (i) => setItems((xs) => xs.map((it, j) => j === i ? { ...it, pick: (it.pick + 1) % it.cands.length } : it));
  const drop = (i) => setItems((xs) => xs.filter((_, j) => j !== i));

  const upload = async () => {
    setBusy(true);
    let ok = 0;
    const next = [...items];
    for (let i = 0; i < next.length; i++) {
      const it = next[i];
      if (it.status === "ok") { ok++; continue; }
      setProgress(`Đang tải lên ${i + 1}/${next.length}: ${it.sp.scientific_name}`);
      const c = it.cands[it.pick];
      try {
        await api(`/api/species/${it.sp.id}/images`, {
          method: "POST", form: { file: await shrink(c.file, c.img), plant_part: "whole" },
        });
        next[i] = { ...it, status: "ok" };
        ok++;
      } catch (e) {
        next[i] = { ...it, status: e.message };
      }
      setItems([...next]);
    }
    setProgress("");
    setBusy(false);
    const failed = next.length - ok;
    setMsg({ type: failed ? "warn" : "success", text: `Đã gán ảnh cho ${ok} loài.${failed ? ` ${failed} loài lỗi, bấm "Tải lên" lần nữa để thử lại.` : ""}` });
    onDone();
  };

  return (
    <div className="card">
      <div className="between">
        <h3 style={{ margin: 0 }}>Gán ảnh đại diện hàng loạt</h3>
        <button className="x" onClick={onClose}>×</button>
      </div>
      <p className="muted small">
        Chọn <b>thư mục dataset</b> (mỗi loài một thư mục con đặt tên theo mã loài, vd <code>bac_ha</code>; có <code>train/val/test</code> cũng được),
        hoặc thư mục chứa ảnh đặt tên <code>bac_ha.jpg</code>, <code>dinh_lang.png</code>…
        App tự chọn ảnh nét nhất trong {MAX_CANDIDATES} ảnh lớn nhất của mỗi loài; bạn có thể đổi ảnh trước khi tải lên.
        Ảnh chỉ được đọc trên máy bạn, chỉ ảnh được chọn mới gửi lên server.
      </p>
      <label className="row-check">
        <input type="checkbox" checked={skipHasImage} onChange={(e) => setSkipHasImage(e.target.checked)} disabled={busy} />
        Bỏ qua loài đã có ảnh đại diện
      </label>
      <div className="inline-form">
        <input type="file" webkitdirectory="" directory="" multiple disabled={busy}
               onChange={(e) => e.target.files.length && analyze(e.target.files)} />
      </div>
      <Alert type={msg.type || "error"} onClose={() => setMsg({ type: "", text: "" })}>{msg.text}</Alert>
      {progress && <div className="spinner"><span className="dot" />{progress}</div>}

      {items && (
        <>
          <p>
            Tìm được ảnh cho <b>{items.length}</b> loài.
            {missing.length > 0 && <span className="danger"> Không có ảnh: {missing.map((s) => s.id).join(", ")}.</span>}
          </p>
          <div className="review-grid">
            {items.map((it, i) => {
              const c = it.cands[it.pick];
              return (
                <div key={it.sp.id} className={`review-card ${it.status === "ok" ? "on" : ""}`}>
                  <img src={c.url} alt="" style={{ cursor: "default" }} />
                  <div className="small"><b>{it.sp.common_name}</b></div>
                  <div className="muted small"><i>{it.sp.scientific_name}</i></div>
                  <div className="muted small">{c.img.naturalWidth}×{c.img.naturalHeight} · ảnh {it.pick + 1}/{it.cands.length}</div>
                  {it.status === "ok" ? <span className="badge APPROVED">Đã gán</span>
                    : it.status ? <div className="danger small">{it.status}</div> : (
                      <div className="actions" style={{ margin: "0.3rem 0 0" }}>
                        {it.cands.length > 1 && <button className="btn small ghost" disabled={busy} onClick={() => cycle(i)}>Đổi ảnh</button>}
                        <button className="btn small danger" disabled={busy} onClick={() => drop(i)}>Bỏ</button>
                      </div>
                    )}
                </div>
              );
            })}
          </div>
          <div className="actions">
            <button className="btn" disabled={busy || !items.length} onClick={upload}>⬆ Tải lên {items.length} ảnh</button>
          </div>
        </>
      )}
    </div>
  );
}
