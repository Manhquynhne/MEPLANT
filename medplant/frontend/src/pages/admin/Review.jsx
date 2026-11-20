import { useCallback, useEffect, useMemo, useState } from "react";
import { api, contributedImageUrl, fmtDate, partLabel, STATUS_LABEL } from "../../api";
import { Alert, SpeciesSelect, Spinner, useSpecies } from "../../components/common";

const REASONS = ["Ảnh mờ", "Sai loài", "Ảnh trùng", "Không phải cây", "Không thấy rõ đặc điểm", "Khác"];
const SIZE = 40;

// "Catharanthus roseus (L.) G. Don (Dừa cạn)"
function SpeciesName({ sci, vi }) {
  return (
    <>
      <i>{sci}</i>
      {vi && <> ({vi})</>}
    </>
  );
}

function Detail({ im, sp, onClose }) {
  const [nat, setNat] = useState(null);
  const box = im.crop_box;
  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-body" onClick={(e) => e.stopPropagation()}>
        <button className="x" onClick={onClose}>×</button>
        <div className="crop-preview">
          <img src={contributedImageUrl(im.id, "original")} alt=""
               onLoad={(e) => setNat({ w: e.target.naturalWidth, h: e.target.naturalHeight })} />
          {nat && box && (
            <div className="crop-rect" style={{
              left: `${(box.x / im.width) * 100}%`, top: `${(box.y / im.height) * 100}%`,
              width: `${(box.w / im.width) * 100}%`, height: `${(box.h / im.height) * 100}%`,
            }} />
          )}
        </div>
        <table className="table meta">
          <tbody>
            <tr><th>Mã ảnh</th><td>{im.id}</td></tr>
            <tr><th>Loài</th><td><SpeciesName sci={im.species_name} vi={sp?.common_name} /></td></tr>
            <tr><th>Bộ phận</th><td>{partLabel(im.plant_part)}</td></tr>
            <tr><th>Người gửi</th><td>{im.username}</td></tr>
            <tr><th>Nguồn</th><td>{im.source}</td></tr>
            <tr><th>Kích thước</th><td>{im.width}×{im.height}{box && ` · crop ${box.w}×${box.h}`}</td></tr>
            <tr><th>Chụp lúc</th><td>{fmtDate(im.captured_at)}</td></tr>
            <tr><th>Gửi lúc</th><td>{fmtDate(im.uploaded_at)}</td></tr>
            <tr><th>Vị trí</th><td>{im.latitude != null ? (
              <a target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${im.latitude},${im.longitude}`}>
                {im.latitude.toFixed(6)}, {im.longitude.toFixed(6)}{im.gps_accuracy ? ` (±${Math.round(im.gps_accuracy)} m)` : ""}
              </a>) : "—"}</td></tr>
            <tr><th>Thiết bị</th><td className="small">{im.device || "—"}</td></tr>
            <tr><th>Ghi chú</th><td>{im.note || "—"}</td></tr>
            <tr><th>Trạng thái</th><td>{STATUS_LABEL[im.status]} {im.reject_reason && `— ${im.reject_reason}`}</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function Review() {
  const { species } = useSpecies();
  const byId = useMemo(() => Object.fromEntries(species.map((s) => [s.id, s])), [species]);
  const [filters, setFilters] = useState({ status: "PENDING", species_id: "", source: "" });
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [sel, setSel] = useState(new Set());
  const [detail, setDetail] = useState(null);
  const [action, setAction] = useState(null); // "reject" | "relabel"
  const [reason, setReason] = useState(REASONS[0]);
  const [reasonText, setReasonText] = useState("");
  const [relabel, setRelabel] = useState("");
  const [msg, setMsg] = useState({ type: "", text: "" });

  const load = useCallback(() => {
    const qs = new URLSearchParams({ ...filters, page, size: SIZE });
    api(`/api/admin/images?${qs}`).then((d) => { setData(d); setSel(new Set()); })
      .catch((e) => setMsg({ type: "error", text: e.message }));
  }, [filters, page]);
  useEffect(load, [load]);

  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allOn = data && data.items.length > 0 && data.items.every((i) => sel.has(i.id));

  const review = async (act) => {
    const body = { ids: [...sel], action: act };
    if (act === "reject") body.reason = reason === "Khác" ? reasonText : reason;
    if (act === "relabel") body.species_id = relabel;
    try {
      const r = await api("/api/admin/images/review", { method: "POST", body });
      setMsg({ type: "success", text: `Đã cập nhật ${r.updated} ảnh.` });
      setAction(null);
      load();
    } catch (e) { setMsg({ type: "error", text: e.message }); }
  };

  const setF = (k) => (e) => { setFilters({ ...filters, [k]: e.target.value }); setPage(1); };
  const pages = data ? Math.max(1, Math.ceil(data.total / SIZE)) : 1;

  return (
    <>
      <div className="filters">
        <select value={filters.status} onChange={setF("status")}>
          <option value="">Mọi trạng thái</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={filters.species_id} onChange={setF("species_id")}>
          <option value="">Mọi loài</option>
          {species.map((s) => (
            <option key={s.id} value={s.id}>
              {s.scientific_name}{s.common_name ? ` (${s.common_name})` : ""}
            </option>
          ))}
        </select>
        <select value={filters.source} onChange={setF("source")}>
          <option value="">Mọi nguồn</option>
          <option value="camera">Camera</option>
          <option value="upload">Upload</option>
          <option value="feedback">Phản hồi nhận diện</option>
        </select>
      </div>
      <Alert type={msg.type || "error"} onClose={() => setMsg({ type: "", text: "" })}>{msg.text}</Alert>

      <div className="batch-bar">
        <label><input type="checkbox" checked={!!allOn}
                      onChange={() => setSel(allOn ? new Set() : new Set(data.items.map((i) => i.id)))} /> Chọn tất cả</label>
        <span className="muted">Đã chọn {sel.size}</span>
        <button className="btn small" disabled={!sel.size} onClick={() => review("approve")}>✔ Duyệt</button>
        <button className="btn small outline" disabled={!sel.size} onClick={() => setAction("relabel")}>⇄ Gán lại nhãn</button>
        <button className="btn small danger" disabled={!sel.size} onClick={() => setAction("reject")}>✘ Từ chối</button>
        {filters.status !== "PENDING" && (
          <button className="btn small ghost" disabled={!sel.size} onClick={() => review("pending")}>↺ Về chờ duyệt</button>
        )}
      </div>

      {action === "reject" && (
        <div className="card inline-form">
          <b>Lý do từ chối:</b>
          <select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map((r) => <option key={r}>{r}</option>)}</select>
          {reason === "Khác" && <input placeholder="Nhập lý do" value={reasonText} onChange={(e) => setReasonText(e.target.value)} />}
          <button className="btn small danger" onClick={() => review("reject")}>Xác nhận từ chối {sel.size} ảnh</button>
          <button className="btn small ghost" onClick={() => setAction(null)}>Hủy</button>
        </div>
      )}
      {action === "relabel" && (
        <div className="card inline-form">
          <b>Gán sang loài:</b>
          <SpeciesSelect species={species} value={relabel} onChange={setRelabel} />
          <button className="btn small" disabled={!relabel} onClick={() => review("relabel")}>Gán lại & duyệt {sel.size} ảnh</button>
          <button className="btn small ghost" onClick={() => setAction(null)}>Hủy</button>
        </div>
      )}

      {!data ? <Spinner text="Đang tải…" /> : (
        <>
          <div className="muted small">{data.total} ảnh</div>
          <div className="review-grid">
            {data.items.map((im) => (
              <div key={im.id} className={`review-card ${sel.has(im.id) ? "on" : ""}`}>
                <input type="checkbox" checked={sel.has(im.id)} onChange={() => toggle(im.id)} />
                <img src={contributedImageUrl(im.id)} alt="" loading="lazy" onClick={() => setDetail(im)} />
                <div className="small"><b>{byId[im.species_id]?.common_name || "—"}</b></div>
                <div className="muted small"><i>{im.species_name}</i></div>
                <div className="muted small">{partLabel(im.plant_part)} · {im.username} · {im.source}</div>
                <span className={`badge ${im.status}`}>{STATUS_LABEL[im.status]}</span>
              </div>
            ))}
          </div>
          {pages > 1 && (
            <div className="pager">
              <button className="btn small ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹ Trước</button>
              <span>Trang {page} / {pages}</span>
              <button className="btn small ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>Sau ›</button>
            </div>
          )}
        </>
      )}
      {detail && <Detail im={detail} sp={byId[detail.species_id]} onClose={() => setDetail(null)} />}
    </>
  );
}