import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { partLabel, speciesImageUrl } from "../api";
import { Alert, Disclaimer, loadSpecies, loadSpeciesDetail, SpeciesThumb, Spinner } from "../components/common";

const norm = (s = "") => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").toLowerCase();

export function Catalog() {
  const [all, setAll] = useState(null);
  const [offline, setOffline] = useState(false);
  const [q, setQ] = useState("");
  const [family, setFamily] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    loadSpecies()
      .then(({ data, offline: off }) => { setAll(data); setOffline(off); })
      .catch(() => setErr("Không tải được danh sách loài. Hãy mở app một lần khi có mạng."));
  }, []);
  const families = useMemo(() => [...new Set((all || []).map((s) => s.family).filter(Boolean))].sort(), [all]);

  // lọc phía client -> vẫn tìm được khi offline (danh sách đã được cache)
  const list = useMemo(() => {
    const k = norm(q.trim());
    return (all || []).filter((s) => (!family || s.family === family) &&
      (!k || norm(`${s.scientific_name} ${s.common_name}`).includes(k)));
  }, [all, q, family]);

  return (
    <div className="page">
      <h1>Mục lục cây thuốc</h1>
      <Alert>{err}</Alert>
      {offline && <Alert type="info">Đang offline — hiển thị danh sách đã lưu trên máy.</Alert>}
      <div className="filters">
        <input placeholder="Tìm theo tên khoa học hoặc tên thường gọi…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={family} onChange={(e) => setFamily(e.target.value)}>
          <option value="">Tất cả họ thực vật</option>
          {families.map((f) => <option key={f}>{f}</option>)}
        </select>
      </div>
      {!all && !err && <Spinner text="Đang tải…" />}
      {all && <div className="muted small">{list.length} / {all.length} loài</div>}
      <ul className="species-list">
        {list.map((s, i) => (
          <li key={s.id}>
            <Link to={`/catalog/${s.id}`}>
              <SpeciesThumb sp={s} />
              <div>
                <div className="idx">{String(i + 1).padStart(2, "0")}.</div>
                <i className="sci">{s.scientific_name}</i>
                <div className="muted">└─ {s.common_name || "—"}</div>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FIELDS = [
  ["other_names", "Tên khác"],
  ["family", "Họ thực vật"],
  ["features", "Đặc điểm nhận dạng"],
  ["description", "Mô tả"],
  ["used_parts", "Bộ phận dùng"],
  ["uses", "Công dụng"],
  ["toxicity", "Độc tính / lưu ý khi dùng"],
  ["lookalikes", "Loài dễ nhầm lẫn"],
  ["extra_info", "Thông tin bổ sung"],
];

export function SpeciesDetail() {
  const { id } = useParams();
  const fromRecognize = useLocation().state?.from === "recognize";
  const back = fromRecognize
    ? <Link to="/">← Quay lại kết quả nhận diện</Link>
    : <Link to="/catalog">← Mục lục</Link>;
  const [sp, setSp] = useState(null);
  const [err, setErr] = useState("");
  const [big, setBig] = useState(0);

  useEffect(() => {
    loadSpeciesDetail(id).then(setSp).catch(() => setErr("Không tải được thông tin loài (đang offline và chưa từng xem loài này)."));
  }, [id]);

  if (err) return <div className="page"><Alert>{err}</Alert>{back}</div>;
  if (!sp) return <div className="page"><Spinner text="Đang tải…" /></div>;
  return (
    <div className="page">
      {back}
      <h1 className="sci">{sp.scientific_name}</h1>
      <div className="common big">{sp.common_name}</div>
      {sp.images.length > 0 && (
        <div className="detail-gallery">
          <img className="main" src={speciesImageUrl(sp.images[big]?.file_path)} alt={sp.scientific_name} />
          {sp.images.length > 1 && (
            <div className="strip">
              {sp.images.map((im, i) => (
                <button key={im.id} className={i === big ? "on" : ""} onClick={() => setBig(i)}>
                  <img src={speciesImageUrl(im.file_path)} alt="" />
                  <span>{partLabel(im.plant_part)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="card">
        {FIELDS.filter(([k]) => sp[k]).map(([k, label]) => (
          <div key={k} className={`field ${k === "toxicity" ? "danger" : ""}`}>
            <h4>{label}</h4>
            <p>{sp[k]}</p>
          </div>
        ))}
      </div>
      <Disclaimer />
    </div>
  );
}
