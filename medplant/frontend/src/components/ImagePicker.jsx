import { useRef, useState } from "react";
import { deviceName } from "../api";
import CameraCapture from "./CameraCapture";
import { getPosition } from "./common";

const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_MB = 10;

/** Chọn ảnh từ máy/thư viện hoặc chụp bằng camera.
 *  onPick(items) với items = [{ blob, source, crop?, gps?, captured_at? }] */
export default function ImagePicker({ onPick, multiple = false, onError }) {
  const input = useRef(null);
  const captureInput = useRef(null);
  const [camera, setCamera] = useState(false);
  // Camera trực tiếp + GPS chỉ hoạt động trên HTTPS (hoặc localhost)
  const secure = window.isSecureContext;
  const ua = navigator.userAgent;
  const isMobile = /Android|iPhone|iPad|iPod/i.test(ua);
  // Trình duyệt bên trong Zalo / Facebook / Messenger / Instagram / TikTok: camera trực tiếp hay lỗi (iPhone mở video toàn màn hình)
  const inApp = /Zalo|FBAN|FBAV|FB_IAB|Messenger|Instagram|Line\/|TikTok|musical_ly/i.test(ua);
  const hasCamera = secure && !inApp && !!navigator.mediaDevices?.getUserMedia;

  // Dự phòng khi không có HTTPS: mở app máy ảnh của điện thoại (không có khung căn chỉnh)
  const onCaptured = async (files) => {
    const f = files[0];
    captureInput.current.value = "";
    if (!f) return;
    if (!TYPES.includes(f.type)) { onError?.(`Định dạng ${f.type || "này"} chưa hỗ trợ, cần JPG/PNG/WEBP (iPhone: Cài đặt → Camera → Định dạng → Tương thích nhất)`); return; }
    if (f.size > MAX_MB * 1024 * 1024) { onError?.(`Ảnh vượt quá ${MAX_MB} MB`); return; }
    const captured_at = new Date().toISOString();
    const gps = await getPosition(); // null nếu không có HTTPS hoặc bị từ chối
    onPick([{ blob: f, source: "camera", captured_at, gps, device: deviceName() }]);
  };

  const onFiles = async (files) => {
    input.current.value = "";
    const ok = [], bad = [];
    for (const f of files) {
      if (!TYPES.includes(f.type)) bad.push(`${f.name}: chỉ nhận JPG, PNG, WEBP`);
      else if (f.size > MAX_MB * 1024 * 1024) bad.push(`${f.name}: vượt quá ${MAX_MB} MB`);
      // Trên điện thoại, ảnh vừa chụp bằng app máy ảnh (trong 2 phút) -> coi là ảnh chụp tại chỗ
      else if (isMobile && files.length === 1 && Date.now() - f.lastModified < 120000) {
        ok.push({ blob: f, source: "camera", captured_at: new Date(f.lastModified).toISOString(),
                  gps: await getPosition(8000), device: deviceName() });
      } else ok.push({ blob: f, source: "upload" });
    }
    if (bad.length) onError?.(bad.join("; "));
    if (ok.length) onPick(ok);
  };

  return (
    <>
      <div className="picker">
        <button type="button" className="btn big" onClick={() => input.current.click()}>
          🖼️ {multiple ? "Chọn ảnh từ máy" : "Chọn ảnh"}
        </button>
        {hasCamera ? (
          <button type="button" className="btn big outline" onClick={() => setCamera(true)}>
            📷 Chụp ảnh
          </button>
        ) : isMobile && (
          <button type="button" className="btn big outline" onClick={() => captureInput.current.click()}>
            📷 Chụp ảnh
          </button>
        )}
        <input ref={captureInput} type="file" accept="image/*" capture="environment" hidden
               onChange={(e) => onCaptured([...e.target.files])} />
        <input ref={input} type="file" accept={TYPES.join(",")} multiple={multiple} hidden
               onChange={(e) => onFiles([...e.target.files])} />
      </div>
      {inApp && (
        <div className="note warn small">
          <b>Bạn đang mở app bên trong Zalo/Facebook.</b> Trình duyệt này không hỗ trợ khung căn chỉnh camera.
          Bấm nút <b>⋯</b> (góc trên) → <b>Mở bằng trình duyệt</b> (Safari / Chrome) để dùng đầy đủ.
        </div>
      )}
      { !inApp && !secure && (
        <div className="note warn small">
          <b>Đang mở app qua HTTP</b> nên trình duyệt chặn khung căn chỉnh camera và vị trí GPS.
          Ảnh vẫn gửi được nhưng sẽ không có vị trí. Mở app qua địa chỉ <b>https://</b> để dùng đầy đủ (xem README, mục "Dùng trên điện thoại").
        </div>
      )}
      {camera && (
        <CameraCapture
          onClose={() => setCamera(false)}
          onCapture={(r) => { setCamera(false); onPick([{ ...r, source: "camera" }]); }}
        />
      )}
    </>
  );
}