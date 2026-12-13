import { useAuth } from "../context/AuthContext.jsx";
import GoogleSignInButton from "./GoogleSignInButton.jsx";

export default function ProtectedRoute({ children, onBackToAnonymous }) {
  const { user, authLoading, demoLoginEnabled, signInDemo, authError } = useAuth();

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
        <h2 id="auth-gate-heading">Sign in to open Workspaces & Boards</h2>
        <p className="panel-hint">
          The anonymous brief analyzer stays open without sign-in. Sign in with Google to collaborate in workspaces.
        </p>
        {authError && (
          <div className="alert-banner alert-error" role="alert">
            {authError}
          </div>
        )}
        <div className="action-row">
          <GoogleSignInButton showUnconfiguredHint />
          {demoLoginEnabled && (
            <button type="button" className="btn btn-teal" onClick={signInDemo}>
              Try demo workspace
            </button>
          )}
          {onBackToAnonymous && (
            <button type="button" className="btn btn-ghost" onClick={onBackToAnonymous}>
              Back to anonymous BriefReady
            </button>
          )}
        </div>
      </section>
    );
  }

  return children;
}
