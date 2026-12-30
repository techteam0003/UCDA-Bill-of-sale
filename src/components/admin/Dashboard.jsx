import { useEffect, useMemo, useState } from "react";
import {
  listBills,
  countBills,
  countActiveUsers,
  billCountsByUser,
  listProfiles,
  getBillPdfUrl,
} from "../../services/db";
import {
  PRESETS,
  getRange,
  currentMonthValue,
  formatBillNo,
  formatMoney,
  formatDateTime,
} from "./periods";

const PAGE_SIZE = 25;

function StatCard({ label, value, sub }) {
  return (
    <div className="stat-card">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value ?? "…"}</span>
      {sub && <span className="stat-sub">{sub}</span>}
    </div>
  );
}

export default function Dashboard({ initialUserId = "" }) {
  // ---- summary cards (always all users, fixed periods)
  const [stats, setStats] = useState({});
  const [profiles, setProfiles] = useState([]);

  // ---- filters
  const [preset, setPreset] = useState("all");
  const [month, setMonth] = useState(currentMonthValue());
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [userId, setUserId] = useState(initialUserId);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);

  // ---- results
  const [rows, setRows] = useState([]);
  const [count, setCount] = useState(0);
  const [perUser, setPerUser] = useState({});
  const [state, setState] = useState({ loading: true, error: "" });

  const range = useMemo(
    () => getRange(preset, { month, from: customFrom, to: customTo }),
    [preset, month, customFrom, customTo]
  );

  // Summary cards + user list
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const t = getRange("today");
        const m = getRange("month");
        const [total, today, thisMonth, activeUsers, profs] = await Promise.all([
          countBills(),
          countBills({ from: t.from, to: t.to }),
          countBills({ from: m.from, to: m.to }),
          countActiveUsers(),
          listProfiles(),
        ]);
        if (cancelled) return;
        setStats({ total, today, thisMonth, activeUsers });
        setProfiles(profs);
      } catch (e) {
        if (!cancelled) setState((s) => ({ ...s, error: e.message }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Search box: wait until typing pauses
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput);
      setPage(0);
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Bills table + per-user breakdown for the chosen period
  useEffect(() => {
    if (range.incomplete) return;
    let cancelled = false;
    (async () => {
      setState({ loading: true, error: "" });
      try {
        const filters = { from: range.from, to: range.to, userId, search };
        const [list, byUser] = await Promise.all([
          listBills({ ...filters, page, pageSize: PAGE_SIZE }),
          billCountsByUser({ from: range.from, to: range.to }),
        ]);
        if (cancelled) return;
        setRows(list.rows);
        setCount(list.count);
        setPerUser(byUser);
        setState({ loading: false, error: "" });
      } catch (e) {
        if (!cancelled) setState({ loading: false, error: e.message });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [range, userId, search, page]);

  const profileById = useMemo(() => Object.fromEntries(profiles.map((p) => [p.id, p])), [profiles]);
  const nameOf = (id, fallbackEmail) => {
    const p = profileById[id];
    return p ? p.full_name || p.email : fallbackEmail || "Unknown";
  };

  const breakdown = useMemo(
    () =>
      Object.entries(perUser)
        .map(([id, n]) => ({ id, n, name: id === "none" ? "Earlier records (no user)" : nameOf(id) }))
        .sort((a, b) => b.n - a.n),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [perUser, profileById]
  );

  const selectedUser = userId ? profileById[userId] : null;

  const pdfName = (b) =>
    `${formatBillNo(b.bill_number)}_${(b.purchaser_name || "Bill").replace(/\s+/g, "_")}.pdf`;

  const openPdf = async (b, download) => {
    if (!b.pdf_path) {
      alert("This record has no saved PDF.");
      return;
    }
    // Open the tab right away so the browser doesn't block it as a pop-up
    const tab = download ? null : window.open("", "_blank");
    try {
      const url = await getBillPdfUrl(b.pdf_path, download ? pdfName(b) : undefined);
      if (download) {
        const a = document.createElement("a");
        a.href = url;
        a.click();
      } else if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        window.location.href = url;
      }
    } catch (e) {
      tab?.close();
      alert(e.message);
    }
  };

  const changeFilter = (fn) => (e) => {
    fn(e.target.value);
    setPage(0);
  };

  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const users = profiles.filter((p) => p.role === "user");

  return (
    <div className="admin-page">
      <div className="admin-head">
        <h2>Dashboard</h2>
        <p className="admin-sub">Every Bill of Sale generated by every user.</p>
      </div>

      <div className="stat-grid">
        <StatCard label="Total Bills of Sale" value={stats.total} sub="All time" />
        <StatCard label="Generated today" value={stats.today} sub={getRange("today").label.replace("Today, ", "")} />
        <StatCard label="Generated this month" value={stats.thisMonth} sub={getRange("month").label.replace("This month, ", "")} />
        <StatCard label="Active users" value={stats.activeUsers} sub="Regular user accounts" />
      </div>

      <div className="section admin-section">
        <div className="filter-bar">
          <div className="filter-presets" role="group" aria-label="Date range">
            {PRESETS.map(([key, label]) => (
              <button
                key={key}
                className={`chip ${preset === key ? "chip-active" : ""}`}
                onClick={() => {
                  setPreset(key);
                  setPage(0);
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="filter-fields">
            {preset === "pickMonth" && (
              <div className="field-row">
                <label className="field-label" htmlFor="f-month">Month</label>
                <input id="f-month" type="month" className="field-input" value={month} onChange={changeFilter(setMonth)} />
              </div>
            )}
            {preset === "custom" && (
              <>
                <div className="field-row">
                  <label className="field-label" htmlFor="f-from">From</label>
                  <input id="f-from" type="date" className="field-input" value={customFrom} onChange={changeFilter(setCustomFrom)} />
                </div>
                <div className="field-row">
                  <label className="field-label" htmlFor="f-to">To</label>
                  <input id="f-to" type="date" className="field-input" value={customTo} onChange={changeFilter(setCustomTo)} />
                </div>
              </>
            )}
            <div className="field-row">
              <label className="field-label" htmlFor="f-user">User</label>
              <select id="f-user" className="field-input" value={userId} onChange={changeFilter(setUserId)}>
                <option value="">All users</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {(p.full_name || p.email) + (p.role === "super_admin" ? " (Admin)" : "")}
                    {!p.is_active ? " — inactive" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-row filter-search">
              <label className="field-label" htmlFor="f-search">Search</label>
              <input
                id="f-search"
                className="field-input"
                placeholder="Bill #, buyer, VIN, stock #, make, model"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>
          </div>
        </div>

        <div className="result-summary">
          <div>
            <span className="result-count">{range.incomplete ? "—" : state.loading ? "…" : count}</span>
            <span className="result-label">
              {" "}Bills of Sale · {range.label}
              {selectedUser ? ` · ${selectedUser.full_name || selectedUser.email}` : ""}
              {search ? ` · matching “${search}”` : ""}
            </span>
          </div>
          {!userId && breakdown.length > 0 && !range.incomplete && (
            <div className="user-breakdown" aria-label="Bills per user in this period">
              {breakdown.map((b) => (
                <button
                  key={b.id}
                  className="breakdown-chip"
                  disabled={b.id === "none"}
                  onClick={() => {
                    setUserId(b.id);
                    setPage(0);
                  }}
                  title="Show only this user's bills"
                >
                  {b.name} <strong>{b.n}</strong>
                </button>
              ))}
            </div>
          )}
        </div>

        {state.error && <div className="form-error">{state.error}</div>}
        {range.incomplete && <p className="field-hint">{range.label} above to see results.</p>}

        {!range.incomplete && !state.loading && !state.error && rows.length === 0 && (
          <p className="empty-note">
            No Bills of Sale for this filter.{" "}
            {users.length === 0 && "Create user accounts on the Users page so your team can start generating bills."}
          </p>
        )}

        {rows.length > 0 && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Bill #</th>
                  <th>Generated</th>
                  <th>Seller</th>
                  <th>Buyer</th>
                  <th>Vehicle</th>
                  <th>VIN</th>
                  <th className="num">Sale amount</th>
                  <th>Generated by</th>
                  <th aria-label="Actions"></th>
                </tr>
              </thead>
              <tbody className={state.loading ? "is-loading" : ""}>
                {rows.map((b) => (
                  <tr key={b.id}>
                    <td className="mono-sm nowrap">{formatBillNo(b.bill_number)}</td>
                    <td className="nowrap">
                      {formatDateTime(b.created_at)}
                      {b.sale_date && <div className="muted">Sale date {b.sale_date}</div>}
                    </td>
                    <td>{b.seller_name || "—"}</td>
                    <td>{b.purchaser_name || "—"}</td>
                    <td>
                      {[b.year, b.make, b.model].filter(Boolean).join(" ") || "—"}
                      {b.stock_number && <div className="muted">Stock {b.stock_number}</div>}
                    </td>
                    <td className="mono-sm">{b.vin || "—"}</td>
                    <td className="num">
                      {formatMoney(b.price)}
                      <div className="muted">Total {formatMoney(b.total)}</div>
                    </td>
                    <td>
                      {nameOf(b.created_by, b.created_by_email)}
                      {b.created_by_email && <div className="muted">{b.created_by_email}</div>}
                    </td>
                    <td className="row-actions">
                      <button className="btn btn-secondary btn-sm" onClick={() => openPdf(b, false)}>
                        View
                      </button>
                      <button className="btn btn-secondary btn-sm" onClick={() => openPdf(b, true)}>
                        Download
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {count > PAGE_SIZE && (
          <div className="pager">
            <button className="btn btn-secondary btn-sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              ← Previous
            </button>
            <span>
              Page {page + 1} of {pages}
            </span>
            <button className="btn btn-secondary btn-sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
              Next →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
