// Supabase Edge Function: admin-users
// Lets the Super Admin create, activate, deactivate and manage user accounts.
// Runs on Supabase's servers with the secret service-role key, which never
// reaches the browser. Every request is checked: the caller must be logged in
// AND be the active Super Admin, otherwise it is refused.
//
// Deploy: Supabase → Edge Functions → Deploy a new function → Via Editor,
// name it exactly  admin-users , paste this file, Deploy.
// Then open the function's Details and turn OFF "Verify JWT"
// (this function checks the login itself, below).

import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const BAN_FOREVER = "876000h"; // ~100 years: a deactivated user cannot log in
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  // ---- 1. Who is calling? Must be the active Super Admin.
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Not signed in." }, 401);

  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !userData?.user) return json({ error: "Your session has expired. Sign in again." }, 401);
  const caller = userData.user;

  const { data: callerProfile } = await admin
    .from("profiles")
    .select("role, is_active")
    .eq("id", caller.id)
    .maybeSingle();
  if (!callerProfile || callerProfile.role !== "super_admin" || !callerProfile.is_active) {
    return json({ error: "Only the admin can manage user accounts." }, 403);
  }

  // ---- 2. Do the requested action
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid request." }, 400);
  }
  const action = String(body.action || "");

  // Target must be an existing REGULAR user (the admin account itself is protected)
  const loadTarget = async (id: unknown) => {
    if (typeof id !== "string" || !id) return { error: "Missing user." };
    const { data } = await admin.from("profiles").select("id, role").eq("id", id).maybeSingle();
    if (!data) return { error: "User not found." };
    if (data.role !== "user") return { error: "The admin account can't be changed here." };
    return { id: data.id as string };
  };

  try {
    if (action === "create") {
      const fullName = String(body.full_name || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const isActive = body.is_active !== false;

      if (!fullName) return json({ error: "Enter the user's name." }, 400);
      if (!EMAIL_RE.test(email)) return json({ error: "Enter a valid email address." }, 400);
      if (password.length < 6) return json({ error: "Password must be at least 6 characters." }, 400);

      const { data: created, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
        ...(isActive ? {} : { ban_duration: BAN_FOREVER }),
      });
      if (error) {
        const msg = /already|registered|exists/i.test(error.message)
          ? "An account with this email already exists."
          : error.message;
        return json({ error: msg }, 400);
      }

      // The database gave the new login an inactive 'user' profile; fill it in.
      const { error: pErr } = await admin
        .from("profiles")
        .update({
          full_name: fullName,
          role: "user",
          is_active: isActive,
          created_by: caller.id,
          updated_at: new Date().toISOString(),
        })
        .eq("id", created.user.id);
      if (pErr) return json({ error: "Account created, but saving its details failed: " + pErr.message }, 500);

      return json({ ok: true, id: created.user.id });
    }

    if (action === "set_active") {
      const t = await loadTarget(body.id);
      if (t.error) return json({ error: t.error }, 400);
      const isActive = body.is_active === true;

      const { error } = await admin.auth.admin.updateUserById(t.id!, {
        ban_duration: isActive ? "none" : BAN_FOREVER,
      });
      if (error) return json({ error: error.message }, 400);

      const { error: pErr } = await admin
        .from("profiles")
        .update({ is_active: isActive, updated_at: new Date().toISOString() })
        .eq("id", t.id!);
      if (pErr) return json({ error: pErr.message }, 500);
      return json({ ok: true });
    }

    if (action === "update") {
      const t = await loadTarget(body.id);
      if (t.error) return json({ error: t.error }, 400);
      const fullName = String(body.full_name || "").trim();
      if (!fullName) return json({ error: "Enter the user's name." }, 400);

      await admin.auth.admin.updateUserById(t.id!, { user_metadata: { full_name: fullName } });
      const { error } = await admin
        .from("profiles")
        .update({ full_name: fullName, updated_at: new Date().toISOString() })
        .eq("id", t.id!);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }

    if (action === "reset_password") {
      const t = await loadTarget(body.id);
      if (t.error) return json({ error: t.error }, 400);
      const password = String(body.password || "");
      if (password.length < 6) return json({ error: "Password must be at least 6 characters." }, 400);

      const { error } = await admin.auth.admin.updateUserById(t.id!, { password });
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }

    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    return json({ error: (e as Error).message || "Something went wrong." }, 500);
  }
});
