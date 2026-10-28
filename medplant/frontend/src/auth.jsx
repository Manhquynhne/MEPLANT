import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, getToken, setToken } from "./api";

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!getToken()) { setReady(true); return; }
    api("/api/auth/me")
      .then(setUser)
      .catch((e) => { if (e.status === 401 || e.status === 403) setToken(null); })
      .finally(() => setReady(true));
  }, []);

  const login = useCallback(async (username, password) => {
    const r = await api("/api/auth/login", { method: "POST", body: { username, password } });
    setToken(r.token);
    setUser(r.user);
    return r.user;
  }, []);

  const register = useCallback(async (data) => {
    const r = await api("/api/auth/register", { method: "POST", body: data });
    setToken(r.token);
    setUser(r.user);
    return r.user;
  }, []);

  const logout = useCallback(() => { setToken(null); setUser(null); }, []);

  return (
    <AuthCtx.Provider value={{ user, ready, login, register, logout, isAdmin: user?.role === "ADMIN" }}>
      {children}
    </AuthCtx.Provider>
  );
}

export const useAuth = () => useContext(AuthCtx);
