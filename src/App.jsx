import { useState, useEffect, useCallback } from "react";
import BillForm from "./components/BillForm";
import Login from "./components/Login";
import Dashboard from "./components/admin/Dashboard";
import Users from "./components/admin/Users";
import { BUILTIN_SELLERS, DEFAULT_SELLER, isBuiltinSeller } from "./config/sellerDefaults";
import {
  loadSellers,
  saveSellers,
  loadSelectedId,
  saveSelectedId,
} from "./services/sellerStore";
import { supabase, isSupabaseConfigured } from "./lib/supabase";
import { getMyProfile, saveBill } from "./services/db";
import "./App.css";

function App() {
  // ---------- existing seller handling (unchanged) ----------
  const [sellers, setSellers] = useState(loadSellers);
  const [selectedId, setSelectedId] = useState(loadSelectedId);

  // ---------- login + role ----------
  // undefined = still checking, null = signed out
  const [session, setSession] = useState(isSupabaseConfigured ? undefined : null);
  const [profile, setProfile] = useState(null);
  const [profileState, setProfileState] = useState({ loading: false, error: "" });
  const [view, setView] = useState("form"); // form | dashboard | users (admin only)
  const [dashUserFilter, setDashUserFilter] = useState("");
  const [loginNotice, setLoginNotice] = useState("");

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      if (!s) setProfile(null); // signed out (or session ended): forget the role
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const userId = session?.user?.id;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    (async () => {
      setProfileState({ loading: true, error: "" });
      try {
        const p = await getMyProfile(userId);
        if (cancelled) return;
        if (!p || !p.is_active) {
          // Inactive or unknown account: no access at all
          setLoginNotice("Your account is not active. Contact your admin.");
          await supabase.auth.signOut();
          return;
        }
        setProfile(p);
        setLoginNotice("");
        setProfileState({ loading: false, error: "" });
      } catch (e) {
        if (!cancelled) setProfileState({ loading: false, error: e.message });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const isAdmin = profile?.role === "super_admin";

  // Regular users only ever get the preconfigured sellers.
  // The admin keeps the existing seller tools (edits stay in the admin's browser).
  const sellerList = isAdmin ? sellers : BUILTIN_SELLERS;
  const seller = sellerList.find((s) => s.id === selectedId) || sellerList[0];

  useEffect(() => saveSelectedId(seller.id), [seller.id]);

  const handleSave = (updated) => {
    if (!isAdmin) return;
    setSellers((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      const next = exists
        ? prev.map((s) => (s.id === updated.id ? updated : s))
        : [...prev, updated];
      saveSellers(next);
      return next;
    });
    setSelectedId(updated.id);
  };

  const handleDelete = (id) => {
    if (!isAdmin || isBuiltinSeller(id)) return;
    setSellers((prev) => {
      const next = prev.filter((s) => s.id !== id);
      saveSellers(next);
      return next;
    });
    setSelectedId(DEFAULT_SELLER.id);
  };

  // Every generated Bill of Sale is recorded with the logged-in user's ID and email
  const handleBillGenerated = useCallback(
    (form, pdfBlob, replacesId) =>
      saveBill({ form, seller, pdfBlob, userId, replacesId }),
    [seller, userId]
  );

  const signOut = async () => {
    await supabase.auth.signOut();
    setProfile(null);
    setView("form");
    setDashUserFilter("");
  };

  const openUserBills = (id) => {
    setDashUserFilter(id);
    setView("dashboard");
  };

  // ---------- render ----------
  let body;
  if (session === undefined || (session && !profile && profileState.loading)) {
    body = <p className="field-hint">Loading…</p>;
  } else if (!session) {
    body = <Login notice={loginNotice} />;
  } else if (profileState.error) {
    body = (
      <div className="form-error">
        {profileState.error}
        <br />
        Has <code>supabase/setup.sql</code> been run in the Supabase SQL Editor?
      </div>
    );
  } else if (!profile) {
    body = <p className="field-hint">Loading…</p>;
  } else if (isAdmin && view === "dashboard") {
    body = <Dashboard initialUserId={dashUserFilter} />;
  } else if (isAdmin && view === "users") {
    body = <Users currentUserId={userId} onViewBills={openUserBills} />;
  } else {
    body = (
      <BillForm
        key={userId}
        seller={seller}
        sellers={sellerList}
        onSelectSeller={setSelectedId}
        onSaveSeller={handleSave}
        onDeleteSeller={handleDelete}
        readOnlySellers={!isAdmin}
        onBillGenerated={handleBillGenerated}
      />
    );
  }

  const wide = isAdmin && view !== "form";

  return (
    <div className="app">
      <header className="app-header">
        <div className={`header-inner ${wide ? "header-wide" : ""}`}>
          <div className="logo">
            <span className="logo-ucda">UCDA</span>
            <span className="logo-text">Wholesale Bill of Sale</span>
          </div>
          {profile ? (
            <nav className="header-nav" aria-label="Main">
              {isAdmin && (
                <>
                  <button
                    className={`nav-btn ${view === "form" ? "nav-active" : ""}`}
                    onClick={() => setView("form")}
                  >
                    Bill Form
                  </button>
                  <button
                    className={`nav-btn ${view === "dashboard" ? "nav-active" : ""}`}
                    onClick={() => {
                      setDashUserFilter("");
                      setView("dashboard");
                    }}
                  >
                    Dashboard
                  </button>
                  <button
                    className={`nav-btn ${view === "users" ? "nav-active" : ""}`}
                    onClick={() => setView("users")}
                  >
                    Users
                  </button>
                </>
              )}
              {!isAdmin && <div className="header-badge">{seller.name}</div>}
              <span className="header-user" title={profile.email}>
                {isAdmin && <span className="role-pill">Admin</span>}
                {profile.full_name || profile.email}
              </span>
              <button className="nav-btn" onClick={signOut}>
                Sign out
              </button>
            </nav>
          ) : null}
        </div>
      </header>
      <main className={`app-main ${wide ? "app-main-wide" : ""}`}>{body}</main>
    </div>
  );
}

export default App;
