// src/pages/ScoreboardPage.jsx
import React, {
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  fetchPlayerTotalsForDate,
  fetchPlayerTotalsForRange,
  fetchSessionDates,
  fetchPlayerSessionCounts,
  exportFullMatchAnalysis,
} from "../api/supabase-actions";
import {
  SkipEndIcon,
  BroomIcon,
  FilterIcon,
  ExportSparkleIcon,
  CopyIcon,
  CheckIcon,
  SpinnerIcon,
} from "../components/ButtonIcons";
import DateField from "../components/DateField";

// ── Helpers ───────────────────────────────────────────────────────────────────

function normalizeRow(row) {
  return {
    id: row.id ?? row.player_id ?? row.name ?? JSON.stringify(row),
    name: row.name ?? row.player_name ?? "Unknown",
    matches: Number(row.matches ?? row.total_matches ?? 0),
    wins: Number(row.wins ?? 0),
    win_pct: Number(row.win_pct ?? 0),
  };
}

const rankColor = (i) =>
  i === 0
    ? "#b87000"
    : i === 1
      ? "#636e7b"
      : i === 2
        ? "#953800"
        : "var(--muted2)";

const nameLinkStyle = {
  background: "none",
  border: "none",
  padding: 0,
  cursor: "pointer",
  fontFamily: "inherit",
  textAlign: "left",
  textDecoration: "underline",
  textDecorationColor: "rgba(0,0,0,0.2)",
  textDecorationStyle: "dotted",
  textUnderlineOffset: 3,
};

