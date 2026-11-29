import { createContext, useContext, useEffect, useState, useCallback } from "react";
import { api, formatApiError, SESSION_EXPIRED_EVENT } from "@/lib/api";

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null); // null = loading; false = no user; object = user
  const [error, setError] = useState("");
  const [sessionExpired, setSessionExpired] = useState(false);

  const fetchMe = useCallback(async () => {
    try {
      const { data } = await api.get("/auth/me");
      setUser(data);
    } catch {
      setUser(false);
    }
  }, []);

  useEffect(() => {
    fetchMe();
  }, [fetchMe]);

  useEffect(() => {
    const onSessionExpired = () => {
      setSessionExpired(true);
      setUser(false);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
  }, []);

  const login = async (email, password) => {
    setError("");
    try {
      const { data } = await api.post("/auth/login", { email, password });
      // Double authentification (27/11/2026) - le mot de passe est bon mais le compte a
      // la 2FA activée : pas de session encore, Login.jsx doit demander le code TOTP et
      // appeler verifyTwoFaLogin ci-dessous avec ce jeton temporaire (5 min).
      if (data.needs_2fa) return { needs2fa: true, pendingToken: data.pending_token };
      if (data.token) localStorage.setItem("tdl_token", data.token);
      setSessionExpired(false);
      setUser(data.user);
      return data.user;
    } catch (e) {
      const msg = formatApiError(e.response?.data?.detail) || "Erreur de connexion";
      setError(msg);
      throw new Error(msg);
    }
  };

  const verifyTwoFaLogin = async (pendingToken, code) => {
    setError("");
    try {
      const { data } = await api.post("/auth/2fa/verify-login", { pending_token: pendingToken, code });
      if (data.token) localStorage.setItem("tdl_token", data.token);
      setSessionExpired(false);
      setUser(data.user);
      return data.user;
    } catch (e) {
      const msg = formatApiError(e.response?.data?.detail) || "Code incorrect";
      setError(msg);
      throw new Error(msg);
    }
  };

  const register = async (payload) => {
    setError("");
    try {
      const { data } = await api.post("/auth/register", payload);
      if (data.token) localStorage.setItem("tdl_token", data.token);
      setSessionExpired(false);
      setUser(data.user);
      return data.user;
    } catch (e) {
      const msg = formatApiError(e.response?.data?.detail) || "Erreur d'inscription";
      setError(msg);
      throw new Error(msg);
    }
  };

  const logout = async () => {
    try {
      await api.post("/auth/logout");
    } catch {}
    localStorage.removeItem("tdl_token");
    setUser(false);
  };

  return (
    <AuthContext.Provider value={{ user, error, sessionExpired, login, verifyTwoFaLogin, register, logout, refresh: fetchMe }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
