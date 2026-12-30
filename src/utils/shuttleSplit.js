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
export function summaryText({
  total,
  payerName,
  rows,
  basis,
  periodLabel,
  games,
}) {
  const lines = [];
  lines.push(`Shuttles: ${fmtKr(total)}, paid by ${payerName}`);
  lines.push(`Period: ${periodLabel}${games ? ` (${games} games)` : ""}`);
  lines.push(
    `Split: ${basis === "games" ? "by games played" : "equally"} between ${rows.length} players`,
  );
  lines.push("");
  rows.forEach((r) => {
    if (r.isPayer) {
      lines.push(`${r.name}: paid ${fmtKr(total)}, gets back ${fmtKr(r.net)}`);
    } else {
      lines.push(`${r.name}: pays ${payerName} ${fmtKr(r.share)}`);
    }
  });
  return lines.join("\n");
}
