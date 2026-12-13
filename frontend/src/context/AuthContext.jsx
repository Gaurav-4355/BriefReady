import { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  checkHealth,
  fetchMe,
  loginDemo,
  loginWithGoogle,
  logout as apiLogout,
  logoutAll as apiLogoutAll,
  setCsrfToken,
} from "../api.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const [googleClientId, setGoogleClientId] = useState(
    import.meta.env.VITE_GOOGLE_CLIENT_ID || ""
  );
  const [demoLoginEnabled, setDemoLoginEnabled] = useState(false);

  const refreshAuth = useCallback(async () => {
    setAuthLoading(true);
    try {
      const [healthData, meData] = await Promise.allSettled([checkHealth(), fetchMe()]);
      if (healthData.status === "fulfilled" && healthData.value) {
        if (!import.meta.env.VITE_GOOGLE_CLIENT_ID && healthData.value.google_client_id) {
          setGoogleClientId(healthData.value.google_client_id);
        }
        setDemoLoginEnabled(Boolean(healthData.value.demo_login));
      }
      if (meData.status === "fulfilled" && meData.value?.user) {
        setUser(meData.value.user);
        setCsrfToken(meData.value.csrf_token || "");
      } else {
        setUser(null);
        setCsrfToken("");
      }
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAuth();
  }, [refreshAuth]);

  const signInWithGoogle = useCallback(async (credential) => {
    setAuthError("");
    const res = await loginWithGoogle(credential);
    setUser(res.user);
    setCsrfToken(res.csrf_token || "");
    return res.user;
  }, []);

  const signInDemo = useCallback(async () => {
    setAuthError("");
    const res = await loginDemo();
    setUser(res.user);
    setCsrfToken(res.csrf_token || "");
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiLogout();
    } finally {
      setUser(null);
      setCsrfToken("");
    }
  }, []);

  const logoutAll = useCallback(async () => {
    try {
      await apiLogoutAll();
    } finally {
      setUser(null);
      setCsrfToken("");
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        setUser,
        authLoading,
        authError,
        setAuthError,
        googleClientId,
        demoLoginEnabled,
        signInWithGoogle,
        signInDemo,
        logout,
        logoutAll,
        refreshAuth,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
