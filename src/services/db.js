// All database / file-storage calls.
// Permissions are enforced by the database (see supabase/setup.sql), not here:
// a regular user's request for bills simply returns nothing.
import { supabase } from "../lib/supabase";

const fail = (error, what) => {
  if (error) throw new Error(`${what}: ${error.message}`);
};

// ---------------------------------------------------------------- profile
export async function getMyProfile(userId) {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, email, full_name, role, is_active")
    .eq("id", userId)
    .maybeSingle();
  fail(error, "Loading your account");
  return data;
}

// ---------------------------------------------------------------- bills (all users)
// Called every time a Bill of Sale is generated. The server records who made it.
// replacesId: the bill this one corrects (same vehicle, after "Edit Form").
export async function saveBill({ form, seller, pdfBlob, userId, replacesId = null }) {
  const id = crypto.randomUUID();
  const day = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD
  const pdfPath = `${userId}/${day}/${id}.pdf`; // users may only upload into their own folder

  const { error: upErr } = await supabase.storage
    .from("bills")
    .upload(pdfPath, pdfBlob, { contentType: "application/pdf", upsert: false });
  fail(upErr, "Saving the PDF");

  // Seller details at the time of sale (signature image left out)
  // eslint-disable-next-line no-unused-vars
  const { signature, ...sellerSnapshot } = seller;

  // No .select() here: regular users are not allowed to read bills back.
  const { error } = await supabase.from("bills").insert({
    id,
    seller_key: seller.id || "",
    seller_name: seller.name || "",
    sale_date: form.date || null,
    purchaser_name: form.purchaserName || "",
    stock_number: form.stockNumber || "",
    vin: form.vinNumber || "",
    year: form.year || "",
    make: form.make || "",
    model: form.model || "",
    price: parseFloat(form.price) || 0,
    total: Number(form.total) || 0,
    form_data: form,
    seller_snapshot: sellerSnapshot,
    pdf_path: pdfPath,
    replaces_id: replacesId,
  });
  fail(error, "Saving the Bill of Sale record");
  return id;
}

// ---------------------------------------------------------------- admin: bills
const BILL_COLUMNS =
  "id, bill_number, created_at, created_by, created_by_email, seller_name, sale_date, purchaser_name, stock_number, vin, year, make, model, price, total, pdf_path";

function applyFilters(q, { from, to, userId, search }) {
  q = q.is("superseded_at", null);
  if (from) q = q.gte("created_at", from.toISOString());
  if (to) q = q.lt("created_at", to.toISOString());
  if (userId) q = q.eq("created_by", userId);
  const term = String(search || "").trim().replace(/[,()%*]/g, " ").trim();
  if (term) {
    const ors = ["purchaser_name", "vin", "stock_number", "make", "model", "seller_name"].map(
      (c) => `${c}.ilike.%${term}%`
    );
    const num = term.replace(/^BOS-?0*/i, "");
    if (/^\d+$/.test(num)) ors.push(`bill_number.eq.${num}`);
    q = q.or(ors.join(","));
  }
  return q;
}

export async function listBills({ from, to, userId, search, page = 0, pageSize = 25 }) {
  let q = supabase.from("bills").select(BILL_COLUMNS, { count: "exact" });
  q = applyFilters(q, { from, to, userId, search })
    .order("created_at", { ascending: false })
    .range(page * pageSize, page * pageSize + pageSize - 1);
  const { data, error, count } = await q;
  fail(error, "Loading bills");
  return { rows: data || [], count: count || 0 };
}

export async function countBills(filters = {}) {
  let q = supabase.from("bills").select("id", { count: "exact", head: true });
  q = applyFilters(q, filters);
  const { error, count } = await q;
  fail(error, "Counting bills");
  return count || 0;
}

export async function billCountsByUser({ from, to } = {}) {
  const { data, error } = await supabase.rpc("admin_bill_counts_by_user", {
    p_from: from ? from.toISOString() : null,
    p_to: to ? to.toISOString() : null,
  });
  fail(error, "Counting bills per user");
  return Object.fromEntries((data || []).map((r) => [r.user_id || "none", Number(r.bill_count)]));
}

export async function getBillPdfUrl(pdfPath, downloadName) {
  const { data, error } = await supabase.storage
    .from("bills")
    .createSignedUrl(pdfPath, 120, downloadName ? { download: downloadName } : undefined);
  fail(error, "Opening the PDF");
  return data.signedUrl;
}

// ---------------------------------------------------------------- admin: users
export async function listProfiles() {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, email, full_name, role, is_active, created_at")
    .order("created_at", { ascending: true });
  fail(error, "Loading users");
  return data || [];
}

export async function countActiveUsers() {
  const { error, count } = await supabase
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("role", "user")
    .eq("is_active", true);
  fail(error, "Counting users");
  return count || 0;
}

// Create / activate / deactivate / rename / reset password — runs in the
// admin-users Edge Function, which re-checks that the caller is the admin.
export async function adminUsers(action, payload = {}) {
  const { data, error } = await supabase.functions.invoke("admin-users", {
    body: { action, ...payload },
  });
  if (error) {
    let message = error.message;
    try {
      const body = await error.context?.json?.();
      if (body?.error) message = body.error;
    } catch {
      /* keep default message */
    }
    if (/Failed to send a request/i.test(message)) {
      message = "Couldn't reach the admin-users function. Has it been deployed in Supabase?";
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}
