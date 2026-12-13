import { useEffect, useState } from "react";

export function Button({
  variant = "secondary",
  size = "md",
  className = "",
  type = "button",
  children,
  ...props
}) {
  const variantClass = `btn-${variant}`;
  const sizeClass = size === "sm" ? "btn-small" : "";
  return (
    <button
      type={type}
      className={`btn ${variantClass} ${sizeClass} ${className}`.trim()}
      {...props}
    >
      {children}
    </button>
  );
}

export function Card({ className = "", children, ...props }) {
  return (
    <div className={`ui-card ${className}`.trim()} {...props}>
      {children}
    </div>
  );
}

export function Chip({ tone = "neutral", className = "", children, ...props }) {
  return (
    <span className={`ui-chip ui-chip-${tone} ${className}`.trim()} {...props}>
      {children}
    </span>
  );
}

export function Avatar({ name, src, size = "md" }) {
  const initials = (name || "?")
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");
  if (src) {
    return <img src={src} alt={name || "User avatar"} className={`ui-avatar ui-avatar-${size}`} />;
  }
  return (
    <span className={`ui-avatar ui-avatar-fallback ui-avatar-${size}`} title={name || ""}>
      {initials}
    </span>
  );
}

export function Modal({ open, onClose, title, labelledBy, className = "", children }) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="ui-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`ui-modal ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
      >
        <div className="ui-modal-head">
          <h2 id={labelledBy} className="ui-modal-title">
            {title}
          </h2>
          <button
            type="button"
            className="btn btn-small btn-ghost"
            onClick={onClose}
            aria-label="Close modal"
          >
            ✕
          </button>
        </div>
        <div className="ui-modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Toast({ message, tone = "info", onDismiss }) {
  if (!message) return null;
  return (
    <div className={`ui-toast ui-toast-${tone}`} role="status" aria-live="polite">
      <span>{message}</span>
      {onDismiss && (
        <button
          type="button"
          className="chip-remove"
          aria-label="Dismiss notification"
          onClick={onDismiss}
        >
          ×
        </button>
      )}
    </div>
  );
}

export function Tooltip({ text, children }) {
  return (
    <span className="ui-tooltip-wrap" title={text}>
      {children}
    </span>
  );
}

export function EmptyState({ title, description, action }) {
  return (
    <div className="ui-empty-state">
      <h3>{title}</h3>
      {description && <p className="panel-hint">{description}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ lines = 3 }) {
  return (
    <div className="ui-skeleton-group" aria-hidden="true">
      {Array.from({ length: lines }).map((_, idx) => (
        <div key={idx} className="ui-skeleton-line" />
      ))}
    </div>
  );
}

export function ThemeToggle() {
  const [theme, setTheme] = useState(() => {
    try {
      return window.localStorage.getItem("briefready_theme") || "light";
    } catch {
      return "light";
    }
  });

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-theme", theme);
    }
    try {
      window.localStorage.setItem("briefready_theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const toggle = () => setTheme((prev) => (prev === "dark" ? "light" : "dark"));

  return (
    <button
      type="button"
      className="btn btn-small btn-ghost"
      onClick={toggle}
      aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
    >
      {theme === "dark" ? "☀️ Light" : "🌙 Dark"}
    </button>
  );
}
