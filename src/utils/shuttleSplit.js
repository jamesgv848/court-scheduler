// Pure maths for the shuttle cost split screen. Amounts are whole kronor.

// Split `total` (integer) between players in proportion to `weights`,
// using whole kronor that add up to exactly `total` (largest remainder).
// Ties on the leftover krona go to the player with more games, then by name.
export function apportion(total, players, basis) {
  const useGames = basis === "games" && players.some((p) => (p.games || 0) > 0);
  const weights = players.map((p) => (useGames ? p.games || 0 : 1));
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!players.length || sum === 0 || total <= 0) {
    return Object.fromEntries(players.map((p) => [p.id, 0]));
  }
  const parts = players.map((p, i) => {
    const exact = (total * weights[i]) / sum;
    return { p, base: Math.floor(exact), frac: exact - Math.floor(exact) };
  });
  let left = total - parts.reduce((a, x) => a + x.base, 0);
  [...parts]
    .sort(
      (a, b) =>
        b.frac - a.frac ||
        (b.p.games || 0) - (a.p.games || 0) ||
        String(a.p.name).localeCompare(String(b.p.name)),
    )
    .forEach((x) => {
      if (left > 0) {
        x.base += 1;
        left -= 1;
      }
    });
  return Object.fromEntries(parts.map((x) => [x.p.id, x.base]));
}

// payer: { type: "player", id } | { type: "other", name }
// Returns { shares, rows, payerInSplit, payerName }.
// rows: one per player in the split: { ...player, share, net }
//   net > 0  -> the payer gets this back (their own share already deducted)
//   net = 0  -> pays `share` to the payer
export function settle({ total, players, basis, payer }) {
  const shares = apportion(total, players, basis);
  const payerInSplit =
    payer?.type === "player" && players.some((p) => p.id === payer.id);
  const rows = players.map((p) => {
    const share = shares[p.id] || 0;
    const isPayer = payerInSplit && p.id === payer.id;
    return { ...p, share, isPayer, net: isPayer ? total - share : 0 };
  });
  return { shares, rows, payerInSplit };
}

export const fmtKr = (n) => `${Math.round(n).toLocaleString("en-GB")} kr`;

// Plain-text summary for pasting into the group chat.
// Keep what is typed in the Swish field to a Swedish mobile length:
// 0 + 9 digits, or +46 / 0046 + 9 digits (one extra digit allowed for "+46 (0)7..").
export function limitSwishInput(input) {
  const v = String(input || "").replace(/[^\d+\s\-()]/g, "");
  const digits = v.replace(/\D/g, "");
  let max = 10;
  if (v.startsWith("+")) max = digits.startsWith("460") ? 12 : 11;
  else if (digits.startsWith("0046"))
    max = digits.startsWith("00460") ? 14 : 13;
  let out = "";
  let n = 0;
  for (let i = 0; i < v.length; i++) {
    const ch = v[i];
    if (/\d/.test(ch)) {
      if (n >= max) continue;
      n++;
    } else if (ch === "+" && i !== 0) continue;
    out += ch;
  }
  return out;
}

// Swedish mobile number (what Swish uses): 07X XXX XX XX, also typed as +46 7X ... / 0046 ...
// Returns { empty, ok, display } where display is "076 153 12 34".
export function parseSwish(input) {
  const raw = String(input || "").trim();
  if (!raw) return { empty: true, ok: false, display: "" };
  let d = raw.replace(/[\s\-().]/g, "");
  if (d.startsWith("+46")) d = "0" + d.slice(3).replace(/^0/, "");
  else if (d.startsWith("0046")) d = "0" + d.slice(4).replace(/^0/, "");
  if (!/^07\d{8}$/.test(d)) return { empty: false, ok: false, display: "" };
  return {
    empty: false,
    ok: true,
    display: `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6, 8)} ${d.slice(8)}`,
  };
}

// Plain text for the group chat, formatted for WhatsApp (*bold*, ``` monospace block).
// The list of amounts sits in a monospace block so the amounts line up.
const wa = (t) => String(t).replace(/[*_~`]/g, "");

export function summaryText({
  total,
  payerName,
  rows,
  basis,
  periodLabel,
  games,
  swish,
}) {
  const payer = wa(payerName);
  const lines = [];
  lines.push("🏸 *Shuttle split*");
  lines.push(`*${fmtKr(total)}* paid by *${payer}*`);
  if (swish) lines.push(`📲 Swish: *${swish}*`);
  if (periodLabel)
    lines.push(`🗓 ${periodLabel}${games ? ` · ${games} games` : ""}`);
  lines.push(
    `⚖️ ${basis === "games" ? "By games played" : "Equally"}, ${rows.length} players`,
  );
  lines.push("");
  const payerRow = rows.find((r) => r.isPayer);
  if (payerRow) {
    lines.push(`*${payer}* gets back *${fmtKr(payerRow.net)}*`);
    lines.push("");
  }
  const others = rows.filter((r) => !r.isPayer);
  lines.push(`*Pay ${payer}:*`);
  const nameW = Math.max(0, ...others.map((r) => wa(r.name).length));
  const amts = others.map((r) => fmtKr(r.share));
  const amtW = Math.max(0, ...amts.map((a) => a.length));
  lines.push("```");
  others.forEach((r, i) => {
    lines.push(`${wa(r.name).padEnd(nameW)}  ${amts[i].padStart(amtW)}`);
  });
  lines.push("```");
  return lines.join("\n");
}
