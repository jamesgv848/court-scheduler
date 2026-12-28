// Per-pair game list for one date, from the day's saved matches.
//  key:   the pair's two player ids, sorted, joined with "|"
//  value: that pair's finished games in game order (match_index):
//         { won, own, opp }  own/opp = that pair's / the other pair's points,
//         or null when the match has no usable score (older games)
// score_text is stored winner first ("15-6"), so a losing pair's score is flipped.

export function pairKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function parseScore(text) {
  const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(text || "");
  return m ? { w: +m[1], l: +m[2] } : null;
}

export function buildPairGames(matches) {
  const out = new Map();
  const ordered = [...(matches || [])].sort(
    (a, b) => (a.match_index ?? 0) - (b.match_index ?? 0),
  );
  for (const m of ordered) {
    const pids = m.player_ids || [];
    const winner = Array.isArray(m.winner) ? m.winner : m.winner ? [m.winner] : [];
    if (pids.length < 4 || winner.length === 0) continue; // singles / unfinished
    const teams = [pids.slice(0, 2), pids.slice(2, 4)];
    const aWon = teams[0].some((id) => winner.includes(id));
    const bWon = teams[1].some((id) => winner.includes(id));
    if (aWon === bWon) continue; // inconsistent winner data: skip
    const s = parseScore(m.score_text);
    teams.forEach((team, i) => {
      const won = i === 0 ? aWon : bWon;
      const key = pairKey(team[0], team[1]);
      if (!out.has(key)) out.set(key, []);
      out.get(key).push({
        won,
        own: s ? (won ? s.w : s.l) : null,
        opp: s ? (won ? s.l : s.w) : null,
      });
    });
  }
  return out;
}
