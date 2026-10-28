import { useCallback, useEffect, useRef, useState } from "react";
import { getPosition } from "./common";
/**
 * Chụp ảnh có khung căn chỉnh (giống cơ chế hướng dẫn khi quét Face ID).
 * Camera thường không đo được khoảng cách thật, nên app ước lượng qua:
 *  - tỷ lệ "điểm ảnh màu lá" (chỉ số ExG = 2G - R - B) trong khung -> "Lại gần hơn" / "Lùi ra xa"
 *  - độ nét (phương sai Laplacian) và độ sáng
 * Chỉ bật nút chụp khi đủ điều kiện. Với hoa/quả/rễ (không xanh) có thể tắt kiểm tra màu.
 *
 * onCapture({ blob, crop: {x,y,width,height}, gps, captured_at })
 */

// Ngưỡng — chỉnh lại khi thử thực tế trên điện thoại
const GUIDE_RATIO = 0.72;   // cạnh khung = 72% cạnh ngắn màn hình
const SHARP_MIN = 80;       // tính trên ảnh 128×128 của vùng khung
const DARK_MAX = 45;
const BRIGHT_MIN = 225;
const FILL_MIN = 0.25;      // < 25% là lá -> cây quá xa
const FILL_MAX = 0.92;      // > 92% và tràn viền -> quá gần

function analyze(data, n) {
  let sum = 0, green = 0, ring = 0, ringGreen = 0;
  const gray = new Float32Array(n * n);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[p] = y;
    sum += y;
    const isGreen = 2 * g - r - b > 20;
    if (isGreen) green++;
    const x = p % n, row = (p / n) | 0;
    if (x < 6 || row < 6 || x >= n - 6 || row >= n - 6) { ring++; if (isGreen) ringGreen++; }
  }
  let m = 0, m2 = 0, cnt = 0;
  for (let row = 1; row < n - 1; row++) {
    for (let x = 1; x < n - 1; x++) {
      const p = row * n + x;
      const lap = gray[p - n] + gray[p + n] + gray[p - 1] + gray[p + 1] - 4 * gray[p];
      m += lap; m2 += lap * lap; cnt++;
    }
  }
  const mean = m / cnt;
  return {
    brightness: sum / (n * n),
    sharpness: m2 / cnt - mean * mean,
    fill: green / (n * n),
    ringFill: ringGreen / ring,
  };
}

