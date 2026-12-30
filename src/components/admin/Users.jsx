import { useCallback, useEffect, useState } from "react";
import { listProfiles, billCountsByUser, adminUsers } from "../../services/db";

const EMPTY_NEW = { full_name: "", email: "", password: "", is_active: true };

function PasswordInput({ id, value, onChange }) {
  const [show, setShow] = useState(false);
  return (
    <div className="pass-wrap">
      <input
        id={id}
        className="field-input"
        type={show ? "text" : "password"}
        autoComplete="new-password"
        value={value}
        onChange={onChange}
      />
      <button type="button" className="pass-toggle" onClick={() => setShow((v) => !v)}>
        {show ? "Hide" : "Show"}
      </button>
    </div>
  );
}

// Small dialog for "Edit name" and "Reset password"
function EditDialog({ mode, user, onClose, onDone }) {
  const [value, setValue] = useState(mode === "name" ? user.full_name || "" : "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "name") await adminUsers("update", { id: user.id, full_name: value });
      else await adminUsers("reset_password", { id: user.id, password: value });
      onDone(mode === "name" ? "Name updated." : `New password set for ${user.email}.`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="modal modal-sm" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-header">
          <h3>{mode === "name" ? "Edit name" : "Reset password"}</h3>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="modal-body">
          <p className="field-hint" style={{ marginBottom: 12 }}>{user.email}</p>
          <div className="field-row">
            <label className="field-label" htmlFor="ed-val">
              {mode === "name" ? "User name" : "New password (min. 6 characters)"}
            </label>
            {mode === "name" ? (
              <input id="ed-val" className="field-input" value={value} autoFocus onChange={(e) => setValue(e.target.value)} />
            ) : (
              <PasswordInput id="ed-val" value={value} onChange={(e) => setValue(e.target.value)} />
            )}
          </div>
          {error && <div className="form-error">{error}</div>}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !value.trim()}>
            {busy ? "Saving…" : mode === "name" ? "Save name" : "Set password"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function Users({ currentUserId, onViewBills }) {
  const [users, setUsers] = useState([]);
  const [counts, setCounts] = useState({});
  const [state, setState] = useState({ loading: true, error: "" });
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState("");
  const [dialog, setDialog] = useState(null); // { mode, user }

  const [showCreate, setShowCreate] = useState(false);
  const [draft, setDraft] = useState(EMPTY_NEW);
  const [createState, setCreateState] = useState({ busy: false, error: "" });

  const load = useCallback(async () => {
    try {
      const [profs, c] = await Promise.all([listProfiles(), billCountsByUser()]);
      setUsers(profs);
      setCounts(c);
      setState({ loading: false, error: "" });
    } catch (e) {
      setState({ loading: false, error: e.message });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!cancelled) await load();
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  const flash = (msg) => {
    setNotice(msg);
    setTimeout(() => setNotice(""), 4000);
  };

  const setField = (k) => (e) =>
    setDraft((d) => ({ ...d, [k]: k === "is_active" ? e.target.value === "active" : e.target.value }));

  const createUser = async (e) => {
    e.preventDefault();
    setCreateState({ busy: true, error: "" });
    try {
      await adminUsers("create", draft);
      setCreateState({ busy: false, error: "" });
      flash(`Account created for ${draft.email.trim().toLowerCase()}.`);
      setDraft(EMPTY_NEW);
      setShowCreate(false);
      await load();
    } catch (err) {
      setCreateState({ busy: false, error: err.message });
    }
  };

  const toggleActive = async (u) => {
    const next = !u.is_active;
    if (!next && !window.confirm(`Deactivate ${u.full_name || u.email}? They will be signed out and can't log in until you activate them again.`)) return;
    setBusyId(u.id);
    try {
      await adminUsers("set_active", { id: u.id, is_active: next });
      flash(`${u.full_name || u.email} is now ${next ? "active" : "inactive"}.`);
      await load();
    } catch (err) {
      alert(err.message);
    }
    setBusyId("");
  };

  const admins = users.filter((u) => u.role === "super_admin");
  const regular = users.filter((u) => u.role !== "super_admin");
  const activeCount = regular.filter((u) => u.is_active).length;

  return (
    <div className="admin-page">
      <div className="admin-head admin-head-row">
        <div>
          <h2>Users</h2>
          <p className="admin-sub">
            {regular.length} user account{regular.length === 1 ? "" : "s"} · {activeCount} active.
            Users can only generate new Bills of Sale.
          </p>
        </div>
        {!showCreate && (
          <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
            + Create user
          </button>
        )}
      </div>

      {notice && <div className="save-banner ok">{notice}</div>}

      {showCreate && (
        <form className="section admin-section create-card" onSubmit={createUser} noValidate>
          <h3 className="section-title">Create user account</h3>
          <div className="field-grid">
            <div className="field-row">
              <label className="field-label" htmlFor="nu-name">User name <span className="req">*</span></label>
              <input id="nu-name" className="field-input" value={draft.full_name} onChange={setField("full_name")} autoFocus />
            </div>
            <div className="field-row">
              <label className="field-label" htmlFor="nu-email">Email address <span className="req">*</span></label>
              <input id="nu-email" type="email" className="field-input" autoComplete="off" value={draft.email} onChange={setField("email")} />
            </div>
            <div className="field-row">
              <label className="field-label" htmlFor="nu-pass">Password <span className="req">*</span></label>
              <PasswordInput id="nu-pass" value={draft.password} onChange={setField("password")} />
              <span className="field-hint">At least 6 characters. Share it with the user privately.</span>
            </div>
            <div className="field-row">
              <label className="field-label" htmlFor="nu-status">Account status</label>
              <select id="nu-status" className="field-input" value={draft.is_active ? "active" : "inactive"} onChange={setField("is_active")}>
                <option value="active">Active — can log in now</option>
                <option value="inactive">Inactive — can't log in yet</option>
              </select>
              <span className="field-hint">Role: User (generate Bills of Sale only)</span>
            </div>
          </div>
          {createState.error && <div className="form-error">{createState.error}</div>}
          <div className="section-nav">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setShowCreate(false);
                setDraft(EMPTY_NEW);
                setCreateState({ busy: false, error: "" });
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={createState.busy || !draft.full_name.trim() || !draft.email.trim() || draft.password.length < 6}
            >
              {createState.busy ? "Creating…" : "Create account"}
            </button>
          </div>
        </form>
      )}

      <div className="section admin-section">
        {state.error && <div className="form-error">{state.error}</div>}
        {state.loading && <p className="field-hint">Loading…</p>}

        {!state.loading && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th className="num">Bills</th>
                  <th>Created</th>
                  <th aria-label="Actions"></th>
                </tr>
              </thead>
              <tbody>
                {[...admins, ...regular].map((u) => {
                  const isAdminRow = u.role === "super_admin";
                  return (
                    <tr key={u.id} className={!u.is_active ? "row-inactive" : ""}>
                      <td>
                        {u.full_name || "—"}
                        {u.id === currentUserId && <span className="muted"> (you)</span>}
                      </td>
                      <td>{u.email}</td>
                      <td>{isAdminRow ? <span className="badge badge-admin">Super Admin</span> : "User"}</td>
                      <td>
                        <span className={`badge ${u.is_active ? "badge-on" : "badge-off"}`}>
                          {u.is_active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="num">
                        <button className="link-btn" onClick={() => onViewBills(u.id)} title="Show this user's bills on the Dashboard">
                          {counts[u.id] || 0}
                        </button>
                      </td>
                      <td className="nowrap">{new Date(u.created_at).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" })}</td>
                      <td className="row-actions">
                        {!isAdminRow && (
                          <>
                            <button
                              className={`btn btn-sm ${u.is_active ? "btn-secondary danger-text" : "btn-primary"}`}
                              disabled={busyId === u.id}
                              onClick={() => toggleActive(u)}
                            >
                              {busyId === u.id ? "…" : u.is_active ? "Deactivate" : "Activate"}
                            </button>
                            <button className="btn btn-secondary btn-sm" onClick={() => setDialog({ mode: "password", user: u })}>
                              Reset password
                            </button>
                            <button className="btn btn-secondary btn-sm" onClick={() => setDialog({ mode: "name", user: u })}>
                              Edit name
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {regular.length === 0 && (
              <p className="empty-note">No user accounts yet. Use “+ Create user” to add your first team member.</p>
            )}
          </div>
        )}
      </div>

      {dialog && (
        <EditDialog
          mode={dialog.mode}
          user={dialog.user}
          onClose={() => setDialog(null)}
          onDone={async (msg) => {
            setDialog(null);
            flash(msg);
            await load();
          }}
        />
      )}
    </div>
  );
}
