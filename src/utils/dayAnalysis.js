// src/utils/dayAnalysis.js
// One text to paste into GPT: how a day's schedule went, to be judged against
// the stats it was built on and the actual results.

import { groupRounds } from "./rounds.js";
import { parseScore } from "./pairGames.js";

const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

const INSTRUCTIONS = `You are an expert badminton doubles analyst. Below are (1) the stats the schedule was built on (history BEFORE this date), (2) the day's schedule with results, and (3) totals computed for the day. Use only this data. Ignore games marked "pending". Never invent numbers: if something cannot be answered from the data, say so.

How to read the data:
- "teamA" / "teamB" are the two pairs of a game. "winner" is "A" or "B". "score" is winner-first, so "21-15" means the winning team scored 21. "margin" is the winner's points minus the loser's. A game may have no score (only a winner).
- "rest" lists who sat out that round (given on the first game of the round). "preA" / "preB" is the team's average all-time win% from before the date (players with under 10 matches are left out of the average; null if nobody counts).
- Courts can change during the day, so a round may have 1 or 2 games.

Please report, with short tables and a summary of 5 lines at the top:
1) SCHEDULE QUALITY: Were games and rests spread fairly (allow for people who arrived late, shown by their first round)? Any long rests or long runs of games in a row? Which teammate or opponent pairs repeated too often, and which pairs never met?
2) FOLLOWING THE RULES: Did the schedule balance STRONG with WEAK/BALANCED players and avoid two STRONG against two WEAK? Were the extra rules given below (if any) respected? List each breach with the round.
3) OUTCOME VS EXPECTATION: Using preA/preB and the pairing history, which games should have been close and which were? Did a bigger preA/preB gap go with bigger margins? List the biggest upsets and the most one-sided games.
4) PLAYERS VS THEIR OWN BASELINE: Compare each player's win% today with their all-time and last-3-months win%. Who did clearly better or worse than usual? Check partner effects (did one partner lift or sink them?) and the first half versus the second half of the day. Flag every conclusion that rests on fewer than 8 games as weak evidence; do not call anyone "bad" from one day.
5) IMPROVEMENTS: Concrete changes to the scheduling prompt or its rules for the next time (wording, extra constraints, what stats to add), each tied to something you saw above.`;

function sideOf(m) {
  const p = m.player_ids || [];
  const a = p.slice(0, 2);
  const b = p.slice(2, 4);
  const win = Array.isArray(m.winner) ? m.winner : [];
  if (win.length === 0) return null;
  const aWon = a.some((id) => win.includes(id));
  const bWon = b.some((id) => win.includes(id));
  if (aWon === bWon) return null;
  return aWon ? "A" : "B";
}

// "R1-6: 2 games per round; R7-11: 1 game per round"
function phases(entries) {
  const out = [];
  entries.forEach(([r, games]) => {
    const n = games.length;
    const last = out[out.length - 1];
    if (last && last.n === n) last.to = Number(r);
    else out.push({ from: Number(r), to: Number(r), n });
  });
  return out
    .map(
      (p) =>
        `R${p.from}${p.to !== p.from ? `-${p.to}` : ""}: ${p.n} game${p.n === 1 ? "" : "s"} per round`,
    )
    .join("; ");
}

