import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, contributedImageUrl, fmtDate, partLabel, STATUS_LABEL } from "../api";
import { Alert, PartSelect, SpeciesSelect, Spinner, useObjectUrl, useSpecies } from "../components/common";
import { failedItems, itemBlob, onQueueChange, queueItems, removeFailed, removeQueued, retryFailed, syncQueue } from "../offline";

function EditImage({ img, species, onSaved, onCancel }) {
  const [sid, setSid] = useState(img.species_id);
  const [part, setPart] = useState(img.plant_part);
  const [note, setNote] = useState(img.note);
  const [err, setErr] = useState("");
  const save = async () => {
    try {
      onSaved(await api(`/api/images/${img.id}`, { method: "PATCH", body: { species_id: sid, plant_part: part, note } }));
    } catch (e) { setErr(e.message); }
  };
  return (
    <div className="edit-box">
      <Alert>{err}</Alert>
      <SpeciesSelect species={species} value={sid} onChange={setSid} />
      <PartSelect value={part} onChange={setPart} />
      <textarea value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="actions">
        <button className="btn" onClick={save}>Lưu</button>
        <button className="btn ghost" onClick={onCancel}>Hủy</button>
      </div>
    </div>
  );
}

function Contributions() {
  const { species } = useSpecies();
  const [status, setStatus] = useState("");
  const [items, setItems] = useState(null);
  const [stats, setStats] = useState(null);
  const [editing, setEditing] = useState(null);
  const [err, setErr] = useState("");
  const name = (id) => species.find((s) => s.id === id)?.scientific_name || id;

  const load = useCallback(() => {
    api(`/api/images/mine${status ? `?status=${status}` : ""}`).then(setItems).catch((e) => setErr(e.message));
    api("/api/images/mine/stats").then(setStats).catch(() => {});
  }, [status]);
  useEffect(load, [load]);

  const remove = async (id) => {
    if (!confirm("Xóa ảnh này?")) return;
    try { await api(`/api/images/${id}`, { method: "DELETE" }); load(); } catch (e) { setErr(e.message); }
  };

  return (
    <>
      {stats && (
        <div className="stat-row">
          <div><b>{stats.total}</b><span>Đã gửi</span></div>
          <div><b>{stats.PENDING}</b><span>Chờ duyệt</span></div>
          <div><b>{stats.APPROVED}</b><span>Đã duyệt</span></div>
          <div><b>{stats.REJECTED}</b><span>Bị từ chối</span></div>
        </div>
      )}
      <div className="chips">
        {["", "PENDING", "APPROVED", "REJECTED"].map((s) => (
          <button key={s} className={`chip ${status === s ? "on" : ""}`} onClick={() => setStatus(s)}>
            {s ? STATUS_LABEL[s] : "Tất cả"}
          </button>
        ))}
      </div>
      <Alert onClose={() => setErr("")}>{err}</Alert>
      {!items ? <Spinner text="Đang tải…" /> : items.length === 0 ? <p className="muted">Chưa có ảnh nào.</p> : (
        <ul className="img-list">
          {items.map((im) => (
            <li key={im.id}>
              <img src={contributedImageUrl(im.id)} alt="" loading="lazy" />
              <div className="grow">
                <div><i>{name(im.species_id)}</i> · {partLabel(im.plant_part)}</div>
                <div className="muted small">{im.id} · {fmtDate(im.uploaded_at)} · {im.source}</div>
                <span className={`badge ${im.status}`}>{STATUS_LABEL[im.status]}</span>
                {im.reject_reason && <div className="danger small">Lý do: {im.reject_reason}</div>}
                {editing === im.id && (
                  <EditImage img={im} species={species} onCancel={() => setEditing(null)}
                             onSaved={() => { setEditing(null); load(); }} />
                )}
              </div>
              {im.status === "PENDING" && editing !== im.id && (
                <div className="col-actions">
                  <button className="btn small outline" onClick={() => setEditing(im.id)}>Sửa</button>
                  <button className="btn small danger" onClick={() => remove(im.id)}>Xóa</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function History() {
  const { species } = useSpecies();
  const navigate = useNavigate();
  const [items, setItems] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const sp = (id) => species.find((s) => s.id === id);
  const name = (id) => { const s = sp(id); return s ? (s.common_name || s.scientific_name) : (id || "—"); };

  const load = useCallback(() => {
    api("/api/recognize/history?limit=200").then((r) => { setItems(r || []); setSelected(new Set()); })
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);

  const toggle = (id) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allOn = items?.length > 0 && selected.size === items.length;
  const toggleAll = () => setSelected(allOn ? new Set() : new Set(items.map((r) => r.id)));

  const removeIds = async (ids) => {
    if (!ids.length) return;
    if (!confirm(ids.length === 1 ? "Xóa lượt nhận diện này?" : `Xóa ${ids.length} lượt nhận diện đã chọn?`)) return;
    setBusy(true); setErr("");
    try {
      const r = ids.length === 1
        ? await api(`/api/recognize/${ids[0]}`, { method: "DELETE" })
        : await api("/api/recognize/history/delete", { method: "POST", body: { ids } });
      setMsg(`Đã xóa ${r?.deleted ?? ids.length} lượt.`);
      load();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  if (!items && !err) return <Spinner text="Đang tải…" />;
  return (
    <>
      <Alert onClose={() => setErr("")}>{err}</Alert>
      <Alert type="info" onClose={() => setMsg("")}>{msg}</Alert>
      {items && !items.length ? <p className="muted">Chưa có lượt nhận diện nào.</p> : items && (
        <>
          <div className="actions" style={{ alignItems: "center" }}>
            <span className="muted small">Bấm vào một dòng để xem lại. Tích ô để chọn nhiều.</span>
            <button className="btn small danger" disabled={!selected.size || busy} onClick={() => removeIds([...selected])}>
              🗑 Xóa đã chọn ({selected.size})
            </button>
          </div>
          <table className="table">
            <thead>
              <tr>
                <th><input type="checkbox" checked={allOn} onChange={toggleAll} aria-label="Chọn tất cả" /></th>
                <th>Thời gian</th><th>Kết quả</th><th>Độ tin cậy</th><th>Phản hồi</th><th></th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id} onClick={() => navigate(`/me/history/${r.id}`)}
                    style={{ cursor: "pointer", background: selected.has(r.id) ? "rgba(46,125,50,0.08)" : undefined }}>
                  <td onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label="Chọn" />
                  </td>
                  <td>{fmtDate(r.created_at)}</td>
                  <td>{r.is_unknown
                    ? <span className="muted">Không xác định ({name(r.predicted_species)})</span>
                    : <>{name(r.predicted_species)}{sp(r.predicted_species)?.common_name && <div className="muted small"><i>{sp(r.predicted_species).scientific_name}</i></div>}</>}
                  </td>
                  <td>{(r.confidence * 100).toFixed(1)}%</td>
                  <td>{r.user_feedback === "CORRECT" ? "✔ Đúng" : r.user_feedback === "WRONG" ? `✘ Sai → ${name(r.corrected_species)}` : "—"}</td>
                  <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: "nowrap" }}>
                    <Link to={`/me/history/${r.id}`}>Xem lại</Link>{" · "}
                    <button className="btn small ghost danger" disabled={busy} onClick={() => removeIds([r.id])} title="Xóa lượt này">🗑</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}


function QueueItem({ item, name, onRemove, onRetry }) {
  const blob = useMemo(() => itemBlob(item), [item]);
  const url = useObjectUrl(blob);
  return (
    <li>
      {url && <img src={url} alt="" />}
      <div className="grow">
        <i>{name(item.species_id)}</i> · {partLabel(item.plant_part)}
        <div className="muted small">Lưu lúc {fmtDate(item.queued_at)}</div>
        {item.error && <div className="danger small">Bị loại: {item.error}</div>}
      </div>
      <div className="col-actions">
        {onRetry && <button className="btn small outline" onClick={onRetry}>Gửi lại</button>}
        <button className="btn small danger" onClick={onRemove}>{item.error ? "Xóa" : "Bỏ"}</button>
      </div>
    </li>
  );
}

function Queue() {
  const { species } = useSpecies();
  const [items, setItems] = useState([]);
  const [failed, setFailed] = useState([]);
  const [msg, setMsg] = useState("");
  const load = useCallback(() => {
    queueItems().then(setItems);
    failedItems().then(setFailed);
  }, []);
  useEffect(() => { load(); return onQueueChange(load); }, [load]);
  const name = (id) => species.find((s) => s.id === id)?.scientific_name || id;
  const sync = async () => {
    const r = await syncQueue();
    setMsg(`Đã gửi ${r.sent} ảnh.${r.failed.length ? ` ${r.failed.length} ảnh bị loại: ${r.failed.map((f) => f.reason).join("; ")}` : ""}`);
  };
  return (
    <>
      <p className="muted">Ảnh chụp khi không có mạng được lưu trên máy và tự gửi khi có mạng trở lại.</p>
      <Alert type="info" onClose={() => setMsg("")}>{msg}</Alert>
      {items.length === 0 ? <p className="muted">Không có ảnh nào đang chờ gửi.</p> : (
        <>
          <button className="btn" onClick={sync} disabled={!navigator.onLine}>Gửi ngay ({items.length})</button>
          <ul className="img-list">
            {items.map((it) => <QueueItem key={it.client_id} item={it} name={name} onRemove={() => removeQueued(it.client_id)} />)}
          </ul>
        </>
      )}
      {failed.length > 0 && (
        <>
          <h3>Ảnh bị máy chủ từ chối ({failed.length})</h3>
          <p className="muted small">
            Thường gặp nhất là <b>ảnh trùng</b> — ảnh đã được gửi thành công trước đó (xem ở tab "Ảnh đã đóng góp"), có thể xóa.
          </p>
          <ul className="img-list">
            {failed.map((it) => (
              <QueueItem key={it.client_id} item={it} name={name}
                         onRemove={() => removeFailed(it.client_id)} onRetry={() => retryFailed(it.client_id)} />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export default function Mine() {
  // tab nằm trên URL (/me?tab=history) để bấm "Quay lại" từ trang xem lại vẫn về đúng tab
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") || "contrib";
  const setTab = (t) => setParams({ tab: t }, { replace: true });
  return (
    <div className="page">
      <h1>Của tôi</h1>
      <div className="tabs">
        <button className={tab === "contrib" ? "on" : ""} onClick={() => setTab("contrib")}>Ảnh đã đóng góp</button>
        <button className={tab === "history" ? "on" : ""} onClick={() => setTab("history")}>Lịch sử nhận diện</button>
        <button className={tab === "queue" ? "on" : ""} onClick={() => setTab("queue")}>Hàng đợi offline</button>
      </div>
      {tab === "contrib" && <Contributions />}
      {tab === "history" && <History />}
      {tab === "queue" && <Queue />}
    </div>
  );
}