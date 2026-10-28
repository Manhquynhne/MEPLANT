import { useState } from "react";
import { api } from "../../api";
import { Alert, Spinner } from "../../components/common";

// Tên cột trong file (tiếng Việt có/không dấu hoặc tiếng Anh) -> trường trong database
const COLUMNS = [
  ["id", "Mã loài", ["id", "ma loai", "ma", "species id", "species_id"]],
  ["scientific_name", "Tên khoa học", ["scientific name", "scientific_name", "ten khoa hoc", "ten latin"]],
  ["common_name", "Tên thường gọi", ["common name", "common_name", "ten thuong goi", "ten tieng viet", "ten viet", "ten"]],
  ["other_names", "Tên khác", ["other names", "other_names", "ten khac"]],
  ["family", "Họ", ["family", "ho", "ho thuc vat"]],
  ["description", "Mô tả", ["description", "mo ta"]],
  ["features", "Đặc điểm nhận dạng", ["features", "dac diem", "dac diem nhan dang"]],
  ["used_parts", "Bộ phận dùng", ["used parts", "used_parts", "bo phan dung", "bo phan su dung"]],
  ["uses", "Công dụng", ["uses", "cong dung", "tac dung"]],
  ["toxicity", "Độc tính", ["toxicity", "doc tinh", "luu y", "doc tinh luu y"]],
  ["lookalikes", "Loài dễ nhầm lẫn", ["lookalikes", "loai de nham lan", "de nham lan", "nham lan"]],
  ["extra_info", "Thông tin bổ sung", ["extra info", "extra_info", "thong tin bo sung", "ghi chu"]],
];

const norm = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const ALIAS = new Map(COLUMNS.flatMap(([key, , names]) => names.map((n) => [norm(n), key])));

const loadXLSX = () => import("xlsx");
const mappedKeys = (r) => Object.keys(r).filter((k) => k !== "_row");

