// How evenly matched a game looks on paper, and who the favourite was.
//
// Each team gets one score: the average of its two players' win% and the win%
// the two have together as a pair. Player and pair figures blend the last
// sessions with all-time, and every figure is pulled toward 50% so that someone
// with few games does not look unbeatable or hopeless.
//
// The stats must be from BEFORE the date, or a game would predict itself.

// A win% counts as if this many games at 50% were added to it
export const PULL_GAMES = 10;
// Sessions before the date used for the recent figure
export const ODDS_SESSIONS = 10;
// Teams closer than this many points are an "even match"
export const FLAME_GAP = 7;
// A favourite is only named when the gap is at least this many points
export const UPSET_GAP = 10;

const low = (s) =>
  String(s || "")
    .trim()
    .toLowerCase();
const pairKey = (a, b) => {
  const x = low(a);
  const y = low(b);
  return x < y ? `${x}|${y}` : `${y}|${x}`;
};
const mean = (xs) =>
  xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;

// Win% (0-100) with `k` games at 50% added
export function pulledToHalf(wins, games, k = PULL_GAMES) {
  const g = Number(games) || 0;
  const w = Number(wins) || 0;
  return ((w + k / 2) / (g + k)) * 100;
}

// player_totals_for_range rows: { name, matches, win_pct }
function playerTable(rows) {
  const t = new Map();
  (rows || []).forEach((r) => {
    const m = Number(r.matches) || 0;
    if (!m || !r.name) return;
    t.set(low(r.name), pulledToHalf((m * Number(r.win_pct || 0)) / 100, m));
  });
  return t;
}

// pairing_stats_recorded rows: { name_a, name_b, matches, wins }
function pairTable(rows) {
  const t = new Map();
  (rows || []).forEach((r) => {
    const m = Number(r.matches) || 0;
    if (!m || !r.name_a || !r.name_b) return;
    t.set(pairKey(r.name_a, r.name_b), pulledToHalf(Number(r.wins || 0), m));
  });
  return t;
}

const blend = (a, b) => mean([a, b].filter((n) => n != null));

// Each argument is the rows of the matching stats call; "recent" rows cover
// the last ODDS_SESSIONS sessions before the date, "all" rows everything before.
export function buildOddsModel({
  playersAll,
  playersRecent,
  pairsAll,
  pairsRecent,
}) {
  const pa = playerTable(playersAll);
  const pr = playerTable(playersRecent);
  const ra = pairTable(pairsAll);
  const rr = pairTable(pairsRecent);

  const player = (name) => blend(pa.get(low(name)), pr.get(low(name)));
  const pair = (a, b) => {
    const k = pairKey(a, b);
    return blend(ra.get(k), rr.get(k));
  };
  // null when either player has no history at all
  const team = (a, b) => {
    const pl = [player(a), player(b)];
    if (pl.some((v) => v == null)) return null;
    const together = pair(a, b);
    const base = mean(pl);
    return together == null ? base : (base + together) / 2;
  };
  return { player, pair, team };
}

// { even, favourite: "A" | "B" | null, gap }
export function judgeMatchup(scoreA, scoreB) {
  if (scoreA == null || scoreB == null) {
    return { even: false, favourite: null, gap: null };
  }
  const gap = Math.abs(scoreA - scoreB);
  return {
    even: gap < FLAME_GAP,
    favourite: gap >= UPSET_GAP ? (scoreA > scoreB ? "A" : "B") : null,
    gap,
  };
}

// Map of match id -> judgeMatchup(...) for games with four players.
// Team A is the first two ids, team B the next two (as on the match card).
export function matchupsForDay(matches, model, nameOf) {
  const out = new Map();
  (matches || []).forEach((m) => {
    const ids = m.player_ids || m.players || [];
    if (!m.id || ids.length < 4) return;
    const [a1, a2, b1, b2] = ids.map((id) => nameOf(id));
    out.set(m.id, judgeMatchup(model.team(a1, a2), model.team(b1, b2)));
  });
  return out;
}
