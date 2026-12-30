// src/utils/rounds.js
// Groups a date's games into rounds.
//
// A round is a set of games played at the same time, so inside one round no
// court and no player appears twice. Walking the games in match_index order, a
// new round starts as soon as a game repeats a court or a player of the round
// being built. That works whatever the number of courts, so a day can go from
// one court to two (or back) and every round still comes out right.
//
// Games that already carry a numeric `round` (preview rows from the generator)
// are grouped by it instead.

const playersOf = (m) => m.player_ids || m.players || [];

const byIndex = (a, b) => (a.match_index || 0) - (b.match_index || 0);

// -> { [roundNumber]: game[] } with games in match_index order
export function groupRounds(matches) {
  const list = [...(matches || [])].sort(byIndex);
  const out = {};
  if (list.length > 0 && list.every((m) => m.round != null)) {
    list.forEach((m) => {
      if (!out[m.round]) out[m.round] = [];
      out[m.round].push(m);
    });
    return out;
  }
  let round = 0;
  let courts = new Set();
  let people = new Set();
  list.forEach((m) => {
    const ps = playersOf(m);
    if (round === 0 || courts.has(m.court) || ps.some((p) => people.has(p))) {
      round += 1;
      courts = new Set();
      people = new Set();
    }
    courts.add(m.court);
    ps.forEach((p) => people.add(p));
    if (!out[round]) out[round] = [];
    out[round].push(m);
  });
  return out;
}

// [[roundNumber, game[]], ...] sorted by round
export function roundEntries(matches) {
  return Object.entries(groupRounds(matches)).sort(
    (a, b) => Number(a[0]) - Number(b[0]),
  );
}

// The last round of the date: { round, courts: number[], players: Set } or null
export function lastRound(matches) {
  const entries = roundEntries(matches);
  if (entries.length === 0) return null;
  const [round, games] = entries[entries.length - 1];
  const players = new Set();
  games.forEach((g) => playersOf(g).forEach((p) => players.add(p)));
  return {
    round: Number(round),
    courts: games.map((g) => g.court),
    players,
  };
}

// Round a new game would land in if it were added to the date now.
export function roundForNewGame(matches, court, playerIds = []) {
  const maxIdx = (matches || []).reduce(
    (mx, m) => Math.max(mx, m.match_index || 0),
    0,
  );
  const hypo = { match_index: maxIdx + 1, court, player_ids: playerIds };
  const grouped = groupRounds([...(matches || []), hypo]);
  const found = Object.entries(grouped).find(([, games]) =>
    games.includes(hypo),
  );
  return found ? Number(found[0]) : 1;
}

// Courts the last round used (what the next rounds usually continue with)
export function lastCourtCount(matches) {
  const last = lastRound(matches);
  return last ? new Set(last.courts).size : 0;
}
