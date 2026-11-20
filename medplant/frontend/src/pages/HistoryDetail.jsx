import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api";
import { Alert, Spinner } from "../components/common";
import { Result } from "./Recognize";

const fmt = (d) => new Date(d).toLocaleString("vi-VN", { dateStyle: "medium", timeStyle: "short" });

/** Xem lại một lượt nhận diện trong lịch sử (trang Của tôi -> bấm vào một lượt). */
export default function HistoryDetail() {
  const { id } = useParams();
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const navigate = useNavigate();

  const remove = async () => {
    if (!confirm("Xóa lượt nhận diện này khỏi lịch sử?")) return;
    try {
      await api(`/api/recognize/${id}`, { method: "DELETE" });
      navigate("/me?tab=history", { replace: true });
    } catch (e) { setError(e.message); }
  };

  useEffect(() => {
    setResult(null); setError("");
    api(`/api/recognize/${id}`)
      .then((r) => {
        if (!r || typeof r !== "object" || !("candidates" in r))
          throw new Error("Máy chủ chưa hỗ trợ xem lại (kiểm tra backend đã cập nhật routers/recognition.py và khởi động lại).");
        setResult({ ...r, feedbackMsg: r.feedback_text || "" });
      })
      .catch((e) => setError(e.message));
  }, [id]);

  return (
    <div className="page page-split">
      <p><Link to="/me?tab=history">← Quay lại Lịch sử nhận diện</Link></p>
      <h1>Xem lại lượt nhận diện #{id}</h1>
      {error && <Alert>{error}</Alert>}
      {!result && !error && <Spinner text="Đang tải…" />}
      {result && (
        <>
          <div className="actions" style={{ alignItems: "center", justifyContent: "space-between" }}>
            <span className="muted small">Nhận diện lúc {fmt(result.created_at)}</span>
            <button className="btn small danger" onClick={remove}>🗑 Xóa lượt này</button>
          </div>
          <Result result={result} imageUrl={result.image_data}
                  onFeedback={(m) => setResult((r) => ({ ...r, feedbackMsg: m }))} />
        </>
      )}
    </div>
  );
}