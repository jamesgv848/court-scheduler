// src/utils/dayAnalysis.js
// One text to paste into GPT: how a day's schedule went, to be judged against
// the stats it was built on and the actual results.

import { groupRounds } from "./rounds.js";
import { parseScore } from "./pairGames.js";
import { classifyPlayer } from "./promptStats.js";

const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

const INSTRUCTIONS = `You are an expert badminton doubles analyst. Below are (1) the stats the schedule was built on (history BEFORE this date), (2) the day's schedule with results, and (3) totals computed for the day. Use only this data. Ignore games marked "pending". Never invent numbers: if something cannot be answered from the data, say so.

How to read the data:
- "teamA" / "teamB" are the two pairs of a game. "winner" is "A" or "B". "score" is winner-first, so "21-15" means the winning team scored 21. "margin" is the winner's points minus the loser's. A game may have no score (only a winner).
- "rest" lists who sat out that round (given on the first game of the round). "preA" / "preB" is the team's average all-time win% from before the date (players with under 10 matches are left out of the average; null if nobody counts). "pre3mA" / "pre3mB" is the same average using each player's last-3-months win% (players with under 5 matches in those 3 months are left out; null if nobody counts). The strength tiers in the stats below use the 3-month figure when it differs from all-time by 5 points or more, so check both. "pairA" / "pairB" is the win% the two teammates had together before the date (null if they had under 5 matches together); it is a pair figure, not an average of two players.
- "rating" (only on some games) is the players' own rating of how the game felt, 1 to 5: 1 = an easy win where the other side offered little resistance, 5 = well fought and intense. A game without it was simply not rated. Use it only as extra context and never let it override the score.
- Courts can change during the day, so a round may have 1 or 2 games.
- In the per-player totals, "rests" only counts rounds after a player's first game. Rounds before it are late arrival, not rests, and are listed separately. The rest rounds are named, so use those and do not work them out yourself.

Please report, with short tables and a summary of 5 lines at the top:
1) SCHEDULE QUALITY: Were games and rests spread fairly (allow for people who arrived late, shown by their first round)? Any long rests or long runs of games in a row? Which teammate or opponent pairs repeated too often, and which pairs never met?
2) FOLLOWING THE RULES: Did the schedule balance STRONG with WEAK/BALANCED players and avoid two STRONG against two WEAK? Were the extra rules given below (if any) respected? List each breach with the round.
3) OUTCOME VS EXPECTATION: Using preA/preB, pre3mA/pre3mB and pairA/pairB, which games should have been close and which were? Did a bigger gap go with bigger margins, and which of the three figures predicted the results better? One day cannot settle that, so say how strong the evidence is. List the biggest upsets (say which figure they are upsets by) and the most one-sided games.
4) PLAYERS VS THEIR OWN BASELINE: Compare each player's win% today with their all-time and last-3-months win%. Who did clearly better or worse than usual? Check partner effects (did one partner lift or sink them?) and the first half versus the second half of the day. Flag every conclusion that rests on fewer than 8 games as weak evidence; do not call anyone "bad" from one day. Call a player or figure better (▲) or worse (▼) than their baseline only when it is 5 or more percentage points away; within 5 points say "about usual" (≈).
5) IMPROVEMENTS: Concrete changes to the scheduling prompt or its rules for the next time (wording, extra constraints, what stats to add). Give 4 to 6 options, not decisions. For each: what you saw (rounds and numbers), the proposed wording, and the trade-off. Stay within what the scheduling prompt can change: who plays whom, with whom, and when. Do not propose breaks, fatigue, fitness or technique changes here. Zero rests is normal when everyone plays every round (for example 8 players on 2 courts).

Quality checks before you answer:
- Every count (games, wins, losses, rests) must add up and agree everywhere in the report. Recompute from the data; do not state a total for "all players" without checking each player.
- Every finding and every piece of advice must name the rounds and numbers behind it. No generic coaching about technique; where the data cannot show the cause, call it something to test.`;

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

const HTML_FORMAT = `OUTPUT FORMAT
- Output format: Render this report as a live, interactive HTML preview or Canvas that opens directly in the chat, OR export it as a downloadable .html file that can be double-clicked to open in a browser. Do NOT output raw HTML inside a Markdown code block and do NOT paste HTML text in the chat. If you can do neither, reply only with: "I cannot render HTML here."
- The page is self-contained: all CSS inside a <style> tag, no external fonts, scripts, images or CDN links. Small inline SVG or CSS bars are fine.
- Mobile first (about 380px wide): 16px text, content centred with max-width 720px, light background with dark text, no sideways page scroll (wrap tables in a container with overflow-x:auto).
- Structure: a title with the date; a "Summary" card at the top (5 lines); one section per numbered point (and one per focus player, if any) with clear headings; tables for numbers (zebra rows, numbers right-aligned); small bar visuals for games, rests and win% per player; highlighted callout boxes for key findings and for "weak evidence" warnings; a final "Suggested prompt changes" section with the options.
- Keep the first screens short: Summary, then the focus section(s) and the group view. Put secondary detail (per-player bars for everyone, partner and opponent tables for non-focus players, game-by-game gap tables) inside <details><summary> sections that are closed by default.
- Colour vision: never use red and green together to mean bad and good. Use blue and orange, and always add words or arrows (for example "▲ better than usual", "▼ worse than usual").
- Colours must mean the same thing everywhere in the report: blue = win or better than baseline, orange = loss or worse than baseline, grey = neutral or the baseline itself. Blue and orange are used only for better and worse (or win and loss); a difference under 5 points is grey with "≈". Callout boxes for plain information, key findings and "weak evidence" warnings are grey. Add a one-line legend under the title.
- Use the numbers exactly as given in the data. Do not invent figures.`;

const TEXT_FORMAT = `OUTPUT FORMAT
Write the report in clear Markdown with short tables and a 5-line summary at the top.`;

const NOTE_SMALL = "Treat anything on fewer than 8 games as weak evidence.";

function focusInstructions(ids, question, nameOf) {
  const names = ids.map(nameOf);
  const lines = ["FOCUS OF THIS ANALYSIS"];
  if (names.length > 0) {
    lines.push(
      `Primary focus: ${names.join(", ")}.`,
      names.length === 1
        ? `Start with a full section on ${names[0]}, then give the group view (the five points above) in 8 lines or fewer.`
        : `Write a separate full section for each of them, then a section on how they did together as partners and against each other as opponents, then give the group view (the five points above) in 8 lines or fewer.`,
      `For each focus player cover:`,
      `- every game he or she played: round, partner, opponents, result, margin`,
      `- results with each partner and against each opponent`,
      `- first half versus second half of the day`,
      `- rests and streaks, and what the schedule did for or against them (tough opponents, repeated partners, long rests)`,
      `- today versus their all-time and last-3-months form`,
      `- 3 concrete things to work on, each tied to games above`,
      NOTE_SMALL,
      `The "FOCUS DATA" blocks at the end are worked out from the games and are exact; use them rather than recounting.`,
    );
  }
  if (question) {
    lines.push(
      names.length > 0
        ? `Specific question from the group (answer it inside the focus section${names.length > 1 ? "s" : ""}): "${question}"`
        : `Main request from the group: "${question}". Answer this first, then give the group view (the five points above) in 8 lines or fewer.`,
    );
  }
  return lines.join("\n");
}

const roundList = (rs) => rs.map((r) => `R${r}`).join(", ");
// games named with their court, so two games in one round stay apart
const gameList = (gs) =>
  gs.map((g) => `R${g.round} C${g.court ?? "?"}`).join(", ");

// How often the team with the higher pre-date average won, and whether a
// bigger gap went with a bigger margin. Decided games only.
function predictionText(recs) {
  const tally = (key) => {
    const names = {
      all: ["preA", "preB"],
      "3m": ["pre3mA", "pre3mB"],
      pair: ["pairA", "pairB"],
    };
    const [a, b] = names[key];
    const rows = recs.filter((r) => r.side && r[a] != null && r[b] != null);
    const won = [];
    const lost = [];
    const level = [];
    const xs = [];
    const ys = [];
    rows.forEach((r) => {
      if (r[a] === r[b]) level.push(r);
      else {
        const fav = r[a] > r[b] ? "A" : "B";
        if (fav === r.side) won.push(r);
        else lost.push(r);
      }
      if (r.margin !== null) {
        xs.push(Math.abs(r[a] - r[b]));
        ys.push(r.margin);
      }
    });
    let corr = null;
    if (xs.length >= 4) {
      const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
      const my = ys.reduce((s, v) => s + v, 0) / ys.length;
      let sxy = 0;
      let sxx = 0;
      let syy = 0;
      xs.forEach((x, i) => {
        sxy += (x - mx) * (ys[i] - my);
        sxx += (x - mx) ** 2;
        syy += (ys[i] - my) ** 2;
      });
      if (sxx > 0 && syy > 0) corr = sxy / Math.sqrt(sxx * syy);
    }
    const clear = won.length + lost.length;
    if (rows.length === 0) return "no figures available";
    return (
      `favourite won ${won.length} of ${clear} games with a clear favourite` +
      (lost.length ? ` (favourite lost: ${gameList(lost)})` : "") +
      (level.length ? `; level figures: ${gameList(level)}` : "") +
      (corr !== null
        ? `; gap vs margin correlation ${corr.toFixed(2)} over ${xs.length} games`
        : "")
    );
  };
  return [
    "Predictions (computed; decided games only; favourite = team with the higher average; use these counts, do not recount):",
    `- All-time figure (preA/preB): ${tally("all")}`,
    `- Last-3-months figure (pre3mA/pre3mB): ${tally("3m")}`,
    `- Pair-history figure (pairA/pairB): ${tally("pair")}`,
  ];
}

function baselines(overallData, recentData) {
  const mk = (rows) => {
    const m = {};
    (rows || []).forEach((r) => {
      const n = (r.name || r.player_name || "").toLowerCase();
      if (n) {
        m[n] = {
          m: Number(r.matches ?? r.total_matches ?? 0),
          p: Number(r.win_pct ?? 0),
        };
      }
    });
    return m;
  };
  return { overall: mk(overallData), recent: mk(recentData) };
}

const gms = (n) => `${n} game${n === 1 ? "" : "s"}`;
const rec = (w, l) => `W${w} L${l}`;