// matches: the date's saved games (match_index, court, player_ids, winner,
//          score_text, resting_player_ids)
// overallData: player totals before the date ({ name, matches, win_pct })
export function buildDayAnalysisText({
  date,
  matches,
  nameOf,
  strengthText = "",
  pairingText = "",
  overallData = [],
  extraRules = "",
}) {
  const list = matches || [];
  const entries = Object.entries(groupRounds(list)).sort(
    (a, b) => Number(a[0]) - Number(b[0]),
  );

  const base = {};
  (overallData || []).forEach((r) => {
    const n = (r.name || r.player_name || "").toLowerCase();
    if (n)
      base[n] = {
        m: Number(r.matches ?? r.total_matches ?? 0),
        p: Number(r.win_pct ?? 0),
      };
  });
  const teamPre = (ids) => {
    const known = ids
      .map((id) => base[nameOf(id).toLowerCase()])
      .filter((b) => b && b.m >= 10);
    if (known.length === 0) return null;
    return Math.round(known.reduce((s, b) => s + b.p, 0) / known.length);
  };

  // ── per-player and per-pair tallies ──
  const players = new Map(); // id -> stats
  const get = (id) => {
    if (!players.has(id)) {
      players.set(id, {
        id,
        games: 0,
        wins: 0,
        losses: 0,
        pending: 0,
        pf: 0,
        pa: 0,
        scored: 0,
        rests: 0,
        first: null,
        playRun: 0,
        maxPlayRun: 0,
        restRun: 0,
        maxRestRun: 0,
      });
    }
    return players.get(id);
  };
  const mates = new Map();
  const opps = new Map();

  const games = [];
  entries.forEach(([r, gs]) => {
    const round = Number(r);
    const restIds = new Set();
    gs.forEach((m) =>
      (m.resting_player_ids || []).forEach((id) => restIds.add(id)),
    );
    gs.forEach((m, gi) => {
      const p = m.player_ids || [];
      const A = p.slice(0, 2);
      const B = p.slice(2, 4);
      const side = sideOf(m);
      const sc = parseScore(m.score_text);
      const margin = side && sc ? sc.w - sc.l : null;
      p.forEach((id) => {
        const s = get(id);
        s.games++;
        if (s.first === null) s.first = round;
      });
      if (p.length === 4) {
        [A, B].forEach((team, i) => {
          const k = pairKey(team[0], team[1]);
          const t = mates.get(k) || { ids: team, n: 0, w: 0, l: 0 };
          t.n++;
          const mySide = i === 0 ? "A" : "B";
          if (side) side === mySide ? t.w++ : t.l++;
          mates.set(k, t);
        });
        A.forEach((x) =>
          B.forEach((y) => {
            const k = pairKey(x, y);
            const t = opps.get(k) || { ids: [x, y], n: 0 };
            t.n++;
            opps.set(k, t);
          }),
        );
        [A, B].forEach((team, i) => {
          const mySide = i === 0 ? "A" : "B";
          team.forEach((id) => {
            const s = get(id);
            if (!side) s.pending++;
            else if (side === mySide) s.wins++;
            else s.losses++;
            if (side && sc) {
              s.scored++;
              s.pf += side === mySide ? sc.w : sc.l;
              s.pa += side === mySide ? sc.l : sc.w;
            }
          });
        });
      }
      const g = {
        round,
        court: m.court,
        teamA: A.map(nameOf),
        teamB: B.map(nameOf),
      };
      if (gi === 0) {
        const playing = new Set(gs.flatMap((x) => x.player_ids || []));
        const rest = [...restIds].filter((id) => !playing.has(id)).map(nameOf);
        if (rest.length) g.rest = rest;
      }
      g.preA = teamPre(A);
      g.preB = teamPre(B);
      if (side) {
        g.winner = side;
        if (m.score_text) g.score = String(m.score_text).replace(/\s+/g, "");
        if (margin !== null) g.margin = margin;
      } else {
        g.result = "pending";
      }
      if (m.match_rating != null) g.rating = m.match_rating;
      games.push(g);
    });
  });

  // streaks: walk rounds in order for every player from their first round on
  const allIds = [...players.keys()];
  entries.forEach(([r, gs]) => {
    const round = Number(r);
    const playing = new Set(gs.flatMap((x) => x.player_ids || []));
    allIds.forEach((id) => {
      const s = players.get(id);
      if (s.first === null || round < s.first) return;
      if (playing.has(id)) {
        s.playRun++;
        s.restRun = 0;
        s.maxPlayRun = Math.max(s.maxPlayRun, s.playRun);
      } else {
        s.rests++;
        s.restRun++;
        s.playRun = 0;
        s.maxRestRun = Math.max(s.maxRestRun, s.restRun);
      }
    });
  });

  const nameSort = (a, b) => nameOf(a.id).localeCompare(nameOf(b.id));
  const playerLines = [...players.values()]
    .sort((a, b) => b.games - a.games || nameSort(a, b))
    .map((s) => {
      const done = s.wins + s.losses;
      const pct = done ? Math.round((s.wins / done) * 100) : null;
      const pts = s.scored
        ? `, points ${s.pf}-${s.pa} (avg margin ${((s.pf - s.pa) / s.scored).toFixed(1)})`
        : "";
      return `- ${nameOf(s.id)}: ${s.games} games (W${s.wins} L${s.losses}${s.pending ? ` pending ${s.pending}` : ""}${pct !== null ? `, ${pct}%` : ""}${pts}); first round ${s.first}; rests ${s.rests}; longest run of games ${s.maxPlayRun}; longest rest ${s.maxRestRun}`;
    });

  const mateLines = [...mates.values()]
    .sort(
      (a, b) => b.n - a.n || nameOf(a.ids[0]).localeCompare(nameOf(b.ids[0])),
    )
    .map(
      (t) =>
        `- ${nameOf(t.ids[0])} & ${nameOf(t.ids[1])}: together ${t.n}x (W${t.w} L${t.l})`,
    );
  const oppLines = [...opps.values()]
    .sort(
      (a, b) => b.n - a.n || nameOf(a.ids[0]).localeCompare(nameOf(b.ids[0])),
    )
    .map((t) => `- ${nameOf(t.ids[0])} vs ${nameOf(t.ids[1])}: ${t.n}x`);

  const played = games.filter((g) => g.winner).length;
  const gamesJson = games.map((g) => "  " + JSON.stringify(g)).join(",\n");

  const parts = [`BADMINTON SCHEDULE ANALYSIS: ${date}`, "", INSTRUCTIONS];
  if (extraRules && extraRules.trim()) {
    parts.push(
      "",
      "EXTRA RULES USED WHEN THIS SCHEDULE WAS MADE",
      extraRules.trim(),
    );
  }
  parts.push(
    "",
    "STATS THE SCHEDULE WAS BUILT ON (history before this date)",
    strengthText || "(not available)",
    "",
    pairingText || "(not available)",
    "",
    `THE DAY'S SCHEDULE AND RESULTS: ${date}`,
    `${games.length} games in ${entries.length} rounds (${played} with a result, ${games.length - played} pending). ${phases(entries)}.`,
    `{"matches":[\n${gamesJson}\n]}`,
    "",
    "TOTALS FOR THE DAY (computed from the games above)",
    "Per player:",
    ...playerLines,
    "",
    "Teammate pairs (times together, wins and losses):",
    ...mateLines,
    "",
    "Opponent pairs (times against each other):",
    ...oppLines,
  );
  return parts.join("\n");
}
