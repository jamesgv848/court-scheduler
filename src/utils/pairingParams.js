// src/utils/pairingParams.js
// Parses the deep-link query string used by the Scoreboard 🤝 buttons:
//   /pairing-stats?players=<id>[,<id>...][&date=YYYY-MM-DD]
// Pure function, no React, so it can be checked from plain Node.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidDateString(s) {
  const m = DATE_RE.exec(s || "");
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === mo - 1 &&
    dt.getUTCDate() === d
  );
}

// search: a "?a=b" string or a URLSearchParams.
// Returns { ids: string[] (unique, UUID-shaped), date: "YYYY-MM-DD" | "" }.
export function parsePairingParams(search) {
  const params =
    search instanceof URLSearchParams ? search : new URLSearchParams(search);
  const ids = [];
  for (const raw of (params.get("players") || "").split(",")) {
    const id = raw.trim().toLowerCase();
    if (UUID_RE.test(id) && !ids.includes(id)) ids.push(id);
  }
  const rawDate = (params.get("date") || "").trim();
  return { ids, date: isValidDateString(rawDate) ? rawDate : "" };
}
