import { useEffect, useState } from "react";
import { fetchSetupStatus } from "../api.js";
import { useAuth } from "../context/AuthContext.jsx";

export default function SetupStatusPanel() {
  const { googleClientId, gsiLoaded, backendReachable, debugSetup } = useAuth();
  const [statusData, setStatusData] = useState(null);
  const [cookieOk, setCookieOk] = useState(false);
  const [copiedOrigin, setCopiedOrigin] = useState(false);

  const shouldShow = !import.meta.env.PROD || debugSetup;

  useEffect(() => {
    if (!shouldShow) return;

    let active = true;
    try {
      document.cookie = "br_cookie_probe=1; SameSite=Lax; Path=/";
    } catch {
      // ignore
    }

    fetchSetupStatus()
      .then((res) => {
        if (!active) return;
        setStatusData(res);
        setCookieOk(Boolean(res?.cookie_echoed));
      })
      .catch(() => {
        if (!active) return;
        setStatusData(null);
      })
      .finally(() => {
        try {
          document.cookie = "br_cookie_probe=; Max-Age=0; SameSite=Lax; Path=/";
        } catch {
          // ignore
        }
      });

    return () => {
      active = false;
    };
  }, [shouldShow, googleClientId]);

  if (!shouldShow) return null;

  const currentOrigin = typeof window !== "undefined" ? window.location.origin : "http://localhost:5173";
  const checks = [
    {
      label: "Client ID configured",
      ok: Boolean(googleClientId || statusData?.client_id_configured),
    },
    {
      label: "Google script loaded",
      ok: Boolean(gsiLoaded),
      detail: googleClientId ? (gsiLoaded ? "Loaded" : "Blocked or loading") : "Waiting for Client ID",
    },
    {
      label: "Backend reachable",
      ok: Boolean(statusData?.backend_reachable ?? backendReachable),
    },
    {
      label: "Database reachable",
      ok: Boolean(statusData?.database_reachable),
    },
    {
      label: "Cookie working",
      ok: Boolean(cookieOk),
    },
  ];

  const handleCopyOrigin = async () => {
    try {
      await navigator.clipboard.writeText(currentOrigin);
      setCopiedOrigin(true);
      setTimeout(() => setCopiedOrigin(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <details className="setup-status-panel" open={!googleClientId}>
      <summary className="setup-status-summary">
        Setup status (dev diagnostics — zero secrets)
      </summary>
      <ul className="setup-checks-list">
        {checks.map((item) => (
          <li key={item.label} className={`setup-check-row ${item.ok ? "check-ok" : "check-fail"}`}>
            <span className="check-dot" aria-hidden="true">
              {item.ok ? "●" : "●"}
            </span>
            <span>
              <strong>{item.label}:</strong> {item.detail || (item.ok ? "OK" : "Not ready")}
            </span>
          </li>
        ))}
      </ul>
      <div className="origin-copy-row">
        <span>
          Origin for Google Console: <code>{currentOrigin}</code>
        </span>
        <button type="button" className="btn btn-small btn-ghost" onClick={handleCopyOrigin}>
          {copiedOrigin ? "Copied origin" : "Copy origin"}
        </button>
      </div>
    </details>
  );
}
