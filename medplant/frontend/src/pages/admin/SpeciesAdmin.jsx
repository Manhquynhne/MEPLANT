import { useCallback, useEffect, useState } from "react";
import { api, PLANT_PARTS, partLabel, speciesImageUrl } from "../../api";
import { Alert, invalidateSpecies, SpeciesThumb } from "../../components/common";
import SpeciesImport from "./SpeciesImport";
import SpeciesImagesBulk from "./SpeciesImagesBulk";

const EMPTY = {
  id: "", scientific_name: "", common_name: "", other_names: "", family: "", description: "", features: "",
  used_parts: "", uses: "", toxicity: "", lookalikes: "", extra_info: "",
};
const LABELS = {
  id: "Mã loài (để trống sẽ tự tạo từ tên khoa học)", scientific_name: "Tên khoa học *", common_name: "Tên thường gọi",
  other_names: "Tên khác", family: "Họ thực vật", description: "Mô tả", features: "Đặc điểm nhận dạng",
  used_parts: "Bộ phận dùng", uses: "Công dụng", toxicity: "Độc tính / lưu ý", lookalikes: "Loài dễ nhầm lẫn",
  extra_info: "Thông tin bổ sung",
};
const LONG = ["description", "features", "uses", "toxicity", "lookalikes", "extra_info"];

