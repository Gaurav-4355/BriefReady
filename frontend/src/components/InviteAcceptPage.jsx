import { useEffect, useState } from "react";
import { acceptInvite } from "../api.js";
import { useAuth } from "../context/AuthContext.jsx";

function extractTokenFromHash() {
  if (typeof window === "undefined") return "";
  const raw = window.location.hash.replace(/^#/, "").trim();
  if (!raw) return "";
  if (raw.startsWith("token=")) {
    return decodeURIComponent(raw.slice("token=".length));
  }
  return decodeURIComponent(raw);
}

export default function InviteAcceptPage({ onAccepted, onCancel }) {
  const { user } = useAuth();
  const [token, setToken] = useState(extractTokenFromHash);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [acceptedWs, setAcceptedWs] = useState(null);

  useEffect(() => {
    const onHashChange = () => setToken(extractTokenFromHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const handleAccept = async (e) => {
    e.preventDefault();
    if (!token.trim()) {
      setError("Paste an invite token or open the full invite link.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const ws = await acceptInvite(token.trim());
      setAcceptedWs(ws);
      if (onAccepted) onAccepted(ws);
    } catch (err) {
      setError(err.message || "Could not accept invite.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="panel invite-accept-card" aria-labelledby="invite-accept-heading">
      <h2 id="invite-accept-heading">Accept workspace invite</h2>
      <p className="panel-hint">
        Signed in as <strong>{user?.email}</strong>. The email address on your account must match the invited email.
      </p>

      {error && (
        <div className="alert-banner alert-error" role="alert">
          {error}
        </div>
      )}

      {acceptedWs ? (
        <div className="alert-banner alert-success" role="status">
          Joined <strong>{acceptedWs.name}</strong> as <strong>{acceptedWs.my_role}</strong>.
        </div>
      ) : (
        <form onSubmit={handleAccept} className="stack-form">
          <label htmlFor="invite-token-input" className="field-label">
            Invite token
          </label>
          <input
            id="invite-token-input"
            type="text"
            className="text-input"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Paste invite token"
          />
          <div className="action-row">
            <button type="submit" className="btn btn-primary" disabled={submitting || !token.trim()}>
              {submitting ? "Accepting..." : "Accept invite"}
            </button>
            {onCancel && (
              <button type="button" className="btn btn-secondary" onClick={onCancel}>
                Open Workspaces
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
