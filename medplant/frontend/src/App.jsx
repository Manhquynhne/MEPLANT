import { useEffect, useState } from "react";
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth";
import { BRAND } from "./brand";
import { BrandLogo, SiteFooter } from "./components/Brand";
import { loadSpecies, loadSpeciesDetail, Spinner } from "./components/common";
import { onQueueChange, queueCount, syncQueue } from "./offline";
import { Forgot, Login, Register, ResetPassword } from "./pages/AuthPages";
import { Catalog, SpeciesDetail } from "./pages/Catalog";
import Contribute from "./pages/Contribute";
import HistoryDetail from "./pages/HistoryDetail";
import Mine from "./pages/Mine";
import Recognize from "./pages/Recognize";
import Review from "./pages/admin/Review";
import SpeciesAdmin from "./pages/admin/SpeciesAdmin";
import { Models, Proposals, Stats, Users } from "./pages/admin/AdminOther";

function RequireAuth({ children, admin = false }) {
  const { user, ready, isAdmin } = useAuth();
  const loc = useLocation();
  if (!ready) return <div className="page"><Spinner text="Đang tải…" /></div>;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (admin && !isAdmin) return <div className="page"><h2>Chỉ Admin được truy cập trang này.</h2></div>;
  return children;
}
// Trang Đóng góp: khi OFFLINE thì khách (chưa đăng nhập) vẫn vào được để chụp & xếp ảnh vào hàng đợi
function RequireAuthOrOffline({ children }) {
  const { user, ready } = useAuth();
  const loc = useLocation();
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true), down = () => setOnline(false);
    window.addEventListener("online", up); window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  if (!ready) return <div className="page"><Spinner text="Đang tải…" /></div>;
  if (user || !online) return children;
  return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
}
function AdminHome() {
  const [tab, setTab] = useState("review");
  const TABS = [["review", "Duyệt ảnh"], ["species", "Loài"], ["users", "Người dùng"], ["stats", "Thống kê"],
    ["proposals", "Đề xuất loài"], ["models", "Model & Dataset"]];
  return (
    <div className="page wide">
      <h1>Quản trị</h1>
      <div className="tabs">
        {TABS.map(([k, v]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{v}</button>)}
      </div>
      {tab === "review" && <Review />}
      {tab === "species" && <SpeciesAdmin />}
      {tab === "users" && <Users />}
      {tab === "stats" && <Stats />}
      {tab === "proposals" && <Proposals />}
      {tab === "models" && <Models />}
    </div>
  );
}

// Lưu sẵn chi tiết mọi loài vào máy khi có mạng (tối đa 1 lần/ngày) -> offline vẫn xem được Mục lục
const PRECACHE_KEY = "medplant-species-precached-at";
let precaching = false;
async function precacheSpeciesDetails() {
  if (precaching || !navigator.onLine) return;
  try {
    const last = Number(localStorage.getItem(PRECACHE_KEY) || 0);
    if (Date.now() - last < 24 * 3600 * 1000) return;
  } catch { /* localStorage bị chặn -> vẫn lưu */ }
  precaching = true;
  try {
    const { data } = await loadSpecies();
    for (const s of data || []) {
      if (!navigator.onLine) return;            // mất mạng giữa chừng -> lần sau làm tiếp
      await loadSpeciesDetail(s.id).catch(() => {});
    }
    try { localStorage.setItem(PRECACHE_KEY, String(Date.now())); } catch { /* bỏ qua */ }
  } catch { /* không bắt buộc */ } finally {
    precaching = false;
  }
}

function StatusBar() {
  const { user } = useAuth();
  const [online, setOnline] = useState(navigator.onLine);
  const [queued, setQueued] = useState(0);
  const [toast, setToast] = useState("");

  useEffect(() => {
    queueCount().then(setQueued);
    const off = onQueueChange(setQueued);
    const sync = async () => {
      const r = await syncQueue();
      if (r.sent) setToast(`Đã tự động gửi ${r.sent} ảnh từ hàng đợi offline.`);
      if (r.failed.length) setToast(`${r.failed.length} ảnh bị máy chủ từ chối: ${r.failed[0].reason}. Xem ở Của tôi → Hàng đợi offline.`);
    };
    // có mạng -> tải sẵn danh sách loài vào máy để lúc offline vẫn chọn được loài
    loadSpecies().catch(() => {});
    precacheSpeciesDetails();
    const up = () => { setOnline(true); if (user) sync(); loadSpecies().catch(() => {}); precacheSpeciesDetails(); };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    if (user) sync();
    return () => { off(); window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, [user]);

  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(""), 5000); return () => clearTimeout(t); } }, [toast]);

  return (
    <>
      {!online && <div className="offline-bar">Đang offline — Mục lục vẫn xem được, ảnh đóng góp sẽ được lưu chờ gửi (chưa đăng nhập vẫn chụp được, đăng nhập khi có mạng để gửi). Chỉ nhận diện được khi đã tải model offline</div>}
      {queued > 0 && online && user && <div className="queue-bar">{queued} ảnh đang chờ gửi…</div>}
      {queued > 0 && online && !user && (
        <div className="queue-bar">
          Có {queued} ảnh chụp lúc offline đang chờ gửi —{" "}
          <NavLink to="/login" state={{ from: "/contribute" }}><b>đăng nhập để gửi</b></NavLink>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </>
  );
}

function Nav() {
  const { user, isAdmin, logout } = useAuth();
  return (
    <>
      <header className="site-header">
        <div className="utility">
          <div className="wrap">
            <span>{BRAND.school}</span>
            <span className="utility-faculty">{BRAND.faculty}</span>
          </div>
        </div>
        <div className="brandbar wrap">
          <NavLink to="/" className="brand-logo" aria-label="Trang chủ">
            <BrandLogo size={52} />
          </NavLink>
          <NavLink to="/" className="brand-text">
            <b>{BRAND.app}</b>
            <small>{BRAND.tagline}</small>
          </NavLink>
          <div className="user">
            {user ? (
              <>
                <span className="user-name">{user.username}</span>
                <button className="btn small ghost" onClick={logout}>Đăng xuất</button>
              </>
            ) : <NavLink to="/login" className="btn small">Đăng nhập</NavLink>}
          </div>
        </div>
      </header>
      <nav className="mainnav">
        <div className="wrap">
          <NavLink to="/" end>Nhận diện</NavLink>
          <NavLink to="/contribute">Đóng góp</NavLink>
          <NavLink to="/catalog">Mục lục</NavLink>
          {user && <NavLink to="/me">Của tôi</NavLink>}
          {isAdmin && <NavLink to="/admin">Quản trị</NavLink>}
        </div>
      </nav>
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Nav />
        <StatusBar />
        <main>
          <Routes>
            <Route path="/" element={<Recognize />} />
            <Route path="/catalog" element={<Catalog />} />
            <Route path="/catalog/:id" element={<SpeciesDetail />} />
            <Route path="/contribute" element={<RequireAuthOrOffline><Contribute /></RequireAuthOrOffline>} />
            <Route path="/me" element={<RequireAuth><Mine /></RequireAuth>} />
            <Route path="/me/history/:id" element={<RequireAuth><HistoryDetail /></RequireAuth>} />
            <Route path="/admin" element={<RequireAuth admin><AdminHome /></RequireAuth>} />
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            <Route path="/forgot-password" element={<Forgot />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
        <SiteFooter />
      </BrowserRouter>
    </AuthProvider>
  );
}