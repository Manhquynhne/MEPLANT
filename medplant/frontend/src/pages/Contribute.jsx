import { useState } from "react";
import { api, deviceName } from "../api";
import { Alert, PartSelect, SpeciesSelect, Spinner, useObjectUrl, useSpecies } from "../components/common";
import ImageCropper from "../components/ImageCropper";
import ImagePicker from "../components/ImagePicker";
import { enqueue, newClientId } from "../offline";

function ProposeSpecies({ onDone }) {
  const [f, setF] = useState({ scientific_name: "", common_name: "", note: "" });
  const [err, setErr] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/species/proposals", { method: "POST", body: f });
      onDone("Đã gửi đề xuất loài mới cho Admin.");
    } catch (e2) { setErr(e2.message); }
  };
  return (
    <form className="card" onSubmit={submit}>
      <h4>Đề xuất loài mới</h4>
      <Alert>{err}</Alert>
      <input required placeholder="Tên khoa học *" value={f.scientific_name} onChange={(e) => setF({ ...f, scientific_name: e.target.value })} />
      <input placeholder="Tên thường gọi" value={f.common_name} onChange={(e) => setF({ ...f, common_name: e.target.value })} />
      <textarea placeholder="Ghi chú (nơi gặp, đặc điểm…)" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
      <button className="btn">Gửi đề xuất</button>
    </form>
  );
}

export default function Contribute() {
  const { species } = useSpecies();
  const [items, setItems] = useState([]);
  const [area, setArea] = useState(null);
  const [speciesId, setSpeciesId] = useState("");
  const [part, setPart] = useState("whole");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ type: "", text: "" });
  const [warnings, setWarnings] = useState(null); // cảnh báo chờ xác nhận
  const [propose, setPropose] = useState(false);
  const [sentCount, setSentCount] = useState(0);

  const cur = items[0];
  const url = useObjectUrl(cur?.blob);

  const next = () => {
    setItems((xs) => xs.slice(1));
    setArea(null);
    setNote("");
    setWarnings(null);
  };

  const buildForm = () => ({
    file: cur.blob,
    species_id: speciesId,
    plant_part: part,
    source: cur.source,
    crop_x: area?.x, crop_y: area?.y, crop_w: area?.width, crop_h: area?.height,
    latitude: cur.gps?.latitude, longitude: cur.gps?.longitude, gps_accuracy: cur.gps?.gps_accuracy,
    captured_at: cur.captured_at,
    device: cur.source === "camera" ? deviceName() : "",
    note,
    client_id: cur.client_id || newClientId(),
  });

  const upload = async (form) => {
    await api("/api/images", { method: "POST", form });
    setSentCount((n) => n + 1);
    setMsg({ type: "success", text: "Đã gửi ảnh vào bộ nhớ phụ, chờ Admin duyệt." });
    next();
  };

  const submit = async (force = false) => {
    if (!speciesId) { setMsg({ type: "error", text: "Hãy chọn loài." }); return; }
    setBusy(true);
    setMsg({ type: "", text: "" });
    const form = buildForm();
    // giữ client_id ổn định nếu bấm gửi lại
    setItems((xs) => [{ ...xs[0], client_id: form.client_id }, ...xs.slice(1)]);
    try {
      if (!navigator.onLine) {
        await enqueue(form);
        setMsg({ type: "info", text: "Đang offline — ảnh đã lưu vào hàng đợi, sẽ tự gửi khi có mạng." });
        next();
        return;
      }
      if (!force) {
        const q = await api("/api/images/check", {
          method: "POST",
          form: { file: form.file, crop_x: form.crop_x, crop_y: form.crop_y, crop_w: form.crop_w, crop_h: form.crop_h },
        });
        if (q.errors.length) { setMsg({ type: "error", text: q.errors.join("; ") }); return; }
        if (q.duplicate_of) { setMsg({ type: "error", text: `Ảnh này trùng với ảnh đã có (${q.duplicate_of}).` }); return; }
        if (q.warnings.length) { setWarnings(q.warnings); return; }
      }
      await upload(form);
    } catch (e) {
      if (e.status === 0) {
        await enqueue(form);
        setMsg({ type: "warn", text: "Điện thoại có mạng nhưng không kết nối được máy chủ (máy chủ đang tắt hoặc link đã đổi). Ảnh đã được lưu, sẽ tự gửi khi kết nối lại." });
        next();
      } else {
        setMsg({ type: "error", text: e.message });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`page ${cur ? "page-split" : ""}`}>
      <h1>Đóng góp dữ liệu</h1>
      <Alert type={msg.type || "error"} onClose={() => setMsg({ type: "", text: "" })}>{msg.text}</Alert>

      {!cur && (
        <>
          <p className="muted">
            Ảnh bạn gửi sẽ vào <b>bộ nhớ phụ</b> và chỉ được đưa vào bộ dữ liệu chính sau khi Admin kiểm duyệt.
            {sentCount > 0 && <> Phiên này bạn đã gửi <b>{sentCount}</b> ảnh.</>}
          </p>
          <ImagePicker multiple onPick={(its) => setItems(its)} onError={(t) => setMsg({ type: "error", text: t })} />
          <button className="link" onClick={() => setPropose(!propose)}>Không thấy loài trong danh sách? Đề xuất loài mới</button>
          {propose && <ProposeSpecies onDone={(t) => { setPropose(false); setMsg({ type: "success", text: t }); }} />}
        </>
      )}

      {cur && (
        <div className="crop-layout">
          <ImageCropper key={url} src={url} initialArea={cur.crop} onChange={setArea} />
          <aside className="crop-side card">
            {items.length > 1 && <div className="muted small">Ảnh 1 / {items.length} (còn {items.length - 1} ảnh)</div>}
            {cur.source === "camera" && (
              <div className="muted small">
                📍 {cur.gps ? `${cur.gps.latitude.toFixed(6)}, ${cur.gps.longitude.toFixed(6)} (±${Math.round(cur.gps.gps_accuracy)} m)` : "Không lấy được vị trí"}
                {" · "}🕒 {new Date(cur.captured_at).toLocaleString("vi-VN")}
              </div>
            )}
            <div className="label">Loài *</div>
            <SpeciesSelect species={species} value={speciesId} onChange={setSpeciesId} />
            <div className="label">Bộ phận cây trong ảnh</div>
            <PartSelect value={part} onChange={setPart} />
            <div className="label">Ghi chú (không bắt buộc)</div>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Nơi thu mẫu, tình trạng cây…" />

            {warnings && (
              <div className="note warn">
                <b>Cảnh báo chất lượng:</b> {warnings.join(", ")}. Bạn có muốn chụp lại không?
                <div className="actions">
                  <button className="btn outline" onClick={() => submit(true)} disabled={busy}>Vẫn gửi</button>
                  <button className="btn ghost" onClick={next}>Bỏ ảnh này</button>
                </div>
              </div>
            )}
            {!warnings && (
              <div className="actions">
                {busy ? <Spinner text="Đang gửi…" /> : (
                  <>
                    <button className="btn big" onClick={() => submit(false)}>⬆ Gửi ảnh</button>
                    <button className="btn ghost" onClick={next}>Bỏ qua</button>
                  </>
                )}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