function focusDataText(id, recs, lastRoundNo, nameOf, stats, bl) {
  const name = nameOf(id);
  const mine = recs.filter((r) => r.A.includes(id) || r.B.includes(id));
  const half = Math.ceil(lastRoundNo / 2);
  const lines = [`FOCUS DATA: ${name}`];

  const b = bl.overall[name.toLowerCase()];
  const r = bl.recent[name.toLowerCase()];
  lines.push(
    `Before this date: all-time ${b ? `${b.p.toFixed(1)}% (${b.m}M) [${classifyPlayer(b.p, b.m)}]` : "no data"}; last 3 months ${r ? `${r.p.toFixed(1)}% (${r.m}M)` : "no data"}.`,
  );

  const partner = new Map();
  const opp = new Map();
  let h1 = { w: 0, l: 0 };
  let h2 = { w: 0, l: 0 };
  const gameLines = mine.map((g) => {
    const onA = g.A.includes(id);
    const mates = (onA ? g.A : g.B).filter((x) => x !== id);
    const foes = onA ? g.B : g.A;
    const my = onA ? "A" : "B";
    const won = g.side ? g.side === my : null;
    const mg =
      g.margin === null || won === null ? null : won ? g.margin : -g.margin;
    mates.forEach((x) => {
      const t = partner.get(x) || { n: 0, w: 0, l: 0, mg: 0, mn: 0 };
      t.n++;
      if (won !== null) won ? t.w++ : t.l++;
      if (mg !== null) {
        t.mg += mg;
        t.mn++;
      }
      partner.set(x, t);
    });
    foes.forEach((x) => {
      const t = opp.get(x) || { n: 0, w: 0, l: 0 };
      t.n++;
      if (won !== null) won ? t.w++ : t.l++;
      opp.set(x, t);
    });
    if (won !== null) {
      const h = g.round <= half ? h1 : h2;
      won ? h.w++ : h.l++;
    }
    const pre = onA ? [g.preA, g.preB] : [g.preB, g.preA];
    const pre3 = onA ? [g.pre3mA, g.pre3mB] : [g.pre3mB, g.pre3mA];
    const pair = onA ? [g.pairA, g.pairB] : [g.pairB, g.pairA];
    const preTxt =
      (pre[0] !== null && pre[1] !== null
        ? `; pre-date team win% ${pre[0]} vs ${pre[1]}`
        : "") +
      (pre3[0] !== null && pre3[1] !== null
        ? `; last-3-months team win% ${pre3[0]} vs ${pre3[1]}`
        : "") +
      (pair[0] !== null && pair[1] !== null
        ? `; pair-history win% ${pair[0]} vs ${pair[1]}`
        : "");
    const res =
      won === null
        ? "pending"
        : `${won ? "won" : "lost"}${mg !== null ? ` (${mg > 0 ? "+" : ""}${mg})` : ""}`;
    return `- R${g.round} C${g.court}: with ${mates.map(nameOf).join(" & ")} vs ${foes.map(nameOf).join(" & ")}: ${res}${preTxt}`;
  });
  lines.push(`Games (${mine.length}):`, ...gameLines);

  const avg = (t) =>
    t.mn
      ? `, avg margin ${(t.mg / t.mn > 0 ? "+" : "") + (t.mg / t.mn).toFixed(1)}`
      : "";
  lines.push(
    "With each partner:",
    ...[...partner.entries()]
      .sort((a, c) => c[1].n - a[1].n)
      .map(
        ([x, t]) => `- ${nameOf(x)}: ${gms(t.n)}, ${rec(t.w, t.l)}${avg(t)}`,
      ),
    "Against each opponent (games where on the other side):",
    ...[...opp.entries()]
      .sort((a, c) => c[1].n - a[1].n)
      .map(([x, t]) => `- ${nameOf(x)}: ${gms(t.n)}, ${rec(t.w, t.l)}`),
    `Halves: rounds 1-${half}: ${rec(h1.w, h1.l)}; rounds ${half + 1}-${lastRoundNo}: ${rec(h2.w, h2.l)}.`,
    `Schedule: ${stats.rests} rests, longest run of games ${stats.maxPlayRun}, longest rest ${stats.maxRestRun}, first round ${stats.first}.`,
  );
  return lines.join("\n");
}

