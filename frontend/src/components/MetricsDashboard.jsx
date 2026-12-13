import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  buildMetricsCsvUrl,
  fetchProjectMetrics,
  fetchWorkspaceMetrics,
  listProjects,
} from "../api.js";
import { Button, Chip, EmptyState, Skeleton } from "./ui/UiPrimitives.jsx";

export default function MetricsDashboard({ workspace, initialProjectId = "" }) {
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState(initialProjectId || "");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!workspace?.id) return;
    listProjects(workspace.id)
      .then((rows) => {
        setProjects(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {});
  }, [workspace?.id]);

  const loadMetrics = async () => {
    if (!workspace?.id) return;
    setLoading(true);
    setError("");
    try {
      const res = projectId
        ? await fetchProjectMetrics(projectId, startDate, endDate)
        : await fetchWorkspaceMetrics(workspace.id, startDate, endDate);
      setData(res);
    } catch (err) {
      setError(err.message || "Could not load recorded activity metrics.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMetrics();
  }, [workspace?.id, projectId, startDate, endDate]);

  const csvUrl = workspace?.id
    ? buildMetricsCsvUrl({
        workspaceId: workspace.id,
        projectId,
        start: startDate,
        end: endDate,
      })
    : "#";

  const totals = data?.team_totals;
  const membersDetail = data?.members_detail || [];
  const overTime = data?.completed_over_time || [];
  const burndown = data?.burndown || [];

  const mergedTimeline = overTime.map((row, idx) => ({
    date: row.date,
    completed_count: row.completed_count,
    completed_weight: row.completed_weight,
    remaining_weight: burndown[idx]?.remaining_weight ?? 0,
  }));

  return (
    <div className="metrics-dashboard">
      <div className="alert-banner alert-disclaimer" role="note">
        <strong>Recorded Data Notice:</strong>{" "}
        {data?.disclaimer ||
          "These numbers come only from recorded activity. Task sizes differ, so this is not a judgement of anyone's performance."}
      </div>

      <section className="panel metrics-controls" aria-label="Dashboard filters">
        <div className="board-toolbar">
          <div className="toolbar-filters">
            <div>
              <label htmlFor="metrics-scope-select" className="field-label">
                Scope
              </label>
              <select
                id="metrics-scope-select"
                className="select-input"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                <option value="">All projects in {workspace?.name}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="metrics-start-date" className="field-label">
                From
              </label>
              <input
                id="metrics-start-date"
                type="date"
                className="text-input"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>

            <div>
              <label htmlFor="metrics-end-date" className="field-label">
                To
              </label>
              <input
                id="metrics-end-date"
                type="date"
                className="text-input"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>

            {(startDate || endDate) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setStartDate("");
                  setEndDate("");
                }}
              >
                Clear dates
              </Button>
            )}
          </div>

          <div className="toolbar-right">
            {data?.visibility && (
              <Chip tone={data.visibility === "all" ? "teal" : "amber"}>
                Visibility: {data.visibility === "all" ? "All members" : "Your detail + team totals"}
              </Chip>
            )}
            <a className="btn btn-secondary btn-small" href={csvUrl} download>
              Export CSV
            </a>
          </div>
        </div>
      </section>

      {error && (
        <div className="alert-banner alert-error" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <section className="panel">
          <Skeleton lines={5} />
        </section>
      ) : !totals || totals.total_tasks === 0 ? (
        <section className="panel">
          <EmptyState
            title="No recorded task activity yet"
            description="Once cards are approved on the board and worked on, recorded progress, cycle time, and logged minutes will appear here."
          />
        </section>
      ) : (
        <>
          <section className="panel" aria-label="Progress and team summary">
            <div className="progress-head">
              <div>
                <h3 style={{ margin: 0 }}>Project weight progress</h3>
                <p className="muted-note" style={{ margin: "0.2rem 0 0" }}>
                  {totals.done_weight} of {totals.total_weight} recorded task weight done ({totals.progress_pct}%)
                </p>
              </div>
              <Chip tone="green">{totals.progress_pct}% done</Chip>
            </div>
            <div
              className="metrics-progress-track"
              role="progressbar"
              aria-valuenow={totals.progress_pct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Project weight completion"
            >
              <div
                className="metrics-progress-fill"
                style={{ width: `${Math.min(100, totals.progress_pct)}%` }}
              />
            </div>

            <div className="kpi-grid">
              <div className="kpi-card">
                <span className="kpi-label">Completed tasks</span>
                <strong className="kpi-value">{totals.completed_count}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Open workload</span>
                <strong className="kpi-value">{totals.open_tasks}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Overdue tasks</span>
                <strong className="kpi-value kpi-overdue">{totals.overdue_tasks}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">On-time rate</span>
                <strong className="kpi-value">
                  {totals.on_time_rate !== null ? `${totals.on_time_rate}%` : "N/A"}
                </strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Avg cycle time</span>
                <strong className="kpi-value">
                  {totals.avg_cycle_hours !== null ? `${totals.avg_cycle_hours}h` : "N/A"}
                </strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Time logged</span>
                <strong className="kpi-value">{totals.time_logged_minutes} min</strong>
              </div>
            </div>
          </section>

          <div className="charts-grid">
            <section className="panel chart-panel" aria-label="Open workload and completed weight chart">
              <h3>Workload &amp; Completed Tasks per Member</h3>
              <div style={{ width: "100%", height: 240 }}>
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={membersDetail}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="open_tasks" name="Open tasks" fill="#7c5cff" />
                    <Bar dataKey="completed_count" name="Completed count" fill="#22c55e" />
                    <Bar dataKey="completed_weight" name="Completed weight" fill="#14b8a6" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="table-scroll">
                <table className="data-table" aria-label="Member workload and completion table">
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Open tasks</th>
                      <th>Completed count</th>
                      <th>Completed weight</th>
                    </tr>
                  </thead>
                  <tbody>
                    {membersDetail.map((row) => (
                      <tr key={row.user_id}>
                        <td>{row.name}</td>
                        <td>{row.open_tasks}</td>
                        <td>{row.completed_count}</td>
                        <td>{row.completed_weight}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="panel chart-panel" aria-label="Time logged per member chart">
              <h3>Recorded Time Logged per Member (minutes)</h3>
              <div style={{ width: "100%", height: 240 }}>
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={membersDetail}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="time_logged_minutes" name="Minutes logged" fill="#ff6b5b" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="table-scroll">
                <table className="data-table" aria-label="Member time logged table">
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Minutes logged</th>
                    </tr>
                  </thead>
                  <tbody>
                    {membersDetail.map((row) => (
                      <tr key={row.user_id}>
                        <td>{row.name}</td>
                        <td>{row.time_logged_minutes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <section className="panel chart-panel" aria-label="Completed over time and burndown chart">
            <h3>Completed Tasks &amp; Remaining Weight Burndown</h3>
            <div style={{ width: "100%", height: 250 }}>
              <ResponsiveContainer width="100%" height={250}>
                <LineChart data={mergedTimeline}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Legend />
                  <Line
                    type="monotone"
                    dataKey="completed_count"
                    name="Completed tasks"
                    stroke="#22c55e"
                    strokeWidth={2}
                  />
                  <Line
                    type="monotone"
                    dataKey="remaining_weight"
                    name="Remaining weight"
                    stroke="#ffb020"
                    strokeWidth={2}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="table-scroll">
              <table className="data-table" aria-label="Completion and burndown table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Completed tasks</th>
                    <th>Completed weight</th>
                    <th>Remaining weight</th>
                  </tr>
                </thead>
                <tbody>
                  {mergedTimeline.map((row) => (
                    <tr key={row.date}>
                      <td>{row.date}</td>
                      <td>{row.completed_count}</td>
                      <td>{row.completed_weight}</td>
                      <td>{row.remaining_weight}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