function SpeciesForm({ initial, onSaved, onCancel }) {
  const isNew = !initial;
  const [f, setF] = useState(initial ? { ...EMPTY, ...initial } : EMPTY);
  const [sp, setSp] = useState(initial);
  const [part, setPart] = useState("whole");
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");

  const save = async (e) => {
    e.preventDefault();
    setErr("");
    try {
      const body = Object.fromEntries(Object.keys(EMPTY).map((k) => [k, f[k] ?? ""]));
      if (!body.id) delete body.id;
      const r = isNew && !sp
        ? await api("/api/species", { method: "POST", body })
        : await api(`/api/species/${sp.id}`, { method: "PUT", body });
      setSp(r);
      setF({ ...EMPTY, ...r });
      setOk("Đã lưu.");
      invalidateSpecies();
      onSaved();
    } catch (e2) { setErr(e2.message); }
  };

  const addImage = async (file) => {
    try {
      setSp(await api(`/api/species/${sp.id}/images`, { method: "POST", form: { file, plant_part: part } }));
      onSaved();
    } catch (e) { setErr(e.message); }
  };
  const delImage = async (imgId) => {
    try { setSp(await api(`/api/species/${sp.id}/images/${imgId}`, { method: "DELETE" })); onSaved(); }
    catch (e) { setErr(e.message); }
  };

  return (
    <form className="card form" onSubmit={save}>
      <h3>{sp ? `Sửa: ${sp.scientific_name}` : "Thêm loài mới"}</h3>
      <Alert onClose={() => setErr("")}>{err}</Alert>
      <Alert type="success" onClose={() => setOk("")}>{ok}</Alert>
      {Object.keys(EMPTY).map((k) => (k === "id" && sp) ? null : (
        <label key={k}>
          <span className="label">{LABELS[k]}</span>
          {LONG.includes(k)
            ? <textarea rows={3} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
            : <input value={f[k]} required={k === "scientific_name"} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}
        </label>
      ))}
      <div className="actions">
        <button className="btn">Lưu</button>
        <button type="button" className="btn ghost" onClick={onCancel}>Đóng</button>
      </div>

      {sp && (
        <>
          <h4>Ảnh đại diện</h4>
          <div className="admin-gallery">
            {sp.images.map((im) => (
              <div key={im.id}>
                <img src={speciesImageUrl(im.file_path)} alt="" />
                <span className="small">{partLabel(im.plant_part)}</span>
                <button type="button" className="btn small danger" onClick={() => delImage(im.id)}>Xóa</button>
              </div>
            ))}
          </div>
          <div className="inline-form">
            <select value={part} onChange={(e) => setPart(e.target.value)}>
              {PLANT_PARTS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <input type="file" accept="image/jpeg,image/png,image/webp"
                   onChange={(e) => { if (e.target.files[0]) addImage(e.target.files[0]); e.target.value = ""; }} />
          </div>
        </>
      )}
    </form>
  );
}

export default function SpeciesAdmin() {
  const [list, setList] = useState([]);
  const [editing, setEditing] = useState(undefined); // undefined: đóng, null: thêm mới, object: sửa
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [importing, setImporting] = useState(false);
  const [bulkImages, setBulkImages] = useState(false);

  const load = useCallback(() => {
    api("/api/species?include_inactive=true").then(setList).catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);

  const open = async (id) => setEditing(await api(`/api/species/${id}`));
  const toggleActive = async (s) => {
    if (s.is_active && !confirm(`Ẩn loài ${s.scientific_name}? Ảnh và lịch sử vẫn được giữ lại.`)) return;
    try {
      await api(s.is_active ? `/api/species/${s.id}` : `/api/species/${s.id}/restore`, { method: s.is_active ? "DELETE" : "POST" });
      invalidateSpecies();
      load();
    } catch (e) { setErr(e.message); }
  };

  const hardDelete = async (s) => {
    if (!confirm(`Xóa hẳn loài ${s.scientific_name}? Chỉ xóa được khi loài chưa có ảnh đóng góp nào.`)) return;
    try {
      await api(`/api/species/${s.id}?hard=true`, { method: "DELETE" });
      invalidateSpecies();
      load();
    } catch (e) { setErr(e.message); }
  };

  const shown = list.filter((s) => !q || `${s.scientific_name} ${s.common_name}`.toLowerCase().includes(q.toLowerCase()));

  if (editing !== undefined) {
    return <SpeciesForm key={editing?.id || "new"} initial={editing} onSaved={load} onCancel={() => setEditing(undefined)} />;
  }
  return (
    <>
      <Alert onClose={() => setErr("")}>{err}</Alert>
      <div className="filters">
        <input placeholder="Tìm loài…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn" onClick={() => setEditing(null)}>+ Thêm loài</button>
        <button className="btn outline" onClick={() => setImporting(true)}>⬆ Nhập từ Excel/CSV</button>
        <button className="btn outline" onClick={() => setBulkImages(true)}>🖼 Ảnh đại diện hàng loạt</button>
      </div>
      {bulkImages && (
        <SpeciesImagesBulk species={list.filter((s) => s.is_active)} onClose={() => setBulkImages(false)}
                           onDone={() => { invalidateSpecies(); load(); }} />
      )}
      {importing && (
        <SpeciesImport onClose={() => setImporting(false)} onDone={() => { invalidateSpecies(); load(); }} />
      )}
      <div className="muted small">
        {list.length} loài · {list.filter((s) => s.images?.length).length} loài đã có ảnh đại diện
      </div>
      <table className="table">
        <thead><tr><th></th><th>Tên khoa học</th><th>Tên thường gọi</th><th>Họ</th><th></th></tr></thead>
        <tbody>
          {shown.map((s) => (
            <tr key={s.id}>
              <td><SpeciesThumb sp={s} size={36} /></td>
              <td><i>{s.scientific_name}</i>{!s.is_active && <span className="badge REJECTED">Đang ẩn</span>}<div className="muted small">{s.id}</div></td>
              <td>{s.common_name}</td>
              <td>{s.family}</td>
              <td className="nowrap">
                <button className="btn small outline" onClick={() => open(s.id)}>Sửa</button>{" "}
                <button className="btn small ghost" onClick={() => toggleActive(s)}>{s.is_active ? "Ẩn" : "Hiện lại"}</button>{" "}
                <button className="btn small danger" onClick={() => hardDelete(s)}>Xóa hẳn</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