// How the focus players did together and against each other
function betweenText(ids, recs, nameOf) {
  const lines = ["FOCUS DATA: between the selected players"];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i];
      const b = ids[j];
      let tg = { n: 0, w: 0, l: 0 };
      let vs = { n: 0, aw: 0, bw: 0 };
      recs.forEach((g) => {
        const aA = g.A.includes(a);
        const aB = g.B.includes(a);
        const bA = g.A.includes(b);
        const bB = g.B.includes(b);
        if (!(aA || aB) || !(bA || bB)) return;
        if ((aA && bA) || (aB && bB)) {
          tg.n++;
          if (g.side) (g.side === "A") === aA ? tg.w++ : tg.l++;
        } else {
          vs.n++;
          if (g.side) (g.side === "A") === aA ? vs.aw++ : vs.bw++;
        }
      });
      lines.push(
        `- ${nameOf(a)} & ${nameOf(b)}: as partners ${gms(tg.n)}${tg.n ? ` (${rec(tg.w, tg.l)})` : ""}; as opponents ${gms(vs.n)}${vs.n ? ` (${nameOf(a)} won ${vs.aw}, ${nameOf(b)} won ${vs.bw})` : ""}`,
      );
    }
  }
  return lines.join("\n");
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
  recentData = [],
  pairingData = [],
  focusIds = [],
  focusQuestion = "",
  htmlReport = true,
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
  // Win% each pair had together before the date (needs 5 matches together)
  const pairBase = {};
  (pairingData || []).forEach((r) => {
    const a = (r.name_a || "").toLowerCase();
    const b = (r.name_b || "").toLowerCase();
    const m = Number(r.matches ?? 0);
    if (a && b && m >= 5) {
      pairBase[pairKey(a, b)] = Math.round((Number(r.wins ?? 0) / m) * 100);
    }
  });
  const teamPair = (ids) => {
    const v = pairBase[pairKey(...ids.map((id) => nameOf(id).toLowerCase()))];
    return v === undefined ? null : v;
  };
  // Same idea with last-3-months win% (needs 5 matches in those months)
  const recentBase = baselines([], recentData).recent;
  const teamPre3m = (ids) => {
    const known = ids
      .map((id) => recentBase[nameOf(id).toLowerCase()])
      .filter((b) => b && b.m >= 5);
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
        restRounds: [],
        earlyRounds: [],
      });
    }
    return players.get(id);
  };
  const mates = new Map();
  const opps = new Map();

  const games = [];
  const recs = []; // one per 2v2 game, for the focus blocks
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
      g.pre3mA = teamPre3m(A);
      g.pre3mB = teamPre3m(B);
      g.pairA = teamPair(A);
      g.pairB = teamPair(B);
      if (side) {
        g.winner = side;
        if (m.score_text) g.score = String(m.score_text).replace(/\s+/g, "");
        if (margin !== null) g.margin = margin;
      } else {
        g.result = "pending";
      }
      if (m.match_rating != null) g.rating = m.match_rating;
      games.push(g);
      if (p.length === 4) {
        recs.push({
          round,
          court: m.court,
          A,
          B,
          side,
          margin,
          preA: g.preA,
          preB: g.preB,
          pre3mA: g.pre3mA,
          pre3mB: g.pre3mB,
          pairA: g.pairA,
          pairB: g.pairB,
        });
      }
    });
  });

  // streaks: walk rounds in order for every player from their first round on
  const allIds = [...players.keys()];
  entries.forEach(([r, gs]) => {
    const round = Number(r);
    const playing = new Set(gs.flatMap((x) => x.player_ids || []));
    allIds.forEach((id) => {
      const s = players.get(id);
      if (s.first === null) return;
      if (round < s.first) {
        s.earlyRounds.push(round);
        return;
      }
      if (playing.has(id)) {
        s.playRun++;
        s.restRun = 0;
        s.maxPlayRun = Math.max(s.maxPlayRun, s.playRun);
      } else {
        s.rests++;
        s.restRounds.push(round);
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
      return `- ${nameOf(s.id)}: ${s.games} games (W${s.wins} L${s.losses}${s.pending ? ` pending ${s.pending}` : ""}${pct !== null ? `, ${pct}%` : ""}${pts}); first round ${s.first}${s.earlyRounds.length ? ` (sat out ${roundList(s.earlyRounds)} before the first game: counted as arriving late, not as rests)` : ""}; rests ${s.rests}${s.restRounds.length ? ` (${roundList(s.restRounds)})` : ""}; longest run of games ${s.maxPlayRun}; longest rest ${s.maxRestRun}`;
    });

  const predictionLines = predictionText(recs);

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

  const focus = (focusIds || []).filter((id) => players.has(id));
  const question = (focusQuestion || "").trim();
  const parts = [`BADMINTON SCHEDULE ANALYSIS: ${date}`, "", INSTRUCTIONS];
  if (focus.length > 0 || question) {
    parts.push("", focusInstructions(focus, question, nameOf));
  }
  if (extraRules && extraRules.trim()) {
    parts.push(
      "",
      "EXTRA RULES USED WHEN THIS SCHEDULE WAS MADE",
      extraRules.trim(),
    );
  }
  parts.push("", htmlReport ? HTML_FORMAT : TEXT_FORMAT);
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
    ...predictionLines,
    "",
    "Teammate pairs (times together, wins and losses):",
    ...mateLines,
    "",
    "Opponent pairs (times against each other):",
    ...oppLines,
  );
  if (focus.length > 0) {
    const lastRoundNo = entries.length
      ? Number(entries[entries.length - 1][0])
      : 0;
    const bl = baselines(overallData, recentData);
    focus.forEach((id) => {
      parts.push(
        "",
        focusDataText(id, recs, lastRoundNo, nameOf, players.get(id), bl),
      );
    });
    if (focus.length > 1) {
      parts.push("", betweenText(focus, recs, nameOf));
    }
  }
  if (htmlReport) {
    parts.push(
      "",
      "Reminder: render the report as a live HTML preview/Canvas or a downloadable .html file, as described in OUTPUT FORMAT above. Do NOT output raw HTML in a code block.",
    );
  }
  return parts.join("\n");
}
