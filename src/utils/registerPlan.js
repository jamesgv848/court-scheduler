// src/utils/registerPlan.js
// Where a hand-added game will land on a date, using the same round grouping
// as the Schedule page (see rounds.js): the game joins the last round when its
// court and its four players are free there, otherwise it starts a new round.

import { roundEntries, roundForNewGame } from "./rounds.js";

const MAX_COURTS = 6;

// matches: the date's games ({ match_index, court, player_ids })
// pickedIds: players already chosen for the new game (they can move it to a new round)
// Returns { used, nextIndex, rounds, options: [{ court, isNew, round, taken }] }
export function planCourts(matches, pickedIds = []) {
  const list = matches || [];
  const used = [...new Set(list.map((m) => m.court))].sort((a, b) => a - b);
  const maxIdx = list.reduce((mx, m) => Math.max(mx, m.match_index || 0), 0);

  let candidates;
  if (list.length === 0) {
    candidates = [
      { court: 1, isNew: false },
      { court: 2, isNew: false },
    ];
  } else {
    candidates = used.map((court) => ({ court, isNew: false }));
    if (used.length < MAX_COURTS) {
      candidates.push({ court: Math.max(...used) + 1, isNew: true });
    }
  }

  const options = candidates.map((c) => ({
    ...c,
    round: roundForNewGame(list, c.court, pickedIds),
    taken: false,
  }));

  return {
    used,
    nextIndex: maxIdx + 1,
    rounds: roundEntries(list).length,
    options,
  };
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

// ids of players already playing in the given round of the date
export function playersInRound(matches, round) {
  const s = new Set();
  roundEntries(matches).forEach(([r, games]) => {
    if (Number(r) === Number(round)) {
      games.forEach((m) => (m.player_ids || []).forEach((id) => s.add(id)));
    }
  });
  return s;
}
