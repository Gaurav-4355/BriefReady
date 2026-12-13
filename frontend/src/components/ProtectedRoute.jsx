import { useAuth } from "../context/AuthContext.jsx";
import GoogleSignInButton from "./GoogleSignInButton.jsx";
import SetupStatusPanel from "./SetupStatusPanel.jsx";

export default function ProtectedRoute({ children, onBackToAnonymous }) {
  const {
    user,
    authLoading,
    googleClientId,
    demoLoginEnabled,
    workspaceEnabled,
    signInDemo,
    authError,
  } = useAuth();
  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:5173";

  if (!workspaceEnabled) {
    return (
      <section className="panel protected-gate" aria-live="polite">
        <h2>Workspaces disabled</h2>
        <p className="panel-hint">
          <code>FEATURE_WORKSPACE</code> is disabled on this server. The anonymous BriefReady analyzer remains available.
        </p>
        {onBackToAnonymous && (
          <button type="button" className="btn btn-secondary" onClick={onBackToAnonymous}>
            Back to anonymous BriefReady
          </button>
        )}
      </section>
    );
  }

  if (authLoading) {
    return (
      <section className="panel protected-gate" aria-live="polite">
        <h2>Checking your session...</h2>
        <progress aria-label="Loading session" />
      </section>
    );
  }

  if (!user) {
    return (
      <section className="panel protected-gate" aria-labelledby="auth-gate-heading">
        <h2 id="auth-gate-heading">Sign in to open Workspaces &amp; Boards</h2>
        <p className="panel-hint">
          The anonymous brief analyzer stays open without sign-in.
        </p>

        {authError && (
          <div className="alert-banner alert-error" role="alert">
            {authError}
          </div>
        )}

        {googleClientId && <GoogleSignInButton />}

        {demoLoginEnabled && (
          <div className="demo-gate-note" role="note">
            <strong>Demo workspace:</strong> sample data, resets on restart.
          </div>
        )}

        <div className="action-row">
          {demoLoginEnabled && (
            <>
              <button
                type="button"
                className="btn btn-violet"
                onClick={() => signInDemo("admin")}
              >
                Demo as Admin
              </button>
              <button
                type="button"
                className="btn btn-teal"
                onClick={() => signInDemo("member")}
              >
                Demo as Member
              </button>
            </>
          )}
          {onBackToAnonymous && (
            <button type="button" className="btn btn-ghost" onClick={onBackToAnonymous}>
              Back to anonymous BriefReady
            </button>
          )}
        </div>

        {googleClientId && (
          <details className="oauth-troubleshoot">
            <summary>Google Sign-In troubleshooting tips</summary>
            <ul>
              <li>
                <strong>origin_mismatch:</strong> Add <code>{origin}</code> to Authorized JavaScript origins in Google Cloud Console.
              </li>
              <li>
                <strong>Access blocked / test user error:</strong> Add your Google account email under OAuth consent screen → Test users.
              </li>
              <li>
                <strong>Ad-blocker / blocked script:</strong> Allow <code>https://accounts.google.com/gsi/client</code>.
              </li>
            </ul>
          </details>
        )}

        <SetupStatusPanel />
      </section>
    );
  }

  return children;
}