export default function SpeciesImport({ onDone, onClose }) {
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState(null);
  const [mapped, setMapped] = useState([]);
  const [ignored, setIgnored] = useState([]);
  const [update, setUpdate] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState(null);

  const readFile = async (file) => {
    setErr(""); setResult(null); setRows(null);
    setFileName(file.name);
    try {
      const XLSX = await loadXLSX();
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array", codepage: 65001 });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const raw = XLSX.utils.sheet_to_json(sheet, { defval: "", raw: false });
      if (!raw.length) { setErr("File không có dữ liệu (dòng 1 phải là tiêu đề cột)."); return; }

      const headers = Object.keys(raw[0]);
      const map = {}, skip = [];
      headers.forEach((h) => { const k = ALIAS.get(norm(h)); k ? (map[h] = k) : skip.push(h); });
      if (!Object.values(map).includes("scientific_name")) {
        setErr(`Không tìm thấy cột "Tên khoa học". Các cột trong file: ${headers.join(", ")}`);
        return;
      }
      const data = raw
        .map((r, i) => ({
          ...Object.fromEntries(Object.entries(map).map(([h, k]) => [k, String(r[h] ?? "").trim()])),
          _row: (r.__rowNum__ ?? i + 1) + 1, // số dòng thật trong Excel để báo lỗi đúng chỗ
        }))
        .filter((r) => mappedKeys(r).some((k) => r[k])); // bỏ dòng trống
      setMapped([...new Set(Object.values(map))]);
      setIgnored(skip);
      setRows(data);
    } catch (e) {
      setErr(`Không đọc được file: ${e.message}`);
    }
  };

  const submit = async () => {
    setBusy(true); setErr("");
    try {
      const r = await api("/api/species/import", { method: "POST", body: { rows, update_existing: update } });
      setResult(r);
      onDone();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const downloadTemplate = async () => {
    const XLSX = await loadXLSX();
    const header = COLUMNS.map(([, label]) => label);
    const example = ["", "Ocimum tenuiflorum", "Hương nhu tía", "É tía, Tulsi", "Lamiaceae", "Cây thảo, thân và lá có mùi thơm",
      "", "Lá, ngọn có hoa", "", "", "Ocimum basilicum (Húng quế)", ""];
    const ws = XLSX.utils.aoa_to_sheet([header, example]);
    ws["!cols"] = header.map((h) => ({ wch: Math.max(14, h.length + 4) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Loai");
    XLSX.writeFile(wb, "mau_nhap_loai.xlsx");
  };

  const label = (k) => COLUMNS.find(([key]) => key === k)?.[1] || k;
  const missingName = rows ? rows.filter((r) => !r.scientific_name).length : 0;

  return (
    <div className="card">
      <div className="between">
        <h3 style={{ margin: 0 }}>Nhập danh sách loài từ Excel / CSV</h3>
        <button className="x" onClick={onClose}>×</button>
      </div>
      <p className="muted small">
        Dòng đầu tiên là tên cột. Bắt buộc có cột <b>Tên khoa học</b>; các cột khác tùy chọn: Mã loài, Tên thường gọi, Tên khác,
        Họ, Mô tả, Đặc điểm nhận dạng, Bộ phận dùng, Công dụng, Độc tính, Loài dễ nhầm lẫn, Thông tin bổ sung.
        Để trống <b>Mã loài</b> thì hệ thống tự tạo từ tên khoa học (vd: <code>ocimum_tenuiflorum</code>) —
        mã này phải trùng với tên trong <code>labels.json</code> của model.
      </p>
      <div className="inline-form">
        <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => e.target.files[0] && readFile(e.target.files[0])} />
        <button className="btn small ghost" onClick={downloadTemplate}>⬇ Tải file mẫu</button>
      </div>
      <Alert onClose={() => setErr("")}>{err}</Alert>

      {rows && !result && (
        <>
          <p>
            <b>{fileName}</b>: {rows.length} dòng. Nhận được cột: {mapped.map(label).join(", ")}.
            {ignored.length > 0 && <span className="muted"> Bỏ qua cột không nhận ra: {ignored.join(", ")}.</span>}
          </p>
          {missingName > 0 && <Alert type="warn">{missingName} dòng thiếu tên khoa học sẽ bị báo lỗi.</Alert>}
          <table className="table">
            <thead><tr><th>#</th>{mapped.map((k) => <th key={k}>{label(k)}</th>)}</tr></thead>
            <tbody>
              {rows.slice(0, 8).map((r, i) => (
                <tr key={i}>
                  <td>{r._row}</td>
                  {mapped.map((k) => <td key={k} className="small">{String(r[k]).slice(0, 60)}{String(r[k]).length > 60 ? "…" : ""}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 8 && <div className="muted small">… và {rows.length - 8} dòng nữa</div>}
          <label className="row-check">
            <input type="checkbox" checked={update} onChange={(e) => setUpdate(e.target.checked)} />
            Cập nhật loài đã có (chỉ ghi đè các ô có dữ liệu, ô trống giữ thông tin cũ)
          </label>
          <div className="actions">
            {busy ? <Spinner text="Đang nhập…" /> : <button className="btn" onClick={submit}>Nhập {rows.length} loài</button>}
          </div>
        </>
      )}

      {result && (
        <>
          <Alert type="success">
            Đã thêm {result.created} loài mới, cập nhật {result.updated} loài
            {result.skipped > 0 && `, bỏ qua ${result.skipped} loài đã có`}.
          </Alert>
          {result.errors.length > 0 && (
            <>
              <Alert type="warn">{result.errors.length} dòng bị lỗi, không được nhập:</Alert>
              <table className="table">
                <thead><tr><th>Dòng</th><th>Lỗi</th></tr></thead>
                <tbody>{result.errors.map((e) => <tr key={e.row}><td>{e.row}</td><td className="small">{e.message}</td></tr>)}</tbody>
              </table>
            </>
          )}
          <div className="actions"><button className="btn ghost" onClick={onClose}>Đóng</button></div>
        </>
      )}
    </div>
  );
}
