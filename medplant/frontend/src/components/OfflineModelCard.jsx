import { useEffect, useState } from "react";
import { downloadModel, fetchServerInfo, getLocalInfo, removeModel } from "../offlineModel";

const mb = (b) => `${(b / 1e6).toFixed(0)} MB`;

/** Ô quản lý model nhận diện offline (tải / cập nhật / xóa). */
export default function OfflineModelCard() {
  const [local, setLocal] = useState(undefined);
  const [server, setServer] = useState(null);
  const [progress, setProgress] = useState(null); // null | {ratio, bytes, stage}
  const [err, setErr] = useState("");

  useEffect(() => {
    getLocalInfo().then(setLocal);
    if (navigator.onLine) fetchServerInfo().then(setServer).catch(() => {});
  }, []);

  const download = async () => {
    setErr("");
    setProgress({ ratio: 0, bytes: 0, stage: "Đang tải model…" });
    try {
      await downloadModel(server, (ratio, bytes) => setProgress({ ratio, bytes, stage: "Đang tải model…" }));
      setLocal(await getLocalInfo());
    } catch (e) {
      setErr(e.message);
    } finally {
      setProgress(null);
    }
  };

  const remove = async () => {
    if (!confirm("Xóa model offline khỏi máy?")) return;
    await removeModel();
    setLocal(null);
  };

  if (local === undefined) return null;
  const hasUpdate = local && server?.available && server.url !== local.url;

  return (
    <div className="card offline-model">
      <div className="between">
        <b>📴 Nhận diện khi không có mạng</b>
        {local && <span className="badge APPROVED">Đã sẵn sàng</span>}
      </div>
      {progress ? (
        <>
          <div className="small">{progress.stage} {mb(progress.bytes)}{server?.size_bytes ? ` / ${mb(server.size_bytes)}` : ""}</div>
          <div className="bar"><span style={{ width: `${Math.round(progress.ratio * 100)}%` }} /></div>
          <div className="muted small">Giữ màn hình mở cho tới khi tải xong.</div>
        </>
      ) : local ? (
        <div className="small">
          Đã tải model <b>{local.version}</b> ({mb(local.size_bytes)}). Khi mất mạng, app tự nhận diện ngay trên máy.
          <div className="actions" style={{ margin: "0.5rem 0 0" }}>
            {hasUpdate && <button className="btn small" onClick={download}>⬇ Cập nhật model mới ({mb(server.size_bytes)})</button>}
            <button className="btn small ghost" onClick={remove}>Xóa khỏi máy</button>
          </div>
        </div>
      ) : server?.available ? (
        <div className="small">
          Tải model về máy một lần (khoảng <b>{mb(server.size_bytes)}</b>, nên dùng Wi-Fi) để nhận diện được cả khi không có mạng.
          <div className="actions" style={{ margin: "0.5rem 0 0" }}>
            <button className="btn small" onClick={download}>⬇ Tải model nhận diện offline</button>
          </div>
        </div>
      ) : (
        <div className="muted small">
          {navigator.onLine ? "Máy chủ chưa có model offline (Admin cần chạy scripts/export_onnx.py)." : "Chưa tải model offline. Hãy tải khi có mạng."}
        </div>
      )}
      {err && <div className="danger small">{err}</div>}
    </div>
  );
}
