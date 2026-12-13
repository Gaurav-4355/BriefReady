import { useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext.jsx";

export default function GoogleSignInButton({ showUnconfiguredHint = false }) {
  const { googleClientId, signInWithGoogle, setAuthError } = useAuth();
  const containerRef = useRef(null);
  const [gsiReady, setGsiReady] = useState(false);

  useEffect(() => {
    if (!googleClientId) return undefined;

    const initGsi = () => {
      if (!window.google?.accounts?.id || !containerRef.current) return;
      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: async (resp) => {
          if (!resp?.credential) return;
          try {
            await signInWithGoogle(resp.credential);
          } catch (err) {
            setAuthError(err.message || "Google sign-in failed.");
          }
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
    };

    if (window.google?.accounts?.id) {
      initGsi();
      return undefined;
    }

    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener("load", initGsi);
      return () => existing.removeEventListener("load", initGsi);
    }

    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = initGsi;
    document.head.appendChild(script);
    return undefined;
  }, [googleClientId, signInWithGoogle, setAuthError]);

  if (!googleClientId) {
    if (!showUnconfiguredHint) return null;
    return (
      <span
        className="auth-config-hint"
        title="Set GOOGLE_CLIENT_ID in .env to enable Google Sign-In"
      >
        Google Sign-In needs GOOGLE_CLIENT_ID in .env
      </span>
    );
  }

  return (
    <div className="gsi-wrap">
      <div ref={containerRef} aria-label="Sign in with Google" />
      {!gsiReady && <span className="field-hint">Loading Google Sign-In...</span>}
    </div>
  );
}
