// src/utils/scheduleExport.js
// Turns a date's saved games back into the JSON the Import screen reads:
//   {"matches":[{"round":1,"court":1,"teamA":["P1","P2"],"teamB":["P3","P4"],"resting":["P9"]}, ...]}
// One line, no scores. "resting" is only on one game per round (the lowest
// court) and left out when nobody rests, as the import prompt asks.

import { roundEntries } from "./rounds";

// matches: saved games (match_index, court, player_ids, resting_player_ids)
// nameOf: player id -> name
// -> { text, games } ; throws if a player id has no name
export function buildScheduleJson(matches, nameOf) {
  const nameFor = (id) => {
    const name = nameOf(id);
    if (!name) throw new Error("A player in this schedule has no name");
    return name;
  };
  const out = [];
  roundEntries(matches).forEach(([round, games]) => {
    const restIds = [
      ...new Set(games.flatMap((g) => g.resting_player_ids || [])),
    ];
    const lowest = games.reduce(
      (best, g) => ((g.court ?? 99) < (best.court ?? 99) ? g : best),
      games[0],
    );
    games.forEach((g) => {
      const p = g.player_ids || [];
      if (p.length !== 4) return;
      const entry = {
        round: Number(round),
        court: g.court,
        teamA: p.slice(0, 2).map(nameFor),
        teamB: p.slice(2, 4).map(nameFor),
      };
      if (g === lowest && restIds.length > 0) {
        entry.resting = restIds.map(nameFor);
      }
      out.push(entry);
    });
  });
  return { text: JSON.stringify({ matches: out }), games: out.length };
}
