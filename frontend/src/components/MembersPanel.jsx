import { useEffect, useState } from "react";
import {
  createInvite,
  listInvites,
  listMembers,
  removeMember,
  updateMemberRole,
  updateMySkills,
} from "../api.js";
import { useAuth } from "../context/AuthContext.jsx";

export default function MembersPanel({ workspace, onWorkspaceReload, mode = "all" }) {
  const { user, refreshAuth } = useAuth();
  const isAdmin = workspace?.my_role === "admin";
  const showMembersAndSkills = mode === "all" || mode === "members";
  const showInvitesSection = mode === "all" || mode === "invites";

  const [members, setMembers] = useState([]);
  const [invites, setInvites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  // Invite form state (admin only)
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [latestInviteLink, setLatestInviteLink] = useState("");
  const [submittingInvite, setSubmittingInvite] = useState(false);

  // Self-declared skill tags state
  const [skillInput, setSkillInput] = useState("");
  const [mySkills, setMySkills] = useState(() => user?.skills || []);
  const [savingSkills, setSavingSkills] = useState(false);

  useEffect(() => {
    setMySkills(Array.isArray(user?.skills) ? user.skills : []);
  }, [user]);

  const loadData = async () => {
    if (!workspace?.id) return;
    setLoading(true);
    setError("");
    try {
      const mData = await listMembers(workspace.id);
      setMembers(Array.isArray(mData) ? mData : []);
      if (isAdmin) {
        const iData = await listInvites(workspace.id);
        setInvites(Array.isArray(iData) ? iData : []);
      } else {
        setInvites([]);
      }
    } catch (err) {
      setError(err.message || "Could not load workspace members.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    setLatestInviteLink("");
    setStatusMessage("");
  }, [workspace?.id, isAdmin]);

  const handleAddSkill = async (e) => {
    e.preventDefault();
    const cleaned = skillInput.trim().slice(0, 40);
    if (!cleaned) return;
    if (mySkills.some((s) => s.toLowerCase() === cleaned.toLowerCase())) {
      setSkillInput("");
      return;
    }
    const next = [...mySkills, cleaned].slice(0, 20);
    setSavingSkills(true);
    setError("");
    try {
      const res = await updateMySkills(next);
      setMySkills(res.skills || next);
      setSkillInput("");
      setStatusMessage("Saved your skill tags.");
      await refreshAuth();
      await loadData();
    } catch (err) {
      setError(err.message || "Could not save skill tags.");
    } finally {
      setSavingSkills(false);
    }
  };

  const handleRemoveSkill = async (tag) => {
    const next = mySkills.filter((s) => s !== tag);
    setSavingSkills(true);
    setError("");
    try {
      const res = await updateMySkills(next);
      setMySkills(res.skills || next);
      setStatusMessage("Updated your skill tags.");
      await refreshAuth();
      await loadData();
    } catch (err) {
      setError(err.message || "Could not update skill tags.");
    } finally {
      setSavingSkills(false);
    }
  };

  const handleCreateInvite = async (e) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setSubmittingInvite(true);
    setError("");
    setStatusMessage("");
    try {
      const created = await createInvite(workspace.id, inviteEmail.trim(), inviteRole);
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const link = `${origin}/invite#${encodeURIComponent(created.invite_token)}`;
      setLatestInviteLink(link);
      setInviteEmail("");
      setStatusMessage(`Invite created for ${created.email}. Expires in 7 days, single use.`);
      await loadData();
    } catch (err) {
      setError(err.message || "Could not create invite.");
    } finally {
      setSubmittingInvite(false);
    }
  };

  const handleCopyInvite = async () => {
    if (!latestInviteLink) return;
    try {
      await navigator.clipboard.writeText(latestInviteLink);
      setStatusMessage("Invite link copied to clipboard.");
    } catch {
      setStatusMessage("Copy failed — copy the link manually from the box.");
    }
  };

  const handleRoleChange = async (memberUserId, nextRole) => {
    setError("");
    setStatusMessage("");
    try {
      await updateMemberRole(workspace.id, memberUserId, nextRole);
      setStatusMessage(`Updated role to ${nextRole}.`);
      await loadData();
      if (onWorkspaceReload) await onWorkspaceReload();
    } catch (err) {
      setError(err.message || "Could not update role.");
    }
  };

  const handleRemoveMember = async (member) => {
    setError("");
    setStatusMessage("");
    try {
      await removeMember(workspace.id, member.user_id);
      setStatusMessage(`Removed ${member.name} from workspace.`);
      await loadData();
      if (onWorkspaceReload) await onWorkspaceReload();
    } catch (err) {
      setError(err.message || "Could not remove member.");
    }
  };

  return (
    <div className="members-layout">
      {error && (
        <div className="alert-banner alert-error" role="alert">
          {error}
        </div>
      )}
      {statusMessage && (
        <div className="alert-banner alert-success" role="status">
          {statusMessage}
        </div>
      )}

      {showMembersAndSkills && (
      <>
      <section className="panel" aria-labelledby="my-skills-heading">
        <div className="panel-head">
          <div>
            <h3 id="my-skills-heading">My self-declared skill tags</h3>
            <p className="panel-hint">
              Add skills you choose to list (for example: React, FastAPI, Figma). Tags are never inferred automatically.
            </p>
          </div>
        </div>
        <form onSubmit={handleAddSkill} className="inline-form">
          <label htmlFor="skill-input" className="sr-only">
            Add skill tag
          </label>
          <input
            id="skill-input"
            type="text"
            className="text-input"
            value={skillInput}
            onChange={(e) => setSkillInput(e.target.value)}
            placeholder="e.g. React, Copywriting, QA"
            maxLength={40}
          />
          <button type="submit" className="btn btn-teal" disabled={savingSkills || !skillInput.trim()}>
            Add skill
          </button>
        </form>
        <div className="chip-row" style={{ marginTop: "0.75rem" }}>
          {mySkills.length === 0 ? (
            <span className="muted-note">No self-declared skills added yet.</span>
          ) : (
            mySkills.map((tag) => (
              <span key={tag} className="skill-chip">
                {tag}
                <button
                  type="button"
                  className="chip-remove"
                  aria-label={`Remove skill ${tag}`}
                  onClick={() => handleRemoveSkill(tag)}
                  disabled={savingSkills}
                >
                  ×
                </button>
              </span>
            ))
          )}
        </div>
      </section>

      <section className="panel" aria-labelledby="members-list-heading">
        <div className="panel-head">
          <h3 id="members-list-heading">Workspace members ({members.length})</h3>
          <span className={`role-badge role-${workspace?.my_role}`}>
            Your role: {workspace?.my_role}
          </span>
        </div>

        {loading ? (
          <p className="muted-note" aria-live="polite">
            Loading members...
          </p>
        ) : (
          <ul className="member-list">
            {members.map((m) => (
              <li key={m.user_id} className="member-row">
                <div className="member-info">
                  <div className="member-name-line">
                    <strong>{m.name}</strong>
                    <span className={`role-badge role-${m.role}`}>{m.role}</span>
                    {m.user_id === user?.id && <span className="self-badge">You</span>}
                  </div>
                  <div className="member-email">{m.email}</div>
                  {m.skills && m.skills.length > 0 && (
                    <div className="chip-row" style={{ marginTop: "0.35rem" }}>
                      {m.skills.map((s) => (
                        <span key={s} className="skill-chip skill-chip-readonly">
                          {s}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {isAdmin && (
                  <div className="member-actions">
                    <label htmlFor={`role-select-${m.user_id}`} className="sr-only">
                      Role for {m.name}
                    </label>
                    <select
                      id={`role-select-${m.user_id}`}
                      className="select-input"
                      value={m.role}
                      onChange={(e) => handleRoleChange(m.user_id, e.target.value)}
                    >
                      <option value="member">member</option>
                      <option value="admin">admin</option>
                    </select>
                    <button
                      type="button"
                      className="btn btn-small btn-danger-outline"
                      onClick={() => handleRemoveMember(m)}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      </>
      )}

      {showInvitesSection && isAdmin && (
        <section className="panel" aria-labelledby="invites-heading">
          <h3 id="invites-heading">Invite teammate (Admin only)</h3>
          <p className="panel-hint">
            Invites are bound to the invited email address, single-use, and expire after 7 days.
          </p>
          <form onSubmit={handleCreateInvite} className="inline-form">
            <label htmlFor="invite-email-input" className="sr-only">
              Teammate email address
            </label>
            <input
              id="invite-email-input"
              type="email"
              className="text-input"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="teammate@example.com"
            />
            <label htmlFor="invite-role-select" className="sr-only">
              Invite role
            </label>
            <select
              id="invite-role-select"
              className="select-input"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value)}
            >
              <option value="member">member</option>
              <option value="admin">admin</option>
            </select>
            <button type="submit" className="btn btn-primary" disabled={submittingInvite}>
              {submittingInvite ? "Creating..." : "Create invite link"}
            </button>
          </form>

          {latestInviteLink && (
            <div className="invite-link-box" role="region" aria-label="Created invite link">
              <label htmlFor="generated-invite-url" className="field-label">
                Share this link with your teammate:
              </label>
              <div className="inline-form">
                <input
                  id="generated-invite-url"
                  type="text"
                  readOnly
                  className="text-input"
                  value={latestInviteLink}
                />
                <button type="button" className="btn btn-secondary" onClick={handleCopyInvite}>
                  Copy link
                </button>
              </div>
            </div>
          )}

          {invites.length > 0 && (
            <div style={{ marginTop: "1rem" }}>
              <h4 className="subhead">Recent invites</h4>
              <ul className="invite-history-list">
                {invites.map((inv) => (
                  <li key={inv.id} className="invite-history-row">
                    <span>
                      <strong>{inv.email}</strong> ({inv.role})
                    </span>
                    <span className="muted-note">
                      {inv.accepted_at ? "Accepted" : "Pending"} · expires{" "}
                      {new Date(inv.expires_at).toLocaleDateString()}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
