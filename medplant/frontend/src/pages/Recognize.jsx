import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, speciesImageUrl } from "../api";
import { useAuth } from "../auth";
import { Alert, Disclaimer, PartSelect, SpeciesSelect, SpeciesThumb, Spinner, useObjectUrl, useSpecies } from "../components/common";
import ImageCropper from "../components/ImageCropper";
import ImagePicker from "../components/ImagePicker";
import OfflineModelCard from "../components/OfflineModelCard";
import { getLocalInfo, recognizeOffline } from "../offlineModel";

const pct = (x) => `${(x * 100).toFixed(2)}%`;

// Ba mức tin cậy: backend trả `level`; kết quả offline (không có `level`) thì tự tính từ ngưỡng
const LEVEL = {
  high: { color: "#2e7d32", bg: "#e8f5e9", text: "Độ tin cậy cao" },
  uncertain: { color: "#b26a00", bg: "#fff8e1", text: "Chưa chắc chắn" },
  unknown: { color: "#757575", bg: "#f5f5f5", text: "Không xác định" },
};
const BAR_COLOR = { high: "#2e7d32", uncertain: "#f9a825", unknown: "#9e9e9e" };

function levelOf(result) {
  if (result.level) return result.level;
  const conf = result.candidates?.[0]?.confidence ?? 0;
  if (!result.best || result.is_unknown) return "unknown";
  return conf >= (result.threshold_high ?? 0.75) ? "high" : "uncertain";
}

function LevelBadge({ level }) {
  const l = LEVEL[level];
  return (
    <span style={{ display: "inline-block", marginLeft: 8, padding: "2px 10px", borderRadius: 999,
                   fontSize: "0.85em", fontWeight: 600, color: l.color, background: l.bg }}>
      {level === "high" ? "✔ " : level === "uncertain" ? "⚠ " : ""}{l.text}
    </span>
  );
}