// Format date as "12 Jan 2026"
function fmtDateShort(d) {
  if (!d) return "";
  return new Date(d + "T00:00:00").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

// Current year and last year for preset labels
const THIS_YEAR = new Date().getFullYear();
const LAST_YEAR = THIS_YEAR - 1;

// Local calendar date as YYYY-MM-DD (not UTC, so Stockholm evenings stay correct)
function toLocalISO(d) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

// Rolling window ending today and starting n months earlier (e.g. 28 Nov ->
// 28 Dec for 1 month). A day that does not exist in the earlier month (31 Mar
// minus 1 month) is clamped to that month's last day. Evaluated when the
// filter is applied, so the window moves forward day by day.
function rollingMonthsFilter(n) {
  const today = new Date();
  const first = new Date(today.getFullYear(), today.getMonth() - n, 1);
  const lastDay = new Date(
    first.getFullYear(),
    first.getMonth() + 1,
    0,
  ).getDate();
  const start = new Date(
    first.getFullYear(),
    first.getMonth(),
    Math.min(today.getDate(), lastDay),
  );
  return {
    type: "range",
    start: toLocalISO(start),
    end: toLocalISO(today),
    label: `Last ${n} ${n === 1 ? "month" : "months"}`,
  };
}

// Build p_start / p_end from a filter descriptor
function dateRangeFromFilter(filter) {
  switch (filter.type) {
    case "all":
      return { p_start: null, p_end: null };
    case "year":
      return {
        p_start: `${filter.year}-01-01`,
        p_end: `${filter.year}-12-31`,
      };
    case "sessions":
      // resolved async — caller passes already-resolved start/end
      return { p_start: filter.start, p_end: filter.end };
    case "range":
      return { p_start: filter.start || null, p_end: filter.end || null };
    default:
      return { p_start: null, p_end: null };
  }
}

// Human-readable label for the leaderboard card header
function filterLabel(filter) {
  switch (filter.type) {
    case "all":
      return "Overall (all time)";
    case "year":
      return `Overall — ${filter.year}`;
    case "sessions":
      return `Last ${filter.n} sessions`;
    case "range":
      if (filter.label) return filter.label;
      if (filter.start && filter.end) return `${filter.start} → ${filter.end}`;
      if (filter.start) return `From ${filter.start}`;
      if (filter.end) return `Until ${filter.end}`;
      return "Custom range";
    default:
      return "Overall";
  }
}

// Comparison period label for the rank movement tooltip
function comparisonLabel(filter) {
  switch (filter.type) {
    case "sessions":
      return `prior ${filter.n} sessions`;
    case "year":
      return `${filter.year - 1}`;
    case "range": {
      if (!filter.start || !filter.end) return "prior period";
      const ms = new Date(filter.end) - new Date(filter.start);
      const days = Math.round(ms / 86400000);
      const compEnd = new Date(new Date(filter.start) - 86400000)
        .toISOString()
        .slice(0, 10);
      const compStart = new Date(new Date(filter.start) - ms - 86400000)
        .toISOString()
        .slice(0, 10);
      return `${compStart} → ${compEnd}`;
    }
    default:
      return null;
  }
}

// ── Analysis prompt — copied to clipboard via "Copy Analysis Prompt" button ──
// Source: Badminton Performance Analysis Prompt Version 2
// The HOW TO USE section is omitted — users specify the player themselves.
const ANALYSIS_PROMPT = `==============================================================
BADMINTON PERFORMANCE ANALYSIS PROMPT
==============================================================

DEFINITION OF TERMS
--------------------
Throughout this prompt, "PLAYER_NAME" refers to the specific
player being analysed. Before running this analysis, the user
will specify who PLAYER_NAME is — for example:
  "Treat PLAYER_NAME as Nagu"
  "Treat PLAYER_NAME as James and Bikram — generate a
   separate report for each"

All references to PLAYER_NAME below apply to each named
individual in turn.

==============================================================
ROLE
==============================================================

You are an expert badminton performance analyst. Produce a
comprehensive, evidence-based performance report for
PLAYER_NAME, using only the structured JSON dataset that
follows this prompt.

==============================================================
UNDERSTANDING THE JSON STRUCTURE
==============================================================

The JSON contains:

  meta            — Dataset info, date range, generation date,
                    total match count.

  rules           — Thresholds and field definitions, including:
                    · min_pair_matches  — minimum matches a
                      pair must have played together before
                      being included in pair analysis.
                    · match_rating      — definition of the
                      optional 1–5 star rating field on each
                      match (see MATCH RATING section below).
                    · authoritative_sections — states which
                      section is authoritative for which
                      purpose.

  players         — Full list of all players in the group.

  match_history   — Every completed match in the date range.
                    Each match has: team_A, team_B, winners,
                    score, match_date, match_rating.

  pairing_stats   — Pre-computed win/loss records for player
                    pairs. Each entry has: player, partner,
                    wins, losses, matches, win_pct.
                    ⚠ NOTE: This section is ONE-DIRECTIONAL.
                    Each pair appears only once, filed under
                    one player's name. See the CRITICAL
                    PARTNERSHIP RULE below.

==============================================================
SCORE INTERPRETATION  —  READ CAREFULLY
==============================================================

  · The score format is always: "winning_points-losing_points"
    Example: "21-12" means the winning team scored 21 and the
    losing team scored 12.

  · The score always represents the result from the WINNING
    TEAM's perspective, regardless of whether that team is
    listed as team_A or team_B.

  · If a score is present:
    — Calculate the margin (winning points minus losing points)
    — Classify margins:
        Narrow   : 1–4 points
        Moderate : 5–7 points
        Dominant : 8+ points
    — Identify patterns of narrow losses or decisive wins.

  · If a score is absent or null:
    — Do NOT assume closeness or margin.
    — Do NOT infer match quality from score alone.

  · Scores above 21 (e.g. 22-20, 24-22, 25-23) indicate
    extended play — treat these as narrow/competitive
    regardless of point difference.

  · NEVER reinterpret the score based on team order.
    Trust that it is already winner-first.

==============================================================
MATCH RATING  —  NEW FIELD
==============================================================

Each match may include a "match_rating" field (integer 1–5)
or null. The rating scale and null meaning are defined inside
rules.match_rating in the JSON. Always read that definition
first — do not assume a fixed scale.

Current scale (as defined in rules.match_rating):
  1 = Easy win — the losing team offered little resistance.
  5 = Well-fought and intense — both teams were competitive
      throughout. Reflects perceived match quality regardless
      of the scoreline.
  null = No rating given — not an indicator of quality.

How to use match_rating in analysis:
  · It is a SUPPLEMENTARY signal — use it to enrich score
    margin interpretation, not replace it.
  · A high-rated match (4–5) with a narrow score confirms
    genuine competition.
  · A high-rated match with a wide score suggests one team
    dominated a tough opponent.
  · A low-rated match (1–2) with a narrow score suggests
    the losing team stopped competing rather than a close
    contest.
  · null ratings are common — especially for older data —
    so never penalise or discount a match solely because
    it lacks a rating.
  · When rating data is sparse, state this explicitly and
    do not over-interpret the available ratings.
  · Do NOT use match_rating to override score margin facts.
    Use it only to add context.

==============================================================
CRITICAL PARTNERSHIP RULE  —  SYMMETRIC SCAN REQUIRED
==============================================================

The pairing_stats section is ONE-DIRECTIONAL. Each pair is
recorded only once, assigned to one player as "player" and
the other as "partner". This means:

  A pair like (Nagu + Krishna) may be stored under "Krishna"
  not under "Nagu". If you only read Nagu's entries, you will
  miss this partnership entirely.

YOU MUST ALWAYS DO A SYMMETRIC SCAN:

  Step 1 — Search pairing_stats for ALL entries where EITHER:
             player = PLAYER_NAME   OR
             partner = PLAYER_NAME

  Step 2 — Also scan match_history directly to find every
            partner PLAYER_NAME has played alongside.
            Count matches, wins, and losses from raw match data.

  Step 3 — Cross-reference both sources.
            · If a pair appears in pairing_stats (either
              direction): use those numbers as authoritative.
            · If a pair appears in match_history but NOT in
              pairing_stats at all: compute the record from
              match_history.

  Step 4 — Apply the min_pair_matches threshold AFTER this
            full symmetric scan — never before.

  Step 5 — State the total number of qualifying partnerships
            found via this symmetric scan at the start of
            Section 2 of the report.

Skipping the symmetric scan is the single most common cause
of incomplete partnership tables. Do not skip it.

==============================================================
ANALYSIS RULES  —  STRICT
==============================================================

  1. Base ALL conclusions strictly on the provided JSON.
     Do NOT invent players, outcomes, scores, or statistics.

  2. Numeric values in pairing_stats (wins, losses, win_pct)
     are authoritative. Do NOT contradict them with narrative.

  3. Apply min_pair_matches from rules.thresholds to decide
     which pairs qualify for pair chemistry analysis.

  4. If data is insufficient for a conclusion, state that
     explicitly rather than speculating.

  5. Distinguish between the full historical record and
     recent scored-match trends. Do not conflate them.

  6. match_rating enriches interpretation — it does not
     override score or outcome data.

  7. If the date range covers only a small number of sessions
     or matches, be appropriately cautious about conclusions
     and flag the limited sample size.

==============================================================
REPORT STRUCTURE
==============================================================

Produce the following sections in order. Do not skip any.

--------------------------------------------------------------
1. EXECUTIVE SUMMARY
--------------------------------------------------------------

Concise bullet-point highlights only:

  · PLAYER_NAME's overall record in this dataset (W-L, win%)
  · How PLAYER_NAME compares to group average win rate
  · Number of qualifying partnerships found (symmetric scan)
  · Strongest and weakest qualifying partnerships
  · Key opponent advantages and disadvantages
  · Whether scored matches show dominant, moderate, or close
    patterns
  · Match rating highlights if ratings are present
  · Any critical flags (e.g., very small sample, volatile form)

--------------------------------------------------------------
2. INDIVIDUAL PLAYER ANALYSIS
--------------------------------------------------------------

Player: PLAYER_NAME

  2a. Overall Performance
  2b. Qualifying Partnership Count
  2c. Consistency Assessment
  2d. Partner Impact
  2e. Opponent Impact
  2f. Score Margin Insight (with match_rating context)
  2g. Strength Patterns
  2h. Weakness Patterns

--------------------------------------------------------------
3. PAIR CHEMISTRY ANALYSIS
--------------------------------------------------------------

Only for pairs meeting min_pair_matches threshold.
Found via symmetric scan only.

--------------------------------------------------------------
4. OPPONENT & RIVALRY ANALYSIS
--------------------------------------------------------------

--------------------------------------------------------------
5. TEMPORAL & TREND ANALYSIS
--------------------------------------------------------------

--------------------------------------------------------------
6. SYSTEMIC PATTERNS
--------------------------------------------------------------

--------------------------------------------------------------
7. STRATEGIC RECOMMENDATIONS
--------------------------------------------------------------

==============================================================
OUTPUT REQUIREMENTS
==============================================================

  · Use clear headings and bullet points throughout.
  · Do NOT reproduce raw match lists or repeat every score.
  · Use evidence-based language throughout.
  · Always distinguish conclusions based on:
    (a) full historical pairing_stats
    (b) recent scored match_history
    (c) match_rating context (supplementary only)
  · When rating data is sparse, say so and limit conclusions.
  · Scores above 21 = extended play = narrow contest.
  · State the qualifying partnership count in Section 2b.

==============================================================
PRE-FLIGHT VALIDATION  —  DO THIS BEFORE WRITING
==============================================================

  ☐ Symmetric scan completed for PLAYER_NAME.
  ☐ match_history cross-checked for additional partners.
  ☐ Qualifying partnership count determined and stated.
  ☐ min_pair_matches threshold applied AFTER scan.
  ☐ Score interpretation is winner-first throughout.
  ☐ match_rating used as supplementary context only.
  ☐ No narrative contradicts numeric pairing_stats values.
  ☐ Extended-play scores (above 21) treated as narrow.
  ☐ Sample size flagged if fewer than 3 sessions or 15 matches.

==============================================================
The JSON data follows immediately after this prompt or will be attached to the chat.
==============================================================`;

// ── Copy prompt button — clipboard only, no download ─────────────────────────
// Icon button: copy icon, then a green check for ~2.5 s after a successful copy.
function CopyPromptButton() {
  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef(null);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(ANALYSIS_PROMPT);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      alert("Could not copy automatically. Please copy the prompt manually.");
    }
  }
  return (
    <>
      <button
        type="button"
        className={`btn small${copied ? " is-done" : ""}`}
        onClick={handleCopy}
        aria-label="Copy analysis prompt"
        title="Copy analysis prompt"
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {copied ? "Analysis prompt copied" : ""}
      </span>
    </>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

// ── Icons for the Session spotlight buttons (stroke 2, currentColor) ────────
function SpotlightIcon({ children }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const SearchIcon = () => (
  <SpotlightIcon>
    <circle cx="11" cy="11" r="7" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
  </SpotlightIcon>
);

export default function ScoreboardPage() {
  const navigate = useNavigate();

  // ── Filter state ───────────────────────────────────────────────────────────
  // filter descriptor drives the top leaderboard
  // { type: "all" | "year" | "sessions" | "range", ...extras }
  const [filter, setFilter] = useState({ type: "all" });

  // For the dropdown selection before applying
  const [periodSel, setPeriodSel] = useState("all"); // dropdown value
  const [customMode, setCustomMode] = useState("sessions"); // "sessions" | "range"
  const [customN, setCustomN] = useState("10");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  // ── Data state ─────────────────────────────────────────────────────────────
  const [overall, setOverall] = useState([]);
  const [comparison, setComparison] = useState([]); // prior period for rank movement
  const [sessionCounts, setSessionCounts] = useState({}); // player_id → sessions attended
  const [totalSessions, setTotalSessions] = useState(0); // total sessions in period
  const [resolvedRange, setResolvedRange] = useState(null); // { start, end } for sessions filter
  const [byDate, setByDate] = useState([]);
  // The date the rows in byDate were actually loaded for. `date` is the input's
  // current value and can run ahead of it (or behind, if responses overlap), so
  // the 🤝 link uses this one.
  const [loadedDate, setLoadedDate] = useState("");
  const [date, setDate] = useState("");
  const [loadingTop, setLoadingTop] = useState(false);
  const [loadingDate, setLoadingDate] = useState(false);
  // Request counters: a response is applied only if it is still the latest
  // request of its kind (same pattern as PairingStats' loadSeq). Without this,
  // overlapping responses can land out of order and leave the rows, loadedDate
  // and the Overall table describing an older request than the one on screen.
  const topSeq = useRef(0);
  const dateSeq = useRef(0); // shared by loadByDate, loadLatest and Clear
  const dateRef = useRef(""); // latest value of `date`, for effects and event handlers
  const [error, setError] = useState(null);
  const [sortKey, setSortKey] = useState("wins");
  const [sortDir, setSortDir] = useState("desc");
  const [sortKey2, setSortKey2] = useState("wins");
  const [sortDir2, setSortDir2] = useState("desc");

  // Cache session dates to avoid repeat RPC calls
  const sessionDatesCache = useRef({});

  // Show attendance fraction only for bounded session/range filters
  const showAttendance = filter.type === "sessions" || filter.type === "range";

  // ── Resolve "last N sessions" → actual date range ──────────────────────────
  async function resolveSessionRange(n) {
    if (sessionDatesCache.current[n]) return sessionDatesCache.current[n];
    const { data, error } = await fetchSessionDates(n);
    if (error) throw error;
    const dates = (data || []).map((r) => r.match_date).sort();
    const range = {
      start: dates[0] || null,
      end: dates[dates.length - 1] || null,
    };
    sessionDatesCache.current[n] = range;
    return range;
  }

  // ── Resolve comparison period date range ───────────────────────────────────
  async function resolveComparisonRange(f) {
    switch (f.type) {
      case "sessions": {
        // fetch 2×N sessions, comparison = sessions N+1 … 2N
        const { data } = await fetchSessionDates(f.n * 2);
        const dates = (data || []).map((r) => r.match_date).sort();
        const compDates = dates.slice(0, dates.length - f.n); // older half
        if (compDates.length === 0) return null;
        return {
          p_start: compDates[0],
          p_end: compDates[compDates.length - 1],
        };
      }
      case "year":
        return { p_start: `${f.year - 1}-01-01`, p_end: `${f.year - 1}-12-31` };
      case "range": {
        if (!f.start || !f.end) return null;
        const ms = new Date(f.end) - new Date(f.start);
        const compEnd = new Date(new Date(f.start) - 86400000)
          .toISOString()
          .slice(0, 10);
        const compStart = new Date(new Date(f.start) - ms - 86400000)
          .toISOString()
          .slice(0, 10);
        return { p_start: compStart, p_end: compEnd };
      }
      default:
        return null;
    }
  }

  // ── Load top leaderboard ───────────────────────────────────────────────────
  const loadTop = useCallback(
    async (f = filter) => {
      const seq = ++topSeq.current;
      setLoadingTop(true);
      setError(null);
      try {
        // Resolve date range
        let p_start, p_end;
        if (f.type === "sessions") {
          const range = await resolveSessionRange(f.n);
          if (seq !== topSeq.current) return; // superseded by a newer load
          p_start = range.start;
          p_end = range.end;
          // store resolved dates back into filter for comparison
          f = { ...f, start: p_start, end: p_end };
          setResolvedRange({ start: p_start, end: p_end });
        } else {
          ({ p_start, p_end } = dateRangeFromFilter(f));
          setResolvedRange(null); // not needed for other filter types
        }

        // Main fetch
        const { data, error } = await fetchPlayerTotalsForRange(p_start, p_end);
        if (seq !== topSeq.current) return;
        if (error) throw error;
        setOverall((data || []).map(normalizeRow));

        // Session attendance counts — only for sessions/range filter types
        if (f.type === "sessions" || f.type === "range") {
          const { data: scData } = await fetchPlayerSessionCounts(
            p_start,
            p_end,
          );
          if (seq !== topSeq.current) return;
          const countMap = {};
          let maxSessions = 0;
          for (const row of scData || []) {
            countMap[row.player_id] = Number(row.session_count);
            if (Number(row.session_count) > maxSessions)
              maxSessions = Number(row.session_count);
          }
          setSessionCounts(countMap);
          setTotalSessions(maxSessions); // max attended = total possible for this period
        } else {
          setSessionCounts({});
          setTotalSessions(0);
        }

        // Comparison fetch (for rank movement) — all types except "all"
        if (f.type !== "all") {
          const compRange = await resolveComparisonRange(f);
          if (seq !== topSeq.current) return;
          if (compRange) {
            const { data: cdata } = await fetchPlayerTotalsForRange(
              compRange.p_start,
              compRange.p_end,
            );
            if (seq !== topSeq.current) return;
            setComparison((cdata || []).map(normalizeRow));
          } else {
            setComparison([]);
          }
        } else {
          setComparison([]);
        }
      } catch (err) {
        if (seq !== topSeq.current) return;
        setError(err);
        setOverall([]);
        setComparison([]);
      } finally {
        if (seq === topSeq.current) setLoadingTop(false);
      }
    },
    [filter],
  ); // eslint-disable-line

  // ── Load by date (bottom table) ────────────────────────────────────────────
  // Stable identity on purpose: it must not depend on `date`. If it did, every
  // date change would re-create it, re-run the page-load effect below and
  // reload the Overall table (collapsing the page and jumping the scroll) and
  // load the by-date rows a second time. Callers always pass the date.
  const loadByDate = useCallback(
    async (d) => {
      const seq = ++dateSeq.current;
      if (!d) {
        setByDate([]);
        setLoadedDate("");
        setLoadingDate(false);
        return;
      }
      setLoadingDate(true);
      setError(null);
      try {
        const { data, error } = await fetchPlayerTotalsForDate(d);
        if (seq !== dateSeq.current) return; // a newer request superseded this one
        if (error) throw error;
        setByDate((data || []).map(normalizeRow));
        setLoadedDate(d);
      } catch (err) {
        if (seq !== dateSeq.current) return;
        setError(err);
        setByDate([]);
        setLoadedDate("");
      } finally {
        if (seq === dateSeq.current) setLoadingDate(false);
      }
    },
    [],
  );

  // ── Jump to the newest session date ────────────────────────────────────────
  async function loadLatest() {
    const seq = dateSeq.current; // snapshot, not a bump: don't cancel a load already in flight
    const { data, error } = await fetchSessionDates(1);
    // If the user picked or cleared a date while this was in flight, theirs wins.
    if (seq !== dateSeq.current) return;
    if (error) {
      setError(error);
      return;
    }
    // YYYY-MM-DD strings sort lexically, so the max is the newest date
    const latest = (data || []).map((r) => r.match_date).sort().pop();
    if (!latest) return;
    setDate(latest);
    loadByDate(latest);
  }

  // Keeps "the current date" available to the page-load effect and the
  // scores-changed handler without making them depend on it. Declared before
  // that effect so it is already up to date whenever the effect runs.
  useEffect(() => {
    dateRef.current = date;
  }, [date]);

  // Runs on mount and when the period filter changes (loadTop's identity
  // follows `filter`), not when the date changes.
  useEffect(() => {
    loadTop();
    if (dateRef.current) loadByDate(dateRef.current);
    const onChanged = () => {
      loadTop();
      if (dateRef.current) loadByDate(dateRef.current);
    };
    window.addEventListener("scores-changed", onChanged);
    return () => window.removeEventListener("scores-changed", onChanged);
  }, [loadTop, loadByDate]);

  // ── Apply filter from dropdown / custom inputs ────────────────────────────
  function applyFilter() {
    let f;
    if (periodSel === "all") {
      f = { type: "all" };
    } else if (periodSel.startsWith("months")) {
      f = rollingMonthsFilter(parseInt(periodSel.replace("months", ""), 10));
    } else if (periodSel === "thisyear") {
      f = { type: "year", year: THIS_YEAR };
    } else if (periodSel === "lastyear") {
      f = { type: "year", year: LAST_YEAR };
    } else if (periodSel === "custom") {
      if (customMode === "sessions") {
        const n = Math.max(1, parseInt(customN, 10) || 10);
        f = { type: "sessions", n };
      } else {
        f = { type: "range", start: customFrom || null, end: customTo || null };
      }
    } else if (periodSel.startsWith("last")) {
      const n = parseInt(periodSel.replace("last", ""), 10);
      f = { type: "sessions", n };
    } else {
      f = { type: "all" };
    }
    setFilter(f);
    loadTop(f);
  }

  // ── Rank movement (Option B) ───────────────────────────────────────────────
  // Build a map of player id → rank in comparison period
  const compRankMap = useMemo(() => {
    const sorted = [...comparison].sort(
      (a, b) => b.wins - a.wins || b.win_pct - a.win_pct,
    );
    const map = {};
    sorted.forEach((r, i) => {
      map[r.id] = i + 1;
    });
    return map;
  }, [comparison]);

  function rankMovement(row, currentRank) {
    if (comparison.length === 0) return null;
    const prev = compRankMap[row.id];
    if (prev == null)
      return {
        symbol: "new",
        color: "var(--primary)",
        title: "New this period",
      };
    const diff = prev - currentRank; // positive = moved up
    if (diff === 0)
      return {
        symbol: "—",
        color: "var(--muted2)",
        title: `Same rank as ${comparisonLabel(filter)}`,
      };
    if (diff > 0)
      return {
        symbol: `↑${diff}`,
        color: "var(--success)",
        title: `Up ${diff} from ${comparisonLabel(filter)}`,
      };
    return {
      symbol: `↓${Math.abs(diff)}`,
      color: "var(--danger)",
      title: `Down ${Math.abs(diff)} from ${comparisonLabel(filter)}`,
    };
  }

  // ── Sorted rows ────────────────────────────────────────────────────────────
  const sorted1 = useMemo(
    () =>
      [...overall].sort((a, b) =>
        sortDir === "desc" ? b[sortKey] - a[sortKey] : a[sortKey] - b[sortKey],
      ),
    [overall, sortKey, sortDir],
  );
  const sorted2 = useMemo(
    () =>
      [...byDate].sort((a, b) =>
        sortDir2 === "desc"
          ? b[sortKey2] - a[sortKey2]
          : a[sortKey2] - b[sortKey2],
      ),
    [byDate, sortKey2, sortDir2],
  );

  async function exportScores() {
    try {
      // Resolve date range from active filter — same logic as loadTop
      let p_start = null;
      let p_end = null;
      if (filter.type === "sessions" && filter.start && filter.end) {
        p_start = filter.start;
        p_end = filter.end;
      } else if (filter.type === "sessions") {
        // Not yet resolved — resolve now
        const range = await resolveSessionRange(filter.n);
        p_start = range.start;
        p_end = range.end;
      } else {
        const range = dateRangeFromFilter(filter);
        p_start = range.p_start;
        p_end = range.p_end;
      }

      const { data, error } = await exportFullMatchAnalysis(p_start, p_end);
      if (error) throw error;

      // Build a descriptive filename reflecting the active period
      const suffix =
        filter.type === "all"
          ? "all-time"
          : filterLabel(filter)
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/(^-|-$)/g, "");

      const blob = new Blob(
        ["### GPT ANALYSIS DATA\n" + JSON.stringify(data)],
        { type: "text/plain" },
      );
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `badminton-analysis-${suffix}-${new Date().toISOString().slice(0, 10)}.txt`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      alert("Export failed.");
    }
  }

  const top = sorted1[0];

  function isUUID(id) {
    return id && /^[0-9a-f-]{36}$/i.test(id);
  }

  // 🤝 → Pairing Stats for this player. pairDate (YYYY-MM-DD) is set for the
  // "Scores — <date>" table only; the Overall table links without a date.
  function PairLink({ row, pairDate }) {
    if (!isUUID(row.id)) return null;
    const label = `Pairing stats for ${row.name}`;
    return (
      <button
        type="button"
        className="pair-link-btn"
        aria-label={label}
        title={label}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          navigate(
            `/pairing-stats?players=${encodeURIComponent(row.id)}` +
              (pairDate ? `&date=${encodeURIComponent(pairDate)}` : ""),
          );
        }}
      >
        🤝
      </button>
    );
  }

  // ── Sort bar ──────────────────────────────────────────────────────────────
  function SortBar({ sk, setSk, sd, setSd }) {
    const btns = [
      { key: "matches", label: "M", title: "Sort by matches played" },
      { key: "wins", label: "W", title: "Sort by wins" },
      { key: "win_pct", label: "Win%", title: "Sort by win percentage" },
    ];
    return (
      <div style={{ display: "flex", gap: 4 }}>
        {btns.map(({ key, label, title }) => {
          const active = sk === key;
          const arrow = active ? (sd === "desc" ? " ↓" : " ↑") : "";
          return (
            <button
              key={key}
              title={title}
              onClick={() => {
                if (sk === key) setSd((d) => (d === "desc" ? "asc" : "desc"));
                else {
                  setSk(key);
                  setSd("desc");
                }
              }}
              style={{
                padding: "3px 7px",
                borderRadius: 6,
                border: "1px solid",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
                fontFamily: "inherit",
                background: active ? "var(--accent-dim)" : "var(--surface)",
                color: active ? "var(--accent)" : "var(--muted)",
                borderColor: active ? "var(--accent-border)" : "var(--border)",
                whiteSpace: "nowrap",
              }}
            >
              {label}
              {arrow}
            </button>
          );
        })}
      </div>
    );
  }

  // ── Desktop table row — includes rank movement column ─────────────────────
  function SBRow({ row, i, pairDate }) {
    const pct = Math.min(100, Math.max(0, row.win_pct));
    const canLink = isUUID(row.id);
    const mv = rankMovement(row, i + 1);
    return (
      <tr
        style={{
          background: i % 2 === 0 ? "var(--surface)" : "var(--surface2)",
        }}
      >
        <td
          style={{
            padding: "8px 8px",
            fontWeight: 800,
            fontSize: 14,
            color: rankColor(i),
          }}
        >
          {i + 1}
        </td>
        {/* Rank movement */}
        {comparison.length > 0 && (
          <td style={{ padding: "8px 4px", textAlign: "center", minWidth: 32 }}>
            {mv && (
              <span
                title={mv.title}
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  color: mv.color,
                  whiteSpace: "nowrap",
                }}
              >
                {mv.symbol}
              </span>
            )}
          </td>
        )}
        {/* Attendance column — sessions/range filter only */}
        {showAttendance && (
          <td style={{ padding: "8px 4px", textAlign: "center", minWidth: 36 }}>
            {sessionCounts[row.id] != null ? (
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  whiteSpace: "nowrap",
                  color:
                    sessionCounts[row.id] === totalSessions
                      ? "var(--success)"
                      : sessionCounts[row.id] >= totalSessions * 0.7
                        ? "var(--muted)"
                        : "var(--danger)",
                }}
                title={`Attended ${sessionCounts[row.id]} of ${totalSessions} sessions`}
              >
                {sessionCounts[row.id]}/{totalSessions}
              </span>
            ) : (
              <span style={{ fontSize: 10, color: "var(--muted2)" }}>—</span>
            )}
          </td>
        )}
        <td style={{ padding: "8px 8px", fontWeight: 700, fontSize: 13 }}>
          {canLink ? (
            <button
              style={{
                ...nameLinkStyle,
                fontWeight: 700,
                fontSize: 13,
                color: "var(--text)",
              }}
              onClick={() => navigate(`/players/${row.id}?from=scoreboard`)}
              title={`View ${row.name}'s profile`}
            >
              {row.name}
            </button>
          ) : (
            row.name
          )}
        </td>
        <td
          style={{
            padding: "8px 8px",
            textAlign: "right",
            color: "var(--muted)",
            fontSize: 12,
          }}
        >
          {row.matches}
        </td>
        <td
          style={{
            padding: "8px 8px",
            textAlign: "right",
            fontWeight: 700,
            color: "var(--success)",
            fontSize: 12,
          }}
        >
          {row.wins}
        </td>
        <td style={{ padding: "8px 8px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <div className="win-bar">
              <div className="win-fill" style={{ width: `${pct}%` }} />
            </div>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: "var(--success)",
                minWidth: 40,
                textAlign: "right",
              }}
            >
              {row.win_pct.toFixed(1)}%
            </span>
          </div>
        </td>
        <td style={{ padding: "4px 8px", textAlign: "right" }}>
          <PairLink row={row} pairDate={pairDate} />
        </td>
      </tr>
    );
  }

  // ── Mobile card row ───────────────────────────────────────────────────────
  function SBCard({ row, i, pairDate }) {
    const canLink = isUUID(row.id);
    const goProfile = () => {
      if (canLink) navigate(`/players/${row.id}?from=scoreboard`);
    };
    const mv = rankMovement(row, i + 1);
    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "10px 12px",
          borderBottom: "1px solid var(--border)",
        }}
      >
        {/* Rank + movement */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            width: 28,
            flexShrink: 0,
          }}
        >
          <div style={{ fontWeight: 800, fontSize: 15, color: rankColor(i) }}>
            {i + 1}
          </div>
          {mv && (
            <div
              title={mv.title}
              style={{
                fontSize: 9,
                fontWeight: 700,
                color: mv.color,
                lineHeight: 1,
              }}
            >
              {mv.symbol}
            </div>
          )}
        </div>
        {/* Avatar */}
        <div
          onClick={goProfile}
          style={{
            width: 36,
            height: 36,
            borderRadius: "50%",
            flexShrink: 0,
            background: "var(--accent-dim)",
            border: "1px solid var(--accent-border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 800,
            fontSize: 13,
            color: "var(--accent)",
            cursor: canLink ? "pointer" : "default",
          }}
          title={canLink ? `View ${row.name}'s profile` : undefined}
        >
          {row.name[0]}
        </div>
        {/* Name + stats */}
        <div style={{ flex: 1, minWidth: 0 }}>
          {canLink ? (
            <button
              style={{
                ...nameLinkStyle,
                fontWeight: 700,
                fontSize: 13,
                color: "var(--text)",
              }}
              onClick={goProfile}
            >
              {row.name}
            </button>
          ) : (
            <div style={{ fontWeight: 700, fontSize: 13 }}>{row.name}</div>
          )}
          <div
            style={{
              display: "flex",
              gap: 6,
              marginTop: 3,
              alignItems: "center",
            }}
          >
            <span style={{ fontSize: 11, color: "var(--muted)" }}>
              {row.matches}M
            </span>
            <span
              style={{ fontSize: 11, color: "var(--success)", fontWeight: 700 }}
            >
              {row.wins}W
            </span>
            {showAttendance && sessionCounts[row.id] != null && (
              <span
                title={`Attended ${sessionCounts[row.id]} of ${totalSessions} sessions`}
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "1px 5px",
                  borderRadius: 10,
                  background:
                    sessionCounts[row.id] === totalSessions
                      ? "var(--success-dim)"
                      : sessionCounts[row.id] >= totalSessions * 0.7
                        ? "var(--surface2)"
                        : "var(--danger-dim)",
                  color:
                    sessionCounts[row.id] === totalSessions
                      ? "var(--success)"
                      : sessionCounts[row.id] >= totalSessions * 0.7
                        ? "var(--muted)"
                        : "var(--danger)",
                  border: "1px solid",
                  borderColor:
                    sessionCounts[row.id] === totalSessions
                      ? "var(--success-border)"
                      : sessionCounts[row.id] >= totalSessions * 0.7
                        ? "var(--border)"
                        : "var(--danger-border)",
                }}
              >
                {sessionCounts[row.id]}/{totalSessions}
              </span>
            )}
          </div>
        </div>
        <PairLink row={row} pairDate={pairDate} />
        {/* Win % + bar */}
        <div style={{ textAlign: "right", flexShrink: 0 }}>
          <div
            style={{ fontWeight: 800, fontSize: 15, color: "var(--success)" }}
          >
            {row.win_pct.toFixed(1)}%
          </div>
          <div
            style={{
              width: 60,
              height: 3,
              background: "var(--surface3)",
              borderRadius: 2,
              marginTop: 4,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                width: `${Math.min(100, row.win_pct)}%`,
                background: "var(--success)",
                borderRadius: 2,
              }}
            />
          </div>
        </div>
      </div>
    );
  }

  function ScoreTable({ rows, sk, setSk, sd, setSd, pairDate }) {
    return (
      <div className="table-wrap">
        <table className="paired-table">
          <thead>
            <tr>
              <th style={{ width: 36 }}>#</th>
              {comparison.length > 0 && (
                <th style={{ width: 32 }} title="Rank movement vs prior period">
                  ±
                </th>
              )}
              {showAttendance && (
                <th
                  style={{ width: 40, textAlign: "center" }}
                  title="Sessions attended / total sessions in period"
                >
                  Att.
                </th>
              )}
              <th>Player</th>
              <th
                style={{ textAlign: "right", cursor: "pointer" }}
                onClick={() => {
                  if (sk === "matches")
                    setSd((d) => (d === "desc" ? "asc" : "desc"));
                  else {
                    setSk("matches");
                    setSd("desc");
                  }
                }}
              >
                M{sk === "matches" ? (sd === "desc" ? " ↓" : " ↑") : ""}
              </th>
              <th
                style={{ textAlign: "right", cursor: "pointer" }}
                onClick={() => {
                  if (sk === "wins")
                    setSd((d) => (d === "desc" ? "asc" : "desc"));
                  else {
                    setSk("wins");
                    setSd("desc");
                  }
                }}
              >
                W{sk === "wins" ? (sd === "desc" ? " ↓" : " ↑") : ""}
              </th>
              <th
                style={{ cursor: "pointer" }}
                onClick={() => {
                  if (sk === "win_pct")
                    setSd((d) => (d === "desc" ? "asc" : "desc"));
                  else {
                    setSk("win_pct");
                    setSd("desc");
                  }
                }}
              >
                Win%{sk === "win_pct" ? (sd === "desc" ? " ↓" : " ↑") : ""}
              </th>
              <th style={{ width: 44 }}>
                <span className="sr-only">Pairing stats</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <SBRow key={r.id} row={r} i={i} pairDate={pairDate} />
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="container" style={{ paddingTop: 12 }}>
      {/* Stats strip */}
      {top && (
        <div className="stats-strip">
          <div className="stat-cell">
            <div className="stat-val">{overall.length}</div>
            <div className="stat-lbl">Players</div>
          </div>
          <div className="stat-cell">
            <div
              className="stat-val"
              style={{ fontSize: 13, color: "var(--success)" }}
            >
              {top.name}
            </div>
            <div className="stat-lbl">Leader</div>
          </div>
          <div className="stat-cell">
            <div className="stat-val">{top.win_pct.toFixed(0)}%</div>
            <div className="stat-lbl">Best %</div>
          </div>
          <div className="stat-cell">
            <div className="stat-val" style={{ color: "var(--success)" }}>
              {top.wins}
            </div>
            <div className="stat-lbl">Top Wins</div>
          </div>
        </div>
      )}

      {/* ── Filter card ────────────────────────────────────────────────────── */}
      <div className="card">
        <div className="card-body">
          <label className="form-label" htmlFor="score-period">
            Period
          </label>
          <div className="score-controls">
            <select
              id="score-period"
              value={periodSel}
              onChange={(e) => setPeriodSel(e.target.value)}
            >
              <option value="all">All time</option>
              <option value="months1">Last 1 month</option>
              <option value="months3">Last 3 months</option>
              <option value="months6">Last 6 months</option>
              <option value="last5">Last 5 sessions</option>
              <option value="last10">Last 10 sessions</option>
              <option value="last20">Last 20 sessions</option>
              <option value="thisyear">This year ({THIS_YEAR})</option>
              <option value="lastyear">Last year ({LAST_YEAR})</option>
              <option value="custom">Custom…</option>
            </select>

            <button
              type="button"
              className="btn small"
              onClick={applyFilter}
              disabled={loadingTop}
              aria-label="Apply period"
              title="Apply period"
            >
              {loadingTop ? <SpinnerIcon /> : <FilterIcon />}
            </button>

            <button
              type="button"
              className={`btn small${filter.type !== "all" ? " is-active" : ""}`}
              onClick={exportScores}
              aria-label="Export for GPT analysis"
              title="Export for GPT analysis"
            >
              <ExportSparkleIcon />
            </button>

            <CopyPromptButton />
          </div>

          {/* Custom filter panel — only shown when Custom is selected */}
          {periodSel === "custom" && (
            <div
              style={{
                marginTop: 4,
                padding: "10px 12px",
                borderRadius: 8,
                background: "var(--surface2)",
                border: "1px solid var(--border)",
              }}
            >
              {/* Mode toggle */}
              <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
                {[
                  ["sessions", "By sessions"],
                  ["range", "By date range"],
                ].map(([m, l]) => (
                  <button
                    key={m}
                    onClick={() => setCustomMode(m)}
                    style={{
                      padding: "5px 12px",
                      borderRadius: 20,
                      border: "1px solid",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                      fontFamily: "inherit",
                      background:
                        customMode === m
                          ? "var(--primary-dim)"
                          : "var(--surface)",
                      color:
                        customMode === m ? "var(--primary)" : "var(--muted)",
                      borderColor:
                        customMode === m
                          ? "var(--primary-border)"
                          : "var(--border)",
                    }}
                  >
                    {l}
                  </button>
                ))}
              </div>

              {/* Sessions input */}
              {customMode === "sessions" && (
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <label className="form-label" style={{ margin: 0 }}>
                    Last
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={customN}
                    onChange={(e) => setCustomN(e.target.value)}
                    style={{
                      width: 56,
                      padding: "6px 8px",
                      borderRadius: 8,
                      border: "1px solid var(--border)",
                      fontSize: 13,
                      fontFamily: "inherit",
                      textAlign: "center",
                    }}
                  />
                  <label className="form-label" style={{ margin: 0 }}>
                    sessions
                  </label>
                </div>
              )}

              {/* Date range inputs */}
              {customMode === "range" && (
                <div
                  style={{
                    display: "flex",
                    gap: 10,
                    flexWrap: "wrap",
                    alignItems: "flex-end",
                  }}
                >
                  <DateField
                    label="From"
                    value={customFrom}
                    onChange={setCustomFrom}
                  />
                  <DateField label="To" value={customTo} onChange={setCustomTo} />
                </div>
              )}
            </div>
          )}

          {/* Comparison notice — shown when rank movement is active */}
          <div
            style={{ display: "flex", gap: 12, marginTop: 8, flexWrap: "wrap" }}
          >
            {comparison.length > 0 && (
              <div
                style={{
                  fontSize: 11,
                  color: "var(--muted)",
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <span style={{ color: "var(--success)", fontWeight: 700 }}>
                  ↑↓
                </span>
                Rank movement vs {comparisonLabel(filter)}
              </div>
            )}
            {showAttendance && totalSessions > 0 && (
              <div
                style={{
                  fontSize: 11,
                  color: "var(--muted)",
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <span style={{ color: "var(--primary)", fontWeight: 700 }}>
                  Att.
                </span>
                Sessions attended out of {totalSessions}
              </div>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div style={{ color: "var(--danger)", marginBottom: 10, fontSize: 13 }}>
          Error: {error.message}
        </div>
      )}

      {/* ── Top leaderboard ────────────────────────────────────────────────── */}
      <div className="card">
        <div className="card-header">
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 2,
              minWidth: 0,
            }}
          >
            <span className="card-title">{filterLabel(filter)}</span>
            {/* Date range subtitle — sessions filter once resolved, and the
                rolling "last N months" presets (dates are the point there) */}
            {filter.type === "range" &&
              filter.label &&
              filter.start &&
              filter.end && (
                <span
                  style={{
                    fontSize: 11,
                    color: "var(--muted)",
                    fontWeight: 500,
                  }}
                >
                  {fmtDateShort(filter.start)} → {fmtDateShort(filter.end)}
                </span>
              )}
            {filter.type === "sessions" &&
              resolvedRange?.start &&
              resolvedRange?.end && (
                <span
                  style={{
                    fontSize: 11,
                    color: "var(--muted)",
                    fontWeight: 500,
                  }}
                >
                  {fmtDateShort(resolvedRange.start)} →{" "}
                  {fmtDateShort(resolvedRange.end)}
                </span>
              )}
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexShrink: 0,
            }}
          >
            <SortBar
              sk={sortKey}
              setSk={setSortKey}
              sd={sortDir}
              setSd={setSortDir}
            />
            <span className="badge blue">{overall.length} players</span>
          </div>
        </div>
        {loadingTop && (
          <div style={{ padding: 12, color: "var(--muted)" }}>Loading…</div>
        )}
        {!loadingTop && sorted1.length === 0 && (
          <div style={{ padding: 12, color: "var(--muted)" }}>
            No scores yet.
          </div>
        )}
        {!loadingTop && sorted1.length > 0 && (
          <>
            <ScoreTable
              rows={sorted1}
              sk={sortKey}
              setSk={setSortKey}
              sd={sortDir}
              setSd={setSortDir}
              pairDate={null}
            />
            <div className="mobile-score-list">
              {sorted1.map((r, i) => (
                <SBCard key={r.id} row={r} i={i} pairDate={null} />
              ))}
            </div>
          </>
        )}
      </div>

      {/* ── Session spotlight (by date) — unchanged ────────────────────────── */}
      <div className="card">
        <div className="card-header">
          <span className="card-title">
            {date ? `Scores — ${date}` : "Session spotlight"}
          </span>
          {date && sorted2.length > 0 && (
            <SortBar
              sk={sortKey2}
              setSk={setSortKey2}
              sd={sortDir2}
              setSd={setSortDir2}
            />
          )}
        </div>
        <div
          style={{
            padding: "10px 12px",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <div
            className="by-date-row"
            style={{
              display: "flex",
              gap: 8,
              alignItems: "flex-end",
              flexWrap: "wrap",
            }}
          >
            <DateField
              value={date}
              onChange={(v) => {
                setDate(v);
                if (v) loadByDate(v);
              }}
            />
            <button
              className="btn small"
              onClick={() => loadByDate(date)}
              disabled={!date}
              aria-label="Show"
              title="Show"
            >
              <SearchIcon />
            </button>
            <button
              className="btn small"
              onClick={loadLatest}
              aria-label="Latest session"
              title="Latest session"
            >
              <SkipEndIcon />
            </button>
            <button
              className="btn small"
              onClick={() => {
                dateSeq.current++; // drop any in-flight date load
                setDate("");
                setByDate([]);
                setLoadedDate("");
                setLoadingDate(false);
              }}
              aria-label="Clear"
              title="Clear"
            >
              <BroomIcon />
            </button>
          </div>
        </div>
        {!date && (
          <div style={{ padding: 12, color: "var(--muted)", fontSize: 13 }}>
            Choose a date above.
          </div>
        )}
        {/* First load, nothing on screen yet: a simple line */}
        {date && loadingDate && sorted2.length === 0 && (
          <div style={{ padding: 12, color: "var(--muted)" }}>Loading…</div>
        )}
        {date && !loadingDate && sorted2.length === 0 && (
          <div style={{ padding: 12, color: "var(--muted)" }}>
            No scores for this date.
          </div>
        )}
        {/* Rows on screen: keep them (dimmed, not tappable) while a reload is
            in flight, so the page keeps its height and the scroll position
            does not jump. The new rows replace them when they arrive. */}
        {date && sorted2.length > 0 && (
          <div
            className={`by-date-results${loadingDate ? " is-reloading" : ""}`}
            aria-busy={loadingDate}
          >
            {loadingDate && (
              <div className="by-date-reloading" role="status">
                Loading…
              </div>
            )}
            <ScoreTable
              rows={sorted2}
              sk={sortKey2}
              setSk={setSortKey2}
              sd={sortDir2}
              setSd={setSortDir2}
              pairDate={loadedDate || null}
            />
            <div className="mobile-score-list">
              {sorted2.map((r, i) => (
                <SBCard key={r.id} row={r} i={i} pairDate={loadedDate || null} />
              ))}
            </div>
          </div>
        )}
      </div>

      <div style={{ height: 16 }} />
    </div>
  );
}
