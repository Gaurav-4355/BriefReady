import { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  checkHealth,
  fetchAuthConfig,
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
  const [authErrorCode, setAuthErrorCode] = useState("");
  const [googleClientId, setGoogleClientId] = useState(
    import.meta.env.VITE_GOOGLE_CLIENT_ID || ""
  );
  const [demoLoginEnabled, setDemoLoginEnabled] = useState(false);
  const [workspaceEnabled, setWorkspaceEnabled] = useState(true);
  const [debugSetup, setDebugSetup] = useState(!import.meta.env.PROD);
  const [backendReachable, setBackendReachable] = useState(false);
  const [gsiLoaded, setGsiLoaded] = useState(false);
  const [activeWorkspace, setActiveWorkspace] = useState(null);

  const refreshAuth = useCallback(async () => {
    setAuthLoading(true);
    try {
      const [configRes, healthRes, meRes] = await Promise.allSettled([
        fetchAuthConfig(),
        checkHealth(),
        fetchMe(),
      ]);

      let cfgResolved = false;
      if (configRes.status === "fulfilled" && configRes.value) {
        const cfg = configRes.value;
        // Single source of truth: backend GOOGLE_CLIENT_ID, with VITE_GOOGLE_CLIENT_ID only as fallback
        if (cfg.google_client_id || cfg.google_client_id === "") {
          setGoogleClientId(cfg.google_client_id || import.meta.env.VITE_GOOGLE_CLIENT_ID || "");
          cfgResolved = true;
        }
        if (typeof cfg.demo_login_enabled === "boolean") {
          setDemoLoginEnabled(cfg.demo_login_enabled);
          cfgResolved = true;
        }
        if (typeof cfg.workspace_enabled === "boolean") {
          setWorkspaceEnabled(cfg.workspace_enabled);
        }
        if (typeof cfg.debug_setup === "boolean") {
          setDebugSetup(cfg.debug_setup);
        }
      }

      if (healthRes.status === "fulfilled" && healthRes.value) {
        setBackendReachable(true);
        if (!cfgResolved) {
          if (!import.meta.env.VITE_GOOGLE_CLIENT_ID && healthRes.value.google_client_id) {
            setGoogleClientId(healthRes.value.google_client_id);
          }
          setDemoLoginEnabled(Boolean(healthRes.value.demo_login));
        }
      } else if (configRes.status === "fulfilled") {
        setBackendReachable(true);
      }

      if (meRes.status === "fulfilled" && meRes.value?.user) {
        setUser(meRes.value.user);
        setCsrfToken(meRes.value.csrf_token || "");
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
    setAuthErrorCode("");
    const res = await loginWithGoogle(credential);
    setUser(res.user);
    setCsrfToken(res.csrf_token || "");
    return res.user;
  }, []);

  const signInDemo = useCallback(async (role = "admin") => {
    setAuthError("");
    setAuthErrorCode("");
    const res = await loginDemo(role);
    setUser(res.user);
    setCsrfToken(res.csrf_token || "");
    return res.user;
  }, []);

  const switchDemoRole = useCallback(
    async (nextRole) => {
      return signInDemo(nextRole);
    },
    [signInDemo]
  );

  const logout = useCallback(async () => {
    try {
      await apiLogout();
    } finally {
      setUser(null);
      setActiveWorkspace(null);
      setCsrfToken("");
    }
  }, []);

  const logoutAll = useCallback(async () => {
    try {
      await apiLogoutAll();
    } finally {
      setUser(null);
      setActiveWorkspace(null);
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
        authErrorCode,
        setAuthErrorCode,
        googleClientId,
        demoLoginEnabled,
        workspaceEnabled,
        debugSetup,
        backendReachable,
        gsiLoaded,
        setGsiLoaded,
        activeWorkspace,
        setActiveWorkspace,
        signInWithGoogle,
        signInDemo,
        switchDemoRole,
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
