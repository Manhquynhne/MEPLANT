import { useEffect, useState } from "react";
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth";
import { BRAND } from "./brand";
import { BrandLogo, SiteFooter } from "./components/Brand";
import { loadSpecies, Spinner } from "./components/common";
import { onQueueChange, queueCount, syncQueue } from "./offline";
import { Forgot, Login, Register, ResetPassword } from "./pages/AuthPages";
import { Catalog, SpeciesDetail } from "./pages/Catalog";
import Contribute from "./pages/Contribute";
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
    const up = () => { setOnline(true); sync(); loadSpecies().catch(() => {}); };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    if (user) sync();
    return () => { off(); window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, [user]);

  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(""), 5000); return () => clearTimeout(t); } }, [toast]);

  return (
    <>
      {!online && <div className="offline-bar">Đang offline — Mục lục vẫn xem được, ảnh đóng góp sẽ được lưu chờ gửi.</div>}
      {queued > 0 && online && <div className="queue-bar">{queued} ảnh đang chờ gửi…</div>}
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
            <Route path="/contribute" element={<RequireAuth><Contribute /></RequireAuth>} />
            <Route path="/me" element={<RequireAuth><Mine /></RequireAuth>} />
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
