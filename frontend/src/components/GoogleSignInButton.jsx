import { useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext.jsx";

function classifyBackendAuthError(rawMessage) {
  const msg = (rawMessage || "").toLowerCase();
  if (msg.includes("wrong audience") || msg.includes("audience")) {
    return {
      code: "token_rejected",
      message: "Backend rejected the Google token: wrong audience. Ensure GOOGLE_CLIENT_ID matches the browser Client ID.",
    };
  }
  if (msg.includes("expired")) {
    return {
      code: "token_rejected",
      message: "Backend rejected the Google token: expired token. Please try signing in again.",
    };
  }
  if (msg.includes("verified")) {
    return {
      code: "token_rejected",
      message: "Backend rejected the Google token: email not verified on Google account.",
    };
  }
  if (msg.includes("issuer")) {
    return {
      code: "token_rejected",
      message: "Backend rejected the Google token: invalid issuer.",
    };
  }
  if (msg.includes("google_client_id") || msg.includes("not configured")) {
    return {
      code: "missing_client_id",
      message: "GOOGLE_CLIENT_ID is missing on the server. Set it in .env and restart the backend.",
    };
  }
  return {
    code: "token_rejected",
    message: rawMessage || "Google token was rejected by the backend.",
  };
}

function classifyGsiClientError(err) {
  const raw = `${err?.type || ""} ${err?.message || ""} ${err?.error || ""}`.toLowerCase();
  const currentOrigin = typeof window !== "undefined" ? window.location.origin : "http://localhost:5173";
  if (raw.includes("origin") || raw.includes("idpiframe_initialization_failed")) {
    return {
      code: "origin_mismatch",
      message: `Google OAuth origin_mismatch: add ${currentOrigin} under "Authorized JavaScript origins" in Google Cloud Console.`,
    };
  }
  if (raw.includes("access_denied") || raw.includes("access_blocked") || raw.includes("test user")) {
    return {
      code: "access_blocked",
      message:
        'Access blocked by Google OAuth consent screen. Add your Google email to "Test users" in Google Cloud Console (Audience/Consent screen).',
    };
  }
  return {
    code: "gsi_error",
    message: err?.message || "Google sign-in popup was closed or blocked by the browser.",
  };
}

export default function GoogleSignInButton({ showUnconfiguredHint = false }) {
  const {
    googleClientId,
    signInWithGoogle,
    setAuthError,
    setAuthErrorCode,
    setGsiLoaded,
  } = useAuth();
  const containerRef = useRef(null);
  const [gsiReady, setGsiReady] = useState(false);
  const [scriptFailed, setScriptFailed] = useState(false);

  useEffect(() => {
    if (!googleClientId) {
      setGsiLoaded(false);
      return undefined;
    }

    setScriptFailed(false);

    const initGsi = () => {
      if (!window.google?.accounts?.id || !containerRef.current) return;
      try {
        window.google.accounts.id.initialize({
          client_id: googleClientId,
          callback: async (resp) => {
            if (!resp?.credential) {
              setAuthErrorCode("token_rejected");
              setAuthError("Google did not return an ID token credential.");
              return;
            }
            try {
              await signInWithGoogle(resp.credential);
            } catch (err) {
              const classified = classifyBackendAuthError(err?.message);
              setAuthErrorCode(classified.code);
              setAuthError(classified.message);
            }
          },
          error_callback: (err) => {
            const classified = classifyGsiClientError(err);
            setAuthErrorCode(classified.code);
            setAuthError(classified.message);
          },
        });
        containerRef.current.innerHTML = "";
        window.google.accounts.id.renderButton(containerRef.current, {
          theme: "outline",
          size: "medium",
          text: "signin_with",
          shape: "pill",
        });
        setGsiReady(true);
        setGsiLoaded(true);
      } catch (err) {
        const classified = classifyGsiClientError(err);
        setAuthErrorCode(classified.code);
        setAuthError(classified.message);
      }
    };

    if (window.google?.accounts?.id) {
      initGsi();
      return undefined;
    }

    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    const onError = () => {
      setScriptFailed(true);
      setGsiLoaded(false);
      setAuthErrorCode("script_blocked");
      setAuthError("Google sign-in could not load, check your network or ad-blocker.");
    };

    if (existing) {
      existing.addEventListener("load", initGsi);
      existing.addEventListener("error", onError);
      return () => {
        existing.removeEventListener("load", initGsi);
        existing.removeEventListener("error", onError);
      };
    }

    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = initGsi;
    script.onerror = onError;
    document.head.appendChild(script);
    return undefined;
  }, [googleClientId, signInWithGoogle, setAuthError, setAuthErrorCode, setGsiLoaded]);

  if (!googleClientId) {
    if (!showUnconfiguredHint) return null;
    return (
      <div className="setup-warning-box" role="note">
        <strong>Google Sign-In not configured on server:</strong> Set{" "}
        <code>GOOGLE_CLIENT_ID</code> in <code>.env</code> and add{" "}
        <code>{typeof window !== "undefined" ? window.location.origin : "http://localhost:5173"}</code>{" "}
        under Authorized JavaScript origins (see <code>docs/GOOGLE_SETUP.md</code>).
      </div>
    );
  }

  if (scriptFailed) {
    return (
      <div className="alert-banner alert-error" role="alert">
        Google sign-in could not load, check your network or ad-blocker.
      </div>
    );
  }

  return (
    <div className="gsi-wrap">
      <div ref={containerRef} aria-label="Sign in with Google" />
      {!gsiReady && <span className="field-hint">Loading Google Sign-In...</span>}
    </div>
  );
}
