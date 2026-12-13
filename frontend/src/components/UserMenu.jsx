import { useAuth } from "../context/AuthContext.jsx";

export default function UserMenu({ onOpenWorkspace, onOpenBrief }) {
  const {
    user,
    demoLoginEnabled,
    activeWorkspace,
    switchDemoRole,
    logout,
    logoutAll,
  } = useAuth();
  if (!user) return null;

  const initials = (user.name || user.email || "U")
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("");

  const effectiveRole = activeWorkspace?.my_role || user.demo_role || null;
  const nextDemoRole = effectiveRole === "member" ? "admin" : "member";

  return (
    <div className="user-menu" aria-label="Signed in user menu">
      <div className="user-chip">
        {user.avatar_url ? (
          <img src={user.avatar_url} alt="" className="user-avatar" />
        ) : (
          <span className="user-avatar-fallback" aria-hidden="true">
            {initials}
          </span>
        )}
        <div className="user-meta">
          <span className="user-name">
            {user.name}
            {effectiveRole && (
              <span className={`role-badge role-${effectiveRole}`}>
                {effectiveRole === "admin" ? "Admin" : "Member"}
              </span>
            )}
            {user.is_demo && <span className="demo-pill">DEMO</span>}
          </span>
          <span className="user-email">
            {activeWorkspace?.name ? `${activeWorkspace.name} · ${user.email}` : user.email}
          </span>
        </div>
      </div>

      {user.is_demo && demoLoginEnabled && (
        <button
          type="button"
          className="btn btn-small btn-secondary"
          onClick={() => switchDemoRole(nextDemoRole)}
          title="Switch between Demo Admin and Demo Member sessions"
        >
          Switch demo role ({nextDemoRole === "admin" ? "Admin" : "Member"})
        </button>
      )}

      {onOpenWorkspace && (
        <button type="button" className="btn btn-small btn-violet" onClick={onOpenWorkspace}>
          Workspaces
        </button>
      )}
      {onOpenBrief && (
        <button type="button" className="btn btn-small btn-secondary" onClick={onOpenBrief}>
          Brief Tool
        </button>
      )}
      <button type="button" className="btn btn-small btn-ghost" onClick={logout}>
        Logout
      </button>
      <button
        type="button"
        className="btn btn-small btn-ghost"
        onClick={logoutAll}
        title="Sign out from all browsers"
      >
        Logout all
      </button>
    </div>
  );
}