export default function CameraCapture({ onCapture, onClose }) {
  const videoRef = useRef(null);
  const boxRef = useRef(null);
  const canvasRef = useRef(document.createElement("canvas"));
  const gpsRef = useRef(null);
  const [error, setError] = useState("");
  const [state, setState] = useState({ ok: false, msg: "Đang mở camera…" });
  const [checkGreen, setCheckGreen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [gpsText, setGpsText] = useState("📍 Đang lấy vị trí…");

  // Vùng khung trong toạ độ pixel của video (object-fit: cover)
  const guideInVideo = useCallback(() => {
    const v = videoRef.current, box = boxRef.current;
    if (!v || !box || !v.videoWidth) return null;
    const cw = box.clientWidth, ch = box.clientHeight, vw = v.videoWidth, vh = v.videoHeight;
    const side = GUIDE_RATIO * Math.min(cw, ch);
    const left = (cw - side) / 2, top = (ch - side) / 2;
    const scale = Math.max(cw / vw, ch / vh);
    const offX = (cw - vw * scale) / 2, offY = (ch - vh * scale) / 2;
    const x = Math.max(0, (left - offX) / scale), y = Math.max(0, (top - offY) / scale);
    const s = Math.min(side / scale, vw - x, vh - y);
    return { x: Math.round(x), y: Math.round(y), width: Math.round(s), height: Math.round(s) };
  }, []);

  // Mở camera + GPS
  useEffect(() => {
    let stream, watchId, cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("Trình duyệt không hỗ trợ camera (cần mở app qua HTTPS).");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        const v = videoRef.current;
        // iPhone: bắt buộc phát trong trang, không mở trình phát toàn màn hình
        v.setAttribute("playsinline", "");
        v.setAttribute("webkit-playsinline", "");
        v.muted = true;
        v.srcObject = stream;
        await v.play();
      } catch (e) {
        setError(e.name === "NotAllowedError" ? "Bạn chưa cho phép dùng camera." : `Không mở được camera: ${e.message}`);
      }
    })();
    if (!navigator.geolocation) setGpsText("📍 Trình duyệt không hỗ trợ vị trí");
    else {
      watchId = navigator.geolocation.watchPosition(
        (p) => {
          gpsRef.current = { latitude: p.coords.latitude, longitude: p.coords.longitude, gps_accuracy: p.coords.accuracy };
          setGpsText(`📍 Đã có vị trí (±${Math.round(p.coords.accuracy)} m)`);
        },
        (e) => setGpsText(e.code === 1 ? "📍 Chưa cho phép vị trí — vào cài đặt trình duyệt để bật" : "📍 Chưa bắt được GPS — ra chỗ thoáng, bật Vị trí trên điện thoại"),
        { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 }
      );
    }
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
      if (watchId !== undefined) navigator.geolocation.clearWatch(watchId);
    };
  }, []);

  // Phân tích khung hình liên tục
  useEffect(() => {
    const N = 128;
    const c = canvasRef.current;
    c.width = c.height = N;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    const timer = setInterval(() => {
      const v = videoRef.current, g = guideInVideo();
      if (!v || !g || v.readyState < 2) return;
      ctx.drawImage(v, g.x, g.y, g.width, g.height, 0, 0, N, N);
      const a = analyze(ctx.getImageData(0, 0, N, N).data, N);
      let msg = "Giữ yên và bấm chụp", ok = true;
      if (a.brightness < DARK_MAX) { msg = "Thiếu sáng — di chuyển ra chỗ sáng hơn"; ok = false; }
      else if (a.brightness > BRIGHT_MIN) { msg = "Quá chói — tránh ánh nắng chiếu thẳng"; ok = false; }
      else if (checkGreen && a.fill < FILL_MIN) { msg = "Lại gần hơn — đưa cây vào giữa khung"; ok = false; }
      else if (checkGreen && a.fill > FILL_MAX && a.ringFill > 0.9) { msg = "Lùi ra xa một chút"; ok = false; }
      else if (a.sharpness < SHARP_MIN) { msg = "Giữ máy yên để lấy nét"; ok = false; }
      setState({ ok, msg });
    }, 350);
    return () => clearInterval(timer);
  }, [checkGreen, guideInVideo]);

  const capture = async () => {
    const v = videoRef.current, g = guideInVideo();
    if (!v || !g) return;
    setBusy(true);
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d").drawImage(v, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.92));
    const file = new File([blob], `camera_${Date.now()}.jpg`, { type: "image/jpeg" });
    const captured_at = new Date().toISOString();
    let gps = gpsRef.current;
    if (!gps) {
      setGpsText("📍 Đang chờ vị trí (tối đa 6 giây)…");
      gps = await getPosition(6000);
    }
    onCapture({ blob: file, crop: g, gps, captured_at });
  };

  return (
    <div className="camera">
      <div className="camera-view" ref={boxRef}>
        <video ref={videoRef} playsInline muted autoPlay disablePictureInPicture controls={false} />
        <div className={`guide ${state.ok ? "ok" : ""}`} style={{ "--g": `${GUIDE_RATIO * 100}` }}>
          <span className="guide-label">CÂY</span>
        </div>
        <div className={`camera-msg ${state.ok ? "ok" : ""}`}>{error || state.msg}</div>        <div className="camera-top">
          Đây là màn hình xem trước của camera — đưa cây vào khung rồi bấm nút tròn để chụp.
          <div>{gpsText}</div>
        </div>
        <div className={`camera-msg ${state.ok ? "ok" : ""}`}>
          {error || (state.ok ? state.msg : `${state.msg} (vẫn có thể bấm chụp)`)}
        </div>      </div>
      <div className="camera-bar">
        <button className="btn ghost light" onClick={onClose}>Hủy</button>
        <button className={`shutter ${state.ok ? "ok" : ""}`} disabled={busy || !!error} onClick={capture} aria-label="Chụp ảnh" />
        <label className="green-toggle">
          <input type="checkbox" checked={!checkGreen} onChange={(e) => setCheckGreen(!e.target.checked)} />
          Hoa/quả/rễ (không xanh)
        </label>
      </div>
    </div>
  );
}