/** Đánh giá Đúng/Sai: luôn được ghi lại để thống kê. Ảnh chỉ gửi khi báo "Sai" và để tích "Gửi ảnh". */
function Feedback({ result, onDone }) {
  const { species } = useSpecies();
  const [mode, setMode] = useState(null); // null | "wrong"
  const [corrected, setCorrected] = useState("");
  const [part, setPart] = useState("whole");
  const [sendImage, setSendImage] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(result.feedbackMsg || "");
  const [err, setErr] = useState("");
  const correctedName = species.find((s) => s.id === corrected)?.common_name || "";

  const send = async (correct) => {
    setErr(""); setBusy(true);
    try {
      const r = await api(`/api/recognize/${result.id}/feedback`, {
        method: "POST",
        body: { correct, corrected_species: correct ? null : corrected, plant_part: part,
                contribute: !correct && sendImage },
      });
      setDone(r.message);
      onDone?.(r.message);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  if (done) return <Alert type="success">{done}</Alert>;
  return (
    <div className="card feedback">
      <h4>Kết quả này có đúng không?</h4>
      <Alert onClose={() => setErr("")}>{err}</Alert>
      {mode !== "wrong" ? (
        <div className="actions">
          {!result.is_unknown && <button className="btn" disabled={busy} onClick={() => send(true)}>✔ Đúng</button>}
          <button className="btn outline" disabled={busy} onClick={() => setMode("wrong")}>✘ Sai, đây là loài khác</button>
        </div>
      ) : (
        <>
          <div className="label">Chọn loài đúng</div>
          <SpeciesSelect species={species} value={corrected} onChange={setCorrected} />
          {corrected && (
            <div className="card" style={{ margin: "0.75rem 0", padding: "0.75rem" }}>
              <div className="small">
                Cảm ơn bạn! Bạn có muốn <b>gửi ảnh này</b> để giúp model nhận diện đúng loài <b>{correctedName || corrected}</b> không?
              </div>
              <label className="row-check">
                <input type="checkbox" checked={sendImage} onChange={(e) => setSendImage(e.target.checked)} />
                Gửi ảnh (Admin sẽ kiểm tra trước khi đưa vào dữ liệu)
              </label>
              {sendImage && (<><div className="label">Bộ phận cây trong ảnh</div><PartSelect value={part} onChange={setPart} /></>)}
            </div>
          )}
          <div className="actions">
            <button className="btn" disabled={!corrected || busy} onClick={() => send(false)}>{busy ? "Đang gửi…" : "Gửi phản hồi"}</button>
            <button className="btn ghost" disabled={busy} onClick={() => setMode(null)}>Quay lại</button>
          </div>
        </>
      )}
    </div>
  );
}

/** "Đóng góp ảnh này vào dữ liệu": gửi ảnh vào hàng chờ duyệt, không cần phản hồi Đúng/Sai. */
function ContributeBox({ result }) {
  const { species } = useSpecies();
  const best = result.best;
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState(best ? "model" : "other");
  const [other, setOther] = useState("");
  const [part, setPart] = useState("whole");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [err, setErr] = useState("");
  const speciesId = choice === "model" ? best?.id : other;

  const send = async () => {
    setBusy(true); setErr("");
    try {
      const r = await api(`/api/recognize/${result.id}/contribute`, {
        method: "POST", body: { species_id: speciesId, plant_part: part },
      });
      setDone(r.message); setOpen(false);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  if (done) return <span className="small" style={{ color: "#2e7d32" }}>✔ {done}</span>;
  if (!open) return <button className="btn small outline" onClick={() => setOpen(true)}>🌿 Đóng góp ảnh này vào dữ liệu</button>;
  return (
    <div className="card" style={{ width: "100%", padding: "0.75rem", margin: "0.5rem 0" }}>
      <h4 style={{ marginTop: 0 }}>🌿 Đóng góp ảnh này vào dữ liệu</h4>
      <p className="muted small">Ảnh của bạn giúp model nhận diện tốt hơn. Admin sẽ kiểm tra trước khi đưa vào dữ liệu.</p>
      <Alert onClose={() => setErr("")}>{err}</Alert>
      <div className="label">Đây là loài</div>
      <div className="chips" style={{ marginBottom: "0.5rem" }}>
        {best && (
          <button type="button" className={`chip ${choice === "model" ? "on" : ""}`} onClick={() => setChoice("model")}>
            {best.common_name || best.scientific_name} <span style={{ opacity: 0.75, fontSize: "0.85em" }}>· model đoán</span>
          </button>
        )}
        <button type="button" className={`chip ${choice === "other" ? "on" : ""}`} onClick={() => setChoice("other")}>
          Loài khác…
        </button>
      </div>
      {choice === "other" && (
        <div style={{ marginBottom: "0.5rem" }}>
          <SpeciesSelect species={species} value={other} onChange={setOther} />
        </div>
      )}
      {speciesId && (
        <p className="small" style={{ margin: "0 0 0.5rem" }}>
          Ảnh sẽ được gửi với loài: <b>{species.find((s) => s.id === speciesId)?.common_name || best?.common_name || speciesId}</b>
        </p>
      )}
      <div className="label">Bộ phận cây trong ảnh</div>
      <PartSelect value={part} onChange={setPart} />
      <div className="actions">
        <button className="btn" disabled={!speciesId || busy} onClick={send}>📤 {busy ? "Đang gửi…" : "Gửi đóng góp"}</button>
        <button className="btn ghost" disabled={busy} onClick={() => setOpen(false)}>Hủy</button>
      </div>
    </div>
  );
}

/** Nút "Lưu vào lịch sử": chỉ lượt nào người dùng bấm lưu mới hiện ở Của tôi → Lịch sử nhận diện. */
function SaveButton({ result, onSaved }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (result.saved) return <span className="muted small">✔ Đã lưu vào lịch sử</span>;
  const save = async () => {
    setBusy(true); setErr("");
    try { await api(`/api/recognize/${result.id}/save`, { method: "POST" }); onSaved?.(); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <>
      <button className="btn small outline" disabled={busy} onClick={save}>💾 {busy ? "Đang lưu…" : "Lưu vào lịch sử"}</button>
      {err && <span className="danger small"> {err}</span>}
    </>
  );
}

export function Result({ result, imageUrl, onReset, onFeedback, onSaved }) {
  const { user } = useAuth();
  const best = result.best;
  const level = levelOf(result);
  const conf = result.candidates?.[0]?.confidence ?? 0;
  return (
    <div className="result">
      {result.offline && <Alert type="info">Kết quả nhận diện ngay trên máy (đang không có mạng).</Alert>}
      {result.warnings?.length > 0 && <Alert type="warn">{result.warnings.join(" · ")}</Alert>}
      <div className="card">
        <div className="result-head">
          {imageUrl ? <img src={imageUrl} alt="Ảnh của bạn" className="result-img" />
                    : <div className="result-img muted small" style={{ display: "grid", placeItems: "center" }}>Không còn ảnh</div>}
          <div>
            {best ? (
              <>
                <div className="muted small">{level === "uncertain" ? "Có thể là" : "Loài dự đoán"}</div>
                <h2 className="sci">{best.scientific_name}</h2>
                <div className="common">{best.common_name}</div>
                <div className="conf">
                  <div className="bar"><span style={{ width: pct(conf), background: BAR_COLOR[level] }} /></div>
                  Độ tin cậy: <b>{pct(conf)}</b>
                  <LevelBadge level={level} />
                </div>
                {level === "uncertain" && (
                  <Alert type="warn">
                    Model chưa chắc chắn. Hãy đối chiếu ảnh mẫu, đặc điểm và các loài khác bên dưới;
                    nếu được, chụp lại sát một cây hoặc một chùm lá.
                  </Alert>
                )}
              </>
            ) : (
              <>
                <h2>Không xác định được</h2>
                <p>{result.message}</p>
              </>
            )}
          </div>
        </div>

        {!result.offline && result.id && (
          <div className="actions" style={{ alignItems: "center", margin: "0.5rem 0", flexWrap: "wrap" }}>
            {user ? (
              <>
                <SaveButton result={result} onSaved={onSaved} />
                <ContributeBox result={result} />
              </>
            ) : <span className="muted small"><Link to="/login">Đăng nhập</Link> để lưu kết quả và đóng góp ảnh.</span>}
          </div>
        )}

        {best && (
          <div className="sp-info">
            {best.images?.length > 0 && (
              <div className="gallery">
                {best.images.slice(0, 4).map((im) => <img key={im.id} src={speciesImageUrl(im.file_path)} alt="" />)}
              </div>
            )}
            {best.family && <p><b>Họ:</b> {best.family}</p>}
            {best.description && <p><b>Mô tả:</b> {best.description}</p>}
            {best.features && <p><b>Đặc điểm:</b> {best.features}</p>}
            {best.used_parts && <p><b>Bộ phận dùng:</b> {best.used_parts}</p>}
            {best.uses && <p><b>Công dụng:</b> {best.uses}</p>}
            {best.toxicity && <p className="danger"><b>Độc tính / lưu ý:</b> {best.toxicity}</p>}
            {best.lookalikes && <p><b>Loài dễ nhầm lẫn:</b> {best.lookalikes}</p>}
            <Link to={`/catalog/${best.id}`} state={{ from: "recognize" }}>Xem đầy đủ trong Mục lục →</Link>
          </div>
        )}

        <h4>{!best ? "Các loài gần nhất (tham khảo)" : level === "uncertain" ? "Hãy so sánh thêm với" : "Khả năng khác"}</h4>
        <ul className="candidates">
          {result.candidates.slice(best ? 1 : 0).map((c) => (
            <li key={c.species_id}>
              <SpeciesThumb sp={c} size={40} />
              <Link to={`/catalog/${c.species_id}`} state={{ from: "recognize" }}><i>{c.scientific_name}</i> — {c.common_name}</Link>
              <span className="muted">{pct(c.confidence)}</span>
            </li>
          ))}
        </ul>
        <div className="muted small">Model: {result.model_version}</div>
      </div>

      <Disclaimer />
      {result.offline ? (
        <p className="muted">Phản hồi Đúng/Sai cần có mạng. Muốn đóng góp ảnh này, hãy vào mục Đóng góp.</p>
      ) : user ? <Feedback result={result} onDone={onFeedback} /> : (
        <p className="muted"><Link to="/login">Đăng nhập</Link> để gửi phản hồi và đóng góp ảnh.</p>
      )}
    </div>
  );
}

/** Hỏi lại khi bỏ một kết quả chưa lưu. */
function UnsavedDialog({ onSaveAndContinue, onDiscard, onCancel, busy, error }) {
  return (
    <div role="dialog" aria-modal="true" onClick={onCancel}
         style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", display: "grid",
                  placeItems: "center", zIndex: 1000, padding: "1rem" }}>
      <div className="card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440, width: "100%" }}>
        <h3 style={{ marginTop: 0 }}>Kết quả chưa được lưu</h3>
        <p>Kết quả này chưa được lưu vào lịch sử. Bạn có muốn lưu trước khi chọn ảnh khác không?</p>
        {error && <p className="danger small">{error}</p>}
        <div className="actions" style={{ flexWrap: "wrap" }}>
          <button className="btn" disabled={busy} onClick={onSaveAndContinue}>💾 {busy ? "Đang lưu…" : "Lưu rồi chọn ảnh khác"}</button>
          <button className="btn outline" disabled={busy} onClick={onDiscard}>Bỏ, không lưu</button>
          <button className="btn ghost" disabled={busy} onClick={onCancel}>Hủy</button>
        </div>
      </div>
    </div>
  );
}

// Giữ ảnh + kết quả khi chuyển sang trang khác (vd: xem chi tiết loài) rồi quay lại
const saved = { item: null, area: null, result: null };

export default function Recognize() {
  const [item, setItem] = useState(saved.item);
  const [area, setArea] = useState(saved.area);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(saved.result);
  const [error, setError] = useState("");
  useEffect(() => { saved.item = item; saved.area = area; saved.result = result; }, [item, area, result]);
  const url = useObjectUrl(item?.blob);
  const resultRef = useRef(null);

  const { user } = useAuth();
  const [ask, setAsk] = useState(false);
  const [askBusy, setAskBusy] = useState(false);
  const [askErr, setAskErr] = useState("");

  const reset = () => { setItem(null); setResult(null); setArea(null); setError(""); setAsk(false); setAskErr(""); };

  // Bấm "Chọn ảnh khác": nếu có kết quả CHƯA LƯU (đã đăng nhập, nhận diện qua máy chủ) thì hỏi trước
  const unsaved = !!(result && user && result.id && !result.offline && !result.saved);
  const chooseAnother = () => (unsaved ? setAsk(true) : reset());
  const saveThenReset = async () => {
    setAskBusy(true); setAskErr("");
    try { await api(`/api/recognize/${result.id}/save`, { method: "POST" }); reset(); }
    catch (e) { setAskErr(e.message); }
    finally { setAskBusy(false); }
  };

  const show = (r) => {
    setResult(r);
    // màn hình hẹp: kết quả nằm dưới ảnh -> cuộn xuống; màn hình rộng: kết quả đã ở cột phải
    if (window.innerWidth < 1000) setTimeout(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };

  const runOffline = async () => {
    if (!(await getLocalInfo())) {
      setError("Đang không có mạng và máy chưa tải model offline. Hãy tải model ở mục \"Nhận diện khi không có mạng\" khi có mạng.");
      return;
    }
    show(await recognizeOffline(url, area));
  };

  const run = async () => {
    setLoading(true);
    setError("");
    try {
      if (!navigator.onLine) { await runOffline(); return; }
      try {
        const r = await api("/api/recognize", {
          method: "POST",
          form: { file: item.blob, crop_x: area?.x, crop_y: area?.y, crop_w: area?.width, crop_h: area?.height },
        });
        show(r);
      } catch (e) {
        if (e.status === 0) await runOffline(); // mất kết nối giữa chừng -> chạy trên máy
        else throw e;
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="page page-split">
      <h1>Nhận diện cây thuốc</h1>
      <div className="recog-layout">
        {/* Cột trái: chọn ảnh, chọn vùng, nút nhận diện */}
        <section className="recog-left">
          <Alert onClose={() => setError("")}>{error}</Alert>
          {!item ? (
            <>
              <p className="muted">Chọn hoặc chụp ảnh cây, sau đó chọn vùng chứa cây để nhận diện.</p>
              <ImagePicker onPick={([it]) => { setItem(it); setArea(it.crop || null); setResult(null); }} onError={setError} />
              <OfflineModelCard />
            </>
          ) : (
            <>
              <ImageCropper src={url} initialArea={item.crop} onChange={setArea} />
              <div className="actions">
                {loading ? <Spinner text={navigator.onLine ? "Đang nhận diện…" : "Đang nhận diện trên máy (lần đầu hơi lâu)…"} /> : (
                  <>
                    <button className="btn big" onClick={run}>🔍 {result ? "Nhận diện lại" : "Nhận diện"}</button>
                    <button className="btn ghost" onClick={chooseAnother}>Chọn ảnh khác</button>
                  </>
                )}
              </div>
              {result && <p className="muted small">Muốn thử vùng khác? Kéo khung trên ảnh rồi bấm "Nhận diện lại".</p>}
            </>
          )}
        </section>

        {/* Cột phải: thông tin cây */}
        <section className="recog-right" ref={resultRef}>
          {result ? (
            <Result key={result.id ?? result.model_version + result.candidates[0]?.species_id} result={result} imageUrl={url}
                    onReset={reset} onFeedback={(m) => setResult((r) => ({ ...r, feedbackMsg: m }))}
                    onSaved={() => setResult((r) => ({ ...r, saved: true }))} />
          ) : (
            <div className="result-placeholder">
              <div className="ph-icon" aria-hidden="true">🌿</div>
              <b>Thông tin cây sẽ hiện ở đây</b>
              <p className="muted small">
                {item ? "Chỉnh khung vuông cho gọn vùng cây rồi bấm Nhận diện." : "Bắt đầu bằng cách chọn hoặc chụp một ảnh cây ở bên trái."}
              </p>
            </div>
          )}
        </section>
      </div>
      {ask && <UnsavedDialog busy={askBusy} error={askErr} onSaveAndContinue={saveThenReset}
                             onDiscard={reset} onCancel={() => { setAsk(false); setAskErr(""); }} />}
    </div>
  );
}