import { useEffect, useState } from "react";
import { checkHealth } from "./api.js";

export default function App() {
  const [apiStatus, setApiStatus] = useState("checking");

  useEffect(() => {
    let active = true;
    checkHealth()
      .then((data) => {
        if (active) {
          setApiStatus(data.status === "ok" ? "connected" : "unexpected");
        }
      })
      .catch(() => {
        if (active) {
          setApiStatus("offline");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="shell">
      <header className="hero-card">
        <span className="badge">BriefReady</span>
        <h1>Turn messy client requests into verified briefs</h1>
        <p className="subtitle">
          Separates Confirmed facts, Unclear wording, and Missing decisions —
          without guessing.
        </p>
        <p className="status-line">
          Backend status: <strong>{apiStatus}</strong>
        </p>
      </header>
    </main>
  );
}
