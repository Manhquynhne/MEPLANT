import { useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { Alert, PasswordInput } from "../components/common";

export function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [f, setF] = useState({ username: "", password: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await login(f.username, f.password);
      nav(loc.state?.from || "/", { replace: true });
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  };
  return (
    <div className="page narrow">
      <h1>Đăng nhập</h1>
      <form className="card form" onSubmit={submit}>
        <Alert>{err}</Alert>
        <input required autoComplete="username" placeholder="Tên đăng nhập hoặc email" value={f.username}
               onChange={(e) => setF({ ...f, username: e.target.value })} />
        <PasswordInput required autoComplete="current-password" placeholder="Mật khẩu" value={f.password}
                       onChange={(e) => setF({ ...f, password: e.target.value })} />
        <button className="btn big" disabled={busy}>Đăng nhập</button>
        <div className="between">
          <Link to="/forgot-password">Quên mật khẩu?</Link>
          <Link to="/register">Tạo tài khoản</Link>
        </div>
      </form>
    </div>
  );
}

export function Register() {
  const { register } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ username: "", email: "", password: "", confirm: "" });
  const [err, setErr] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    if (f.password !== f.confirm) { setErr("Mật khẩu nhập lại không khớp"); return; }
    try {
      await register({ username: f.username, email: f.email, password: f.password });
      nav("/", { replace: true });
    } catch (e2) { setErr(e2.message); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="page narrow">
      <h1>Tạo tài khoản</h1>
      <form className="card form" onSubmit={submit}>
        <Alert>{err}</Alert>
        <input required minLength={3} pattern="[A-Za-z0-9_.]+" title="Chỉ chữ không dấu, số, _ và ."
               placeholder="Tên đăng nhập" value={f.username} onChange={set("username")} />
        <input required type="email" placeholder="Email" value={f.email} onChange={set("email")} />
        <PasswordInput required minLength={6} autoComplete="new-password" placeholder="Mật khẩu (≥ 6 ký tự)"
                       value={f.password} onChange={set("password")} />
        <PasswordInput required autoComplete="new-password" placeholder="Nhập lại mật khẩu"
                       value={f.confirm} onChange={set("confirm")} />
        {f.confirm && (
          <div className={`small ${f.confirm === f.password ? "match-ok" : "danger"}`}>
            {f.confirm === f.password ? "✓ Mật khẩu khớp" : "✗ Mật khẩu nhập lại chưa khớp"}
          </div>
        )}
        <button className="btn big">Đăng ký</button>
        <Link to="/login">Đã có tài khoản? Đăng nhập</Link>
      </form>
    </div>
  );
}

export function Forgot() {
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    try {
      const r = await api("/api/auth/forgot-password", { method: "POST", body: { email } });
      setMsg(r.message);
    } catch (e2) { setErr(e2.message); }
  };
  return (
    <div className="page narrow">
      <h1>Quên mật khẩu</h1>
      <form className="card form" onSubmit={submit}>
        <Alert>{err}</Alert>
        <Alert type="success">{msg}</Alert>
        <input required type="email" placeholder="Email đã đăng ký" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button className="btn big">Gửi link đặt lại</button>
      </form>
    </div>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/auth/reset-password", { method: "POST", body: { token: params.get("token"), password: pw } });
      nav("/login");
    } catch (e2) { setErr(e2.message); }
  };
  return (
    <div className="page narrow">
      <h1>Đặt mật khẩu mới</h1>
      <form className="card form" onSubmit={submit}>
        <Alert>{err}</Alert>
        <PasswordInput required minLength={6} autoComplete="new-password" placeholder="Mật khẩu mới"
                       value={pw} onChange={(e) => setPw(e.target.value)} />
        <button className="btn big">Lưu mật khẩu</button>
      </form>
    </div>
  );
}
