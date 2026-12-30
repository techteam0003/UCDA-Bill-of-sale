// Date ranges for the dashboard filters, in the viewer's local time.
// Each range is [from, to) — "to" is the first moment AFTER the period.

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monthStart = (y, m) => new Date(y, m, 1);

const fmtDay = (d, withYear = true) =>
  d.toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
  });
const fmtMonth = (d) => d.toLocaleDateString("en-CA", { month: "long", year: "numeric" });

export const PRESETS = [
  ["all", "All time"],
  ["today", "Today"],
  ["week", "This week"],
  ["month", "This month"],
  ["lastMonth", "Last month"],
  ["pickMonth", "Choose month"],
  ["custom", "Custom range"],
];

export const currentMonthValue = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

// opts: { month: "YYYY-MM", from: "YYYY-MM-DD", to: "YYYY-MM-DD" }
export function getRange(preset, opts = {}, now = new Date()) {
  const today = startOfDay(now);

  switch (preset) {
    case "today":
      return { from: today, to: addDays(today, 1), label: `Today, ${fmtDay(today)}` };

    case "week": {
      const monday = addDays(today, -((today.getDay() + 6) % 7)); // weeks start Monday
      const nextMonday = addDays(monday, 7);
      return {
        from: monday,
        to: nextMonday,
        label: `This week, ${fmtDay(monday, false)} – ${fmtDay(addDays(nextMonday, -1))}`,
      };
    }

    case "month": {
      const from = monthStart(today.getFullYear(), today.getMonth());
      return { from, to: monthStart(today.getFullYear(), today.getMonth() + 1), label: `This month, ${fmtMonth(from)}` };
    }

    case "lastMonth": {
      const from = monthStart(today.getFullYear(), today.getMonth() - 1);
      return { from, to: monthStart(today.getFullYear(), today.getMonth()), label: `Last month, ${fmtMonth(from)}` };
    }

    case "pickMonth": {
      const m = /^(\d{4})-(\d{2})$/.exec(opts.month || "");
      if (!m) return { from: null, to: null, label: "Choose a month", incomplete: true };
      const from = monthStart(Number(m[1]), Number(m[2]) - 1);
      return { from, to: monthStart(Number(m[1]), Number(m[2])), label: fmtMonth(from) };
    }

    case "custom": {
      const parse = (v) => {
        const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || "");
        return p ? new Date(Number(p[1]), Number(p[2]) - 1, Number(p[3])) : null;
      };
      let from = parse(opts.from);
      let to = parse(opts.to);
      if (!from && !to) return { from: null, to: null, label: "Choose dates", incomplete: true };
      if (from && to && to < from) [from, to] = [to, from];
      const label =
        from && to
          ? `${fmtDay(from)} – ${fmtDay(to)}`
          : from
          ? `From ${fmtDay(from)}`
          : `Up to ${fmtDay(to)}`;
      return { from, to: to ? addDays(to, 1) : null, label }; // "to" date is included
    }

    default:
      return { from: null, to: null, label: "All time" };
  }
}

export const formatBillNo = (n) => (n ? `BOS-${String(n).padStart(5, "0")}` : "—");

export const formatMoney = (n) =>
  "$" +
  Number(n || 0).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const formatDateTime = (iso) =>
  new Date(iso).toLocaleString("en-CA", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
