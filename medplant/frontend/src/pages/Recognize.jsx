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

function Feedback({ result, onDone }) {
  const { species } = useSpecies();
  const [mode, setMode] = useState(null); // null | "wrong"
  const [corrected, setCorrected] = useState("");
  const [part, setPart] = useState("whole");
  const [contribute, setContribute] = useState(true);
  const [done, setDone] = useState(result.feedbackMsg || "");
  const [err, setErr] = useState("");

  const send = async (correct) => {
    setErr("");
    try {
      const r = await api(`/api/recognize/${result.id}/feedback`, {
        method: "POST",
        body: { correct, corrected_species: correct ? null : corrected, plant_part: part, contribute },
      });
      setDone(r.message);
      onDone?.(r.message);
    } catch (e) { setErr(e.message); }
  };

  if (done) return <Alert type="success">{done}</Alert>;
  return (
    <div className="card feedback">
      <h4>Kết quả này có đúng không?</h4>
      <Alert onClose={() => setErr("")}>{err}</Alert>
      <label className="row-check">
        <input type="checkbox" checked={contribute} onChange={(e) => setContribute(e.target.checked)} />
        Gửi ảnh này vào dữ liệu (chờ Admin duyệt)
      </label>
      {contribute && (<><div className="label">Bộ phận cây trong ảnh</div><PartSelect value={part} onChange={setPart} /></>)}
      {mode !== "wrong" ? (
        <div className="actions">
          {!result.is_unknown && <button className="btn" onClick={() => send(true)}>✔ Đúng</button>}
          <button className="btn outline" onClick={() => setMode("wrong")}>✘ Sai, đây là loài khác</button>
        </div>
      ) : (
        <>
          <div className="label">Chọn loài đúng</div>
          <SpeciesSelect species={species} value={corrected} onChange={setCorrected} />
          <div className="actions">
            <button className="btn" disabled={!corrected} onClick={() => send(false)}>Gửi phản hồi</button>
            <button className="btn ghost" onClick={() => setMode(null)}>Quay lại</button>
          </div>
        </>
      )}
    </div>
  );
}

function Result({ result, imageUrl, onReset, onFeedback }) {
  const { user } = useAuth();
  const best = result.best;
  return (
    <div className="result">
      {result.offline && <Alert type="info">Kết quả nhận diện ngay trên máy (đang không có mạng).</Alert>}
      {result.warnings?.length > 0 && <Alert type="warn">{result.warnings.join(" · ")}</Alert>}
      <div className="card">
        <div className="result-head">
          <img src={imageUrl} alt="Ảnh của bạn" className="result-img" />
          <div>
            {best ? (
              <>
                <div className="muted small">Loài dự đoán</div>
                <h2 className="sci">{best.scientific_name}</h2>
                <div className="common">{best.common_name}</div>
                <div className="conf">
                  <div className="bar"><span style={{ width: pct(result.candidates[0].confidence) }} /></div>
                  Độ tin cậy: <b>{pct(result.candidates[0].confidence)}</b>
                </div>
              </>
            ) : (
              <>
                <h2>Không xác định được</h2>
                <p>{result.message}</p>
              </>
            )}
          </div>
        </div>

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

        <h4>{best ? "Khả năng khác" : "Các loài gần nhất (tham khảo)"}</h4>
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

  const reset = () => { setItem(null); setResult(null); setArea(null); setError(""); };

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
                    <button className="btn ghost" onClick={reset}>Chọn ảnh khác</button>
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
                    onReset={reset} onFeedback={(m) => setResult((r) => ({ ...r, feedbackMsg: m }))} />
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
    </div>
  );
}
