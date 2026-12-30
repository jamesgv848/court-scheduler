// src/utils/registerPlan.js
// Where a hand-added game will land on a date, mirroring how the Schedule page
// groups games: round = ceil(match_index / number of distinct courts on the date).
// Because the court count drives the rounds, the form only offers courts already
// used on the date. A new court is offered only while every existing game is
// still in round 1 (adding it then cannot move any existing game to another round).

const MAX_COURTS = 6;

export const roundOf = (m, courtCount) =>
  m.round ?? Math.ceil((m.match_index || 1) / Math.max(1, courtCount));

// matches: the date's games ({ match_index, court, player_ids, round? })
// Returns { used, nextIndex, rounds, options: [{ court, isNew, round, taken }] }
export function planCourts(matches) {
  const list = matches || [];
  const used = [...new Set(list.map((m) => m.court))].sort((a, b) => a - b);
  const maxIdx = list.reduce((mx, m) => Math.max(mx, m.match_index || 0), 0);
  const nextIndex = maxIdx + 1;

  let candidates;
  if (list.length === 0) {
    candidates = [
      { court: 1, isNew: false },
      { court: 2, isNew: false },
    ];
  } else {
    candidates = used.map((court) => ({ court, isNew: false }));
    if (maxIdx <= used.length && used.length < MAX_COURTS) {
      candidates.push({ court: Math.max(...used) + 1, isNew: true });
    }
  }

  const options = candidates.map((c) => {
    const after = new Set([...used, c.court]).size;
    const round = Math.ceil(nextIndex / after);
    const taken = list.some(
      (m) => m.court === c.court && roundOf(m, after) === round,
    );
    return { ...c, round, taken };
  });

  const rounds = list.reduce(
    (mx, m) => Math.max(mx, roundOf(m, used.length || 1)),
    0,
  );
  return { used, nextIndex, rounds, options };
}

// player id -> number of games on the date
export function gamesByPlayer(matches) {
  const g = {};
  (matches || []).forEach((m) =>
    (m.player_ids || []).forEach((id) => {
      g[id] = (g[id] || 0) + 1;
    }),
  );
  return g;
}

// ids of players already in the given round (court count as the Schedule sees it
// once the new game is added)
export function playersInRound(matches, round, courtCount) {
  const s = new Set();
  (matches || []).forEach((m) => {
    if (roundOf(m, courtCount) === round) {
      (m.player_ids || []).forEach((id) => s.add(id));
    }
  });
  return s;
}
