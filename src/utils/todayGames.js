// src/utils/todayGames.js
// Text block for the Import prompt: the games a date already has (with who won
// and the score), so a new chat can add rounds to that day fairly.

import { groupRounds } from "./rounds.js";

const names = (ids, nameOf) => ids.map(nameOf).join(" & ");

// matches: rows of the date ({ match_index, court, player_ids, winner, score_text })
// selectedIds: players the new schedule is for (they are listed even with 0 games)
// nameOf: id -> display name
export function buildTodayGamesText(matches, selectedIds, nameOf) {
  const list = matches || [];
  if (list.length === 0) return "";

  const rounds = Object.entries(groupRounds(list)).sort(
    (a, b) => Number(a[0]) - Number(b[0]),
  );

  const counts = {};
  list.forEach((m) =>
    (m.player_ids || []).forEach((id) => {
      counts[id] = (counts[id] || 0) + 1;
    }),
  );
  const ids = [...new Set([...(selectedIds || []), ...Object.keys(counts)])];
  const perPlayer = ids
    .map((id) => ({ name: nameOf(id), n: counts[id] || 0 }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
    .map((p) => `${p.name} ${p.n}`)
    .join(", ");

  const lines = [];
  rounds.forEach(([r, games]) => {
    games.forEach((m) => {
      const p = m.player_ids || [];
      const a = p.slice(0, 2);
      const b = p.slice(2, 4);
      const win = Array.isArray(m.winner) ? m.winner : [];
      let result = "not played yet";
      if (win.length > 0) {
        const aWon = a.some((id) => win.includes(id));
        const bWon = b.some((id) => win.includes(id));
        if (aWon !== bWon) {
          const score = /^\s*\d{1,2}\s*-\s*\d{1,2}\s*$/.test(m.score_text || "")
            ? ` ${m.score_text.replace(/\s+/g, "")}`
            : "";
          result = `${names(aWon ? a : b, nameOf)} won${score}`;
        } else {
          result = "result recorded";
        }
      }
      lines.push(
        `R${r} C${m.court}: ${names(a, nameOf)} vs ${names(b, nameOf)} — ${result}`,
      );
    });
  });

  return `This date already has ${list.length} games in ${rounds.length} rounds. The new schedule will be ADDED after them on the same date.
Use today's games to keep the day fair:
- Games played today per player: ${perPlayer}.
- Balance each player's TOTAL games for today (these plus the new ones): those with the fewest games today play first, those with the most rest first.
- Avoid repeating a teammate pair or an opponent pair that already played today, when possible.
- Number the new rounds from 1.

Games so far (round, court, teams, result):
${lines.join("\n")}`;
}
