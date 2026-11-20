import { useCallback, useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api, fmtDate, getToken } from "../../api";
import { Alert, Spinner } from "../../components/common";
import { useAuth } from "../../auth";

// ================= Người dùng =================
export function Users() {
  const { user: me } = useAuth();
  const [list, setList] = useState(null);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    api(`/api/admin/users?q=${encodeURIComponent(q)}`).then(setList).catch((e) => setErr(e.message));
  }, [q]);
  useEffect(load, [load]);
  const patch = async (u, body) => {
    try { await api(`/api/admin/users/${u.id}`, { method: "PATCH", body }); load(); } catch (e) { setErr(e.message); }
  };
  return (
    <>
      <Alert onClose={() => setErr("")}>{err}</Alert>
      <div className="filters"><input placeholder="Tìm theo tên hoặc email…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {!list ? <Spinner /> : (
        <table className="table">
          <thead><tr><th>Tài khoản</th><th>Vai trò</th><th>Ảnh gửi</th><th>Tỷ lệ duyệt</th><th>Tạo lúc</th><th></th></tr></thead>
          <tbody>
            {list.map((u) => (
              <tr key={u.id}>
                <td><b>{u.username}</b><div className="muted small">{u.email}</div>
                  {u.status === "LOCKED" && <span className="badge REJECTED">Đã khóa</span>}</td>
                <td>{u.role}</td>
                <td>{u.images_total}</td>
                <td>{u.images_total ? `${Math.round((u.images_approved / u.images_total) * 100)}%` : "—"}</td>
                <td className="small">{fmtDate(u.created_at)}</td>
                <td className="nowrap">
                  {u.id !== me.id && (
                    <>
                      <button className="btn small ghost" onClick={() => patch(u, { status: u.status === "ACTIVE" ? "LOCKED" : "ACTIVE" })}>
                        {u.status === "ACTIVE" ? "Khóa" : "Mở khóa"}
                      </button>{" "}
                      <button className="btn small ghost"
                              onClick={() => confirm(`Đổi vai trò của ${u.username}?`) && patch(u, { role: u.role === "ADMIN" ? "USER" : "ADMIN" })}>
                        {u.role === "ADMIN" ? "Hạ xuống User" : "Cấp Admin"}
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// ================= Thống kê =================
function PointsMap({ points }) {
  const el = useRef(null);
  useEffect(() => {
    if (!el.current || !points.length) return;
    const map = L.map(el.current);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: "© OpenStreetMap",
    }).addTo(map);
    const layer = L.featureGroup(points.map((p) =>
      L.circleMarker([p.latitude, p.longitude], {
        radius: 6, weight: 1, color: "#1b5e20", fillOpacity: 0.8,
        fillColor: p.status === "APPROVED" ? "#43a047" : "#ffb300",
      }).bindPopup(`<b>${p.species_id}</b><br>${p.id}<br>${p.status}`)
    )).addTo(map);
    map.fitBounds(layer.getBounds().pad(0.2), { maxZoom: 14 });
    return () => map.remove();
  }, [points]);
  if (!points.length) return <p className="muted">Chưa có ảnh nào có vị trí GPS.</p>;
  return <div ref={el} className="map" />;
}

export function Stats() {
  const [s, setS] = useState(null);
  const [err, setErr] = useState("");
  const [sort, setSort] = useState("approved");
  useEffect(() => { api("/api/admin/stats").then(setS).catch((e) => setErr(e.message)); }, []);
  if (err) return <Alert>{err}</Alert>;
  if (!s) return <Spinner />;
  const t = s.totals;
  const rows = [...s.by_species].filter((r) => r.is_active).sort((a, b) => sort === "name"
    ? a.scientific_name.localeCompare(b.scientific_name) : a[sort] - b[sort]);
  const max = Math.max(1, ...rows.map((r) => r.approved + r.pending));
  const avg = rows.length ? rows.reduce((a, r) => a + r.approved, 0) / rows.length : 0;
  const name = (id) => s.by_species.find((r) => r.species_id === id)?.scientific_name || id;
  return (
    <>
      <div className="stat-row">
        <div><b>{t.species_active}</b><span>Loài</span></div>
        <div><b>{t.images_approved}</b><span>Ảnh đã duyệt</span></div>
        <div><b>{t.images_pending}</b><span>Chờ duyệt</span></div>
        <div><b>{t.images_rejected}</b><span>Bị từ chối</span></div>
        <div><b>{t.users}</b><span>Người dùng</span></div>
        <div><b>{t.recognitions}</b><span>Lượt nhận diện</span></div>
        <div><b>{(t.unknown_rate * 100).toFixed(1)}%</b><span>Không xác định</span></div>
        <div><b>{t.feedback_accuracy == null ? "—" : `${(t.feedback_accuracy * 100).toFixed(1)}%`}</b>
          <span>Đúng theo phản hồi ({t.feedback_count})</span></div>
      </div>

      <h3>Số ảnh mỗi loài</h3>
      <p className="muted small">
        Trung bình {avg.toFixed(0)} ảnh đã duyệt / loài. Loài có ít hơn một nửa mức trung bình được tô đỏ (đang thiếu dữ liệu).
      </p>
      <div className="filters">
        <select value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="approved">Sắp xếp: ít ảnh nhất trước</option>
          <option value="pending">Sắp xếp: ít chờ duyệt nhất trước</option>
          <option value="name">Sắp xếp: theo tên</option>
        </select>
      </div>
      <div className="bars">
        {rows.map((r) => (
          <div key={r.species_id} className={`bar-row ${r.approved < avg / 2 ? "low" : ""}`}>
            <span className="bar-name" title={r.common_name}><i>{r.scientific_name}</i></span>
            <span className="bar-track">
              <span className="ok" style={{ width: `${(r.approved / max) * 100}%` }} />
              <span className="pend" style={{ width: `${(r.pending / max) * 100}%` }} />
            </span>
            <span className="bar-num">{r.approved}<span className="muted"> +{r.pending}</span></span>
          </div>
        ))}
      </div>

      <h3>Các cặp loài model hay nhầm (từ phản hồi)</h3>
      {s.confusions.length === 0 ? <p className="muted">Chưa có dữ liệu.</p> : (
        <table className="table">
          <thead><tr><th>Model đoán</th><th>Thực tế</th><th>Số lần</th></tr></thead>
          <tbody>{s.confusions.map((c, i) => (
            <tr key={i}><td><i>{name(c.predicted)}</i></td><td><i>{name(c.actual)}</i></td><td>{c.count}</td></tr>
          ))}</tbody>
        </table>
      )}

      <h3>Bản đồ điểm thu mẫu</h3>
      <p className="muted small">🟢 đã duyệt · 🟡 chờ duyệt</p>
      <PointsMap points={s.points} />
    </>
  );
}

// ================= Đề xuất loài =================
export function Proposals() {
  const [list, setList] = useState(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => { api("/api/admin/proposals").then(setList).catch((e) => setErr(e.message)); }, []);
  useEffect(load, [load]);
  const set = async (p, status) => {
    try { await api(`/api/admin/proposals/${p.id}`, { method: "PATCH", body: { status } }); load(); }
    catch (e) { setErr(e.message); }
  };
  if (!list) return <Spinner />;
  return (
    <>
      <Alert onClose={() => setErr("")}>{err}</Alert>
      <p className="muted small">Chấp nhận đề xuất chỉ đánh dấu trạng thái — hãy thêm loài ở tab “Loài” và cập nhật model.</p>
      {list.length === 0 ? <p className="muted">Không có đề xuất mới.</p> : (
        <table className="table">
          <thead><tr><th>Tên khoa học</th><th>Tên thường gọi</th><th>Ghi chú</th><th>Ngày</th><th></th></tr></thead>
          <tbody>{list.map((p) => (
            <tr key={p.id}>
              <td><i>{p.scientific_name}</i></td><td>{p.common_name}</td><td className="small">{p.note}</td>
              <td className="small">{fmtDate(p.created_at)}</td>
              <td className="nowrap">
                <button className="btn small" onClick={() => set(p, "ACCEPTED")}>Chấp nhận</button>{" "}
                <button className="btn small ghost" onClick={() => set(p, "REJECTED")}>Bỏ qua</button>
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </>
  );
}

// ================= Đánh giá model trên ảnh thật =================
const LEVEL_NAME = { unknown: "Không xác định (từ chối)", uncertain: "Chưa chắc chắn", high: "Độ tin cậy cao" };
const v = (x) => (x == null ? "—" : `${x}%`);

function Evaluate() {
  const [st, setSt] = useState(null);
  const [source, setSource] = useState("");
  const [err, setErr] = useState("");

  const poll = useCallback(() => api("/api/admin/evaluate").then(setSt).catch((e) => setErr(e.message)), []);
  useEffect(() => { poll(); }, [poll]);
  useEffect(() => {
    if (!st?.running) return;
    const t = setInterval(poll, 2000);
    return () => clearInterval(t);
  }, [st?.running, poll]);

  const start = async () => {
    setErr("");
    try {
      const r = await api("/api/admin/evaluate", { method: "POST", body: { source } });
      if (r.not_in_model) setErr(`${r.not_in_model} ảnh thuộc loài chưa có trong model nên không được chấm.`);
      poll();
    } catch (e) { setErr(e.message); }
  };
  const downloadCsv = () => {
    const blob = new Blob(["\ufeff" + st.result.csv], { type: "text/csv;charset=utf-8" }); // BOM để Excel đọc đúng tiếng Việt
    const a = Object.assign(document.createElement("a"),
      { href: URL.createObjectURL(blob), download: `danh_gia_anh_that_${st.result.model_version}.csv` });
    a.click(); URL.revokeObjectURL(a.href);
  };

  const r = st?.result;
  const pct = st?.total ? Math.round((st.done / st.total) * 100) : 0;
  return (
    <>
      <h3>📊 Đánh giá model trên ảnh thật</h3>
      <p className="muted small">
        Chạy model đang dùng lên mọi ảnh <b>đã duyệt</b> (lấy loài Admin đã duyệt làm đáp án). Model chỉ được train trên ảnh web,
        nên đây là ảnh model chưa từng thấy. Mất khoảng 0,5 giây/ảnh trên CPU.
      </p>
      <Alert type="info" onClose={() => setErr("")}>{err}</Alert>
      <div className="card inline-form wrap">
        <label>Nguồn ảnh
          <select value={source} onChange={(e) => setSource(e.target.value)} disabled={st?.running}>
            <option value="">Tất cả</option>
            <option value="camera">Chụp trong app</option>
            <option value="upload">Tải lên</option>
            <option value="recognize">Đóng góp sau khi nhận diện</option>
            <option value="feedback">Từ phản hồi "Sai" khi nhận diện</option>
          </select>
        </label>
        <button className="btn" onClick={start} disabled={st?.running}>
          {st?.running ? "Đang đánh giá…" : "▶ Bắt đầu đánh giá"}
        </button>
      </div>

      {st?.running && (
        <>
          <div className="small">Đã chấm {st.done} / {st.total} ảnh</div>
          <div className="bar"><span style={{ width: `${pct}%` }} /></div>
          <p className="muted small">Có thể chuyển tab khác, quá trình vẫn chạy trên máy chủ.</p>
        </>
      )}
      {st?.error && <Alert>{`Lỗi khi đánh giá: ${st.error}`}</Alert>}

      {r && !st.running && (
        <>
          <p className="muted small">
            Model <b>{r.model_version}</b> · τ = {r.tau}, τ_high = {r.tau_high} · {r.n} ảnh
            {r.skipped ? ` (bỏ qua ${r.skipped} ảnh không đọc được)` : ""} · xong lúc {fmtDate(st.finished_at)}
          </p>
          <div className="stat-row">
            <div><b>{v(r.top1)}</b><span>Top-1</span></div>
            <div><b>{v(r.top3)}</b><span>Top-3</span></div>
            <div><b>{v(r.answered_pct)}</b><span>Ảnh được trả lời (≥ τ)</span></div>
            <div><b>{v(r.answered_acc)}</b><span>Đúng trong số được trả lời</span></div>
          </div>

          <h4>Ba mức tin cậy</h4>
          <table className="table">
            <thead><tr><th>Mức</th><th>Số ảnh</th><th>% ảnh</th><th>Độ chính xác</th><th>Số ảnh sai</th></tr></thead>
            <tbody>{r.levels.map((l) => (
              <tr key={l.level}><td>{LEVEL_NAME[l.level]}</td><td>{l.count}</td><td>{v(l.pct)}</td>
                <td>{v(l.acc)}</td><td className={l.level === "high" && l.wrong ? "danger" : ""}>{l.wrong}</td></tr>
            ))}</tbody>
          </table>
          <p className="muted small">
            "Số ảnh sai" ở mức <b>Độ tin cậy cao</b> là số lần app nói chắc chắn mà vẫn sai — nếu lớn, nên nâng τ_high.
          </p>

          <h4>Độ chính xác theo loài (thấp nhất trước)</h4>
          <table className="table">
            <thead><tr><th>Loài</th><th>Số ảnh</th><th>Đúng</th><th>Top-1</th></tr></thead>
            <tbody>{r.by_species.map((s) => (
              <tr key={s.species_id}><td>{s.name}</td><td>{s.n}</td><td>{s.correct}</td>
                <td className={s.acc < 80 ? "danger" : ""}>{v(s.acc)}</td></tr>
            ))}</tbody>
          </table>

          <h4>Các cặp hay nhầm</h4>
          {r.confusions.length === 0 ? <p className="muted">Không có ảnh nào bị nhầm.</p> : (
            <table className="table">
              <thead><tr><th>Loài thật</th><th>Model đoán</th><th>Số lần</th></tr></thead>
              <tbody>{r.confusions.map((c, i) => (
                <tr key={i}><td>{c.actual_name}</td><td>{c.predicted_name}</td><td>{c.count}</td></tr>
              ))}</tbody>
            </table>
          )}
          <button className="btn outline" onClick={downloadCsv}>⬇ Tải kết quả từng ảnh (CSV)</button>
        </>
      )}
    </>
  );
}

// ================= Model & dataset =================
export function Models() {
  const [list, setList] = useState([]);
  const [health, setHealth] = useState(null);
  const [f, setF] = useState({ version: "", config_path: "", dataset_version: "", num_species: "", accuracy: "", notes: "" });
  const [exp, setExp] = useState({ val_ratio: 0.15, test_ratio: 0.15, seed: 42, mode: "crop224", min_images: 0 });
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState({ type: "", text: "" });

  const load = useCallback(() => {
    api("/api/admin/models").then(setList).catch(() => {});
    api("/api/health").then(setHealth).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const add = async (e) => {
    e.preventDefault();
    try {
      await api("/api/admin/models", { method: "POST", body: {
        ...f, num_species: Number(f.num_species) || 0, accuracy: f.accuracy === "" ? null : Number(f.accuracy),
      } });
      setMsg({ type: "success", text: "Đã thêm phiên bản model." });
      load();
    } catch (e2) { setMsg({ type: "error", text: e2.message }); }
  };
  const activate = async (v) => {
    setBusy(`act-${v}`);
    try {
      const r = await api(`/api/admin/models/${v}/activate`, { method: "POST" });
      setMsg({ type: "success", text: `Đang dùng model ${r.loaded}.` });
      load();
    } catch (e) { setMsg({ type: "error", text: e.message }); } finally { setBusy(""); }
  };
  const doExport = async () => {
    setBusy("export");
    try {
      const res = await fetch("/api/admin/export", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify(exp),
      });
      if (!res.ok) throw new Error((await res.json()).detail || "Lỗi xuất dữ liệu");
      const blob = await res.blob();
      const name = res.headers.get("content-disposition")?.match(/filename="?([^"]+)"?/)?.[1] || "dataset.zip";
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) { setMsg({ type: "error", text: e.message }); } finally { setBusy(""); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setE = (k, num = true) => (e) => setExp({ ...exp, [k]: num ? Number(e.target.value) : e.target.value });

  return (
    <>
      <Alert type={msg.type || "error"} onClose={() => setMsg({ type: "", text: "" })}>{msg.text}</Alert>
      {health && <p>Model đang chạy: <b>{health.model}</b> · ngưỡng confidence {health.threshold}</p>}

      <h3>Xuất dataset (ảnh đã duyệt)</h3>
      <div className="card inline-form wrap">
        <label>Val <input type="number" step="0.05" min="0" max="0.5" value={exp.val_ratio} onChange={setE("val_ratio")} /></label>
        <label>Test <input type="number" step="0.05" min="0" max="0.5" value={exp.test_ratio} onChange={setE("test_ratio")} /></label>
        <label>Seed <input type="number" value={exp.seed} onChange={setE("seed")} /></label>
        <label>Tối thiểu ảnh/loài <input type="number" min="0" value={exp.min_images} onChange={setE("min_images")} /></label>
        <label>Dạng ảnh
          <select value={exp.mode} onChange={setE("mode", false)}>
            <option value="crop224">Đã crop + resize 224×224</option>
            <option value="crop">Đã crop (giữ độ phân giải)</option>
            <option value="original">Ảnh gốc</option>
          </select>
        </label>
        <button className="btn" onClick={doExport} disabled={busy === "export"}>
          {busy === "export" ? "Đang đóng gói…" : "⬇ Tải file .zip"}
        </button>
      </div>
      <p className="muted small">File zip gồm train/ val/ test/ theo từng loài, metadata.csv và labels.json (thứ tự class).</p>

      <Evaluate />

      <h3>Phiên bản model</h3>
      <table className="table">
        <thead><tr><th>Phiên bản</th><th>Dataset</th><th>Số loài</th><th>Độ chính xác</th><th>Ngày</th><th></th></tr></thead>
        <tbody>
          {list.map((m) => (
            <tr key={m.version}>
              <td><b>{m.version}</b>{m.is_active && <span className="badge APPROVED">Đang dùng</span>}
                <div className="muted small">{m.config_path}</div></td>
              <td>{m.dataset_version}</td><td>{m.num_species}</td>
              <td>{m.accuracy == null ? "—" : `${(m.accuracy * 100).toFixed(2)}%`}</td>
              <td className="small">{fmtDate(m.created_at)}</td>
              <td>{!m.is_active && (
                <button className="btn small" disabled={!!busy} onClick={() => activate(m.version)}>
                  {busy === `act-${m.version}` ? "Đang nạp…" : "Kích hoạt"}
                </button>
              )}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <form className="card form" onSubmit={add}>
        <h4>Thêm phiên bản model</h4>
        <input required placeholder="Phiên bản (vd: v2)" value={f.version} onChange={set("version")} />
        <input required placeholder="Đường dẫn config.json trên server (vd: model/v2/config.json)" value={f.config_path} onChange={set("config_path")} />
        <input placeholder="Dataset dùng để train (vd: ds_20261027_0830)" value={f.dataset_version} onChange={set("dataset_version")} />
        <input type="number" placeholder="Số loài" value={f.num_species} onChange={set("num_species")} />
        <input type="number" step="0.0001" min="0" max="1" placeholder="Độ chính xác trên tập test (0–1)" value={f.accuracy} onChange={set("accuracy")} />
        <textarea placeholder="Ghi chú" value={f.notes} onChange={set("notes")} />
        <button className="btn">Thêm</button>
      </form>
    </>
  );
}