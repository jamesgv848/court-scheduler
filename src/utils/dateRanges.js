// Local calendar date as YYYY-MM-DD (not UTC, so Stockholm evenings stay correct)
export function toLocalISO(d) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

// Rolling window ending today and starting n months earlier (e.g. 28 Nov ->
// 28 Dec for 1 month). A day that does not exist in the earlier month (31 Mar
// minus 1 month) is clamped to that month's last day. Evaluated when it is
// called, so the window moves forward day by day.
export function rollingMonthsRange(n, today = new Date()) {
  const first = new Date(today.getFullYear(), today.getMonth() - n, 1);
  const lastDay = new Date(
    first.getFullYear(),
    first.getMonth() + 1,
    0,
  ).getDate();
  const start = new Date(
    first.getFullYear(),
    first.getMonth(),
    Math.min(today.getDate(), lastDay),
  );
  return { start: toLocalISO(start), end: toLocalISO(today) };
}
