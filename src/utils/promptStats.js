// src/utils/promptStats.js
// Player-strength and pairing-history text blocks shared by the Import prompt
// and the Schedule 'copy for GPT analysis'.

// ── Tier helpers ──────────────────────────────────────────────────────────────

function classifyPair(wins, matches) {
  if (matches < 5) return "NEW";
  const pct = Math.round((wins / matches) * 100);
  if (pct >= 65) return "STRONG";
  if (pct <= 35) return "WEAK";
  return "BALANCED";
}

export function classifyPlayer(pct, matches) {
  if (matches < 10) return "NEW";
  if (pct >= 65) return "STRONG";
  if (pct <= 35) return "WEAK";
  return "BALANCED";
}

// ── Build individual strength section ─────────────────────────────────────────
export function buildStrengthText(overallData, recentData, selectedNames) {
  const nameSet = new Set(selectedNames.map((n) => n.toLowerCase()));

  // Normalise overall
  const overall = (overallData || [])
    .filter((r) => nameSet.has((r.name || r.player_name || "").toLowerCase()))
    .map((r) => ({
      name: r.name || r.player_name,
      matches: Number(r.matches ?? r.total_matches ?? 0),
      wins: Number(r.wins ?? 0),
      pct: Number(r.win_pct ?? 0),
    }))
    .sort((a, b) => b.pct - a.pct);

  // Normalise recent (last 3 months)
  const recentMap = {};
  (recentData || []).forEach((r) => {
    const name = r.name || r.player_name;
    if (name)
      recentMap[name.toLowerCase()] = {
        matches: Number(r.matches ?? r.total_matches ?? 0),
        wins: Number(r.wins ?? 0),
        pct: Number(r.win_pct ?? 0),
      };
  });

  const lines = [];

  // ── Overall strength ──────────────────────────────────────────────────────
  lines.push("Player strength (all-time win%):");
  lines.push(
    "   Tier thresholds: STRONG ≥ 65% · BALANCED 36–64% · WEAK ≤ 35% · NEW < 10 matches",
  );
  lines.push("");

  const byTier = { STRONG: [], BALANCED: [], WEAK: [], NEW: [] };
  overall.forEach((r) => {
    const tier = classifyPlayer(r.pct, r.matches);
    byTier[tier].push(
      `   - ${r.name}: ${r.pct.toFixed(1)}% (${r.matches}M) [${tier}]`,
    );
  });

  ["STRONG", "BALANCED", "WEAK", "NEW"].forEach((t) => {
    if (byTier[t].length > 0) {
      byTier[t].forEach((l) => lines.push(l));
    }
  });

  // ── Recent form ───────────────────────────────────────────────────────────
  lines.push("");
  lines.push("Recent form (last 3 months win%):");
  lines.push("   Use this to identify players who are improving or declining:");
  lines.push("");

  const recentRows = overall
    .map((r) => {
      const rec = recentMap[r.name.toLowerCase()];
      return { name: r.name, overall: r.pct, ...rec };
    })
    .filter((r) => r.matches > 0)
    .sort((a, b) => b.pct - a.pct);

  if (recentRows.length === 0) {
    lines.push("   No recent data available (no matches in last 3 months).");
  } else {
    recentRows.forEach((r) => {
      const trend =
        r.pct > r.overall + 5
          ? " ↑ improving"
          : r.pct < r.overall - 5
            ? " ↓ declining"
            : "";
      const tier = classifyPlayer(r.pct, r.matches);
      lines.push(
        `   - ${r.name}: ${r.pct.toFixed(1)}% (${r.matches}M) [${tier}]${trend}`,
      );
    });
  }

  lines.push("");
  lines.push(
    "   When a player's recent form differs significantly from all-time (±5%), " +
      "prefer their recent form as the more accurate indicator of current strength.",
  );

  return lines.join("\n");
}

// ── Build pairing stats section ───────────────────────────────────────────────
export function buildPairingStatsText(pairingData, selectedNames) {
  const nameSet = new Set(selectedNames.map((n) => n.toLowerCase()));

  const relevant = (pairingData || [])
    .filter(
      (r) =>
        r.matches >= 5 &&
        nameSet.has((r.name_a || "").toLowerCase()) &&
        nameSet.has((r.name_b || "").toLowerCase()),
    )
    .map((r) => ({
      nameA: r.name_a,
      nameB: r.name_b,
      matches: Number(r.matches),
      wins: Number(r.wins),
      pct: Math.round((Number(r.wins) / Number(r.matches)) * 100),
      tier: classifyPair(Number(r.wins), Number(r.matches)),
    }));

  const strong = relevant
    .filter((r) => r.tier === "STRONG")
    .sort((a, b) => b.pct - a.pct);
  const weak = relevant
    .filter((r) => r.tier === "WEAK")
    .sort((a, b) => a.pct - b.pct);
  const balanced = relevant
    .filter((r) => r.tier === "BALANCED")
    .sort((a, b) => b.pct - a.pct);

  const fmt = (r) =>
    `   - ${r.nameA} & ${r.nameB}: ${r.pct}% (${r.matches} matches)`;

  const lines = [];
  lines.push("Pairing history for today's players:");
  lines.push("");

  lines.push(
    strong.length > 0
      ? "   STRONG pairs (win% ≥ 65%):"
      : "   STRONG pairs (win% ≥ 65%): none yet",
  );
  strong.forEach((r) => lines.push(fmt(r)));
  lines.push("");

  lines.push(
    weak.length > 0
      ? "   WEAK pairs (win% ≤ 35%):"
      : "   WEAK pairs (win% ≤ 35%): none yet",
  );
  weak.forEach((r) => lines.push(fmt(r)));
  lines.push("");

  lines.push(
    balanced.length > 0
      ? "   BALANCED pairs (36–64%):"
      : "   BALANCED pairs (36–64%): none yet",
  );
  balanced.forEach((r) => lines.push(fmt(r)));

  const newCount = (pairingData || []).filter(
    (r) =>
      Number(r.matches) < 5 &&
      nameSet.has((r.name_a || "").toLowerCase()) &&
      nameSet.has((r.name_b || "").toLowerCase()),
  ).length;
  if (newCount > 0) {
    lines.push("");
    lines.push(
      `   NEW pairs (< 5 matches): ${newCount} pair(s) — treat as BALANCED`,
    );
  }

  return lines.join("\n");
}
