// src/pages/PairingStats.jsx
import React, {
  useEffect,
  useLayoutEffect,
  useState,
  useMemo,
  useCallback,
  useRef,
} from "react";
import { useSearchParams } from "react-router-dom";
import {
  fetchPairingStatsRecorded,
  fetchPairingStatsScheduled,
  fetchPlayers,
  fetchMatchesForDate,
} from "../api/supabase-actions";
import { supabase } from "../supabaseClient";
import { SkipEndIcon, BroomIcon, RefreshIcon } from "../components/ButtonIcons";
import { parsePairingParams } from "../utils/pairingParams";
import DateField from "../components/DateField";
import PairGameScores from "../components/PairGameScores";
import { buildPairGames } from "../utils/pairGames";

// ── Colour helpers (unchanged from original) ──────────────────────────────────
const wc = (p) =>
  p >= 60 ? "var(--success)" : p >= 40 ? "var(--yellow)" : "var(--danger)";
const wbg = (p) =>
  p >= 60
    ? "var(--success-dim)"
    : p >= 40
      ? "var(--yellow-dim)"
      : "var(--danger-dim)";

// ── Scheduled-view helpers ────────────────────────────────────────────────────
const MONTH_OPTIONS = [1, 3, 6];
const DEFAULT_SCHED_SORT = { key: "all", dir: "desc" }; // "all" | "recent"

// Both RPCs may order player_a / player_b differently — join on a sorted key.
const pairKey = (a, b) => [a, b].sort().join("|");

const pad2 = (n) => String(n).padStart(2, "0");
const fmtDate = (dt) =>
  `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;

// Recent window: [date - months, date - 1 day], both inclusive. Built from local
// date parts (no toISOString, which shifts the day by timezone). The start day is
// clamped to the target month's last day (31 Mar - 1 month = 28/29 Feb).
function recentRange(dateStr, months) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const end = new Date(y, m - 1, d - 1);
  const lastDay = new Date(y, m - months, 0).getDate();
  const start = new Date(y, m - 1 - months, Math.min(d, lastDay));
  return { start: fmtDate(start), end: fmtDate(end) };
}

// Recent form vs all-time: ▲ / ▼ at a 10-point gap, only with 3+ recent games
// and an all-time record to compare against.
const TREND = {
  up: { glyph: "▲", color: "var(--success)", label: "improving" },
  down: { glyph: "▼", color: "var(--danger)", label: "declining" },
  flat: { glyph: "→", color: "var(--muted2)", label: "steady" },
};
function trendOf(r) {
  if (r.recentGames < 3 || r.histWinPct == null || r.recentPct == null)
    return null;
  const diff = r.recentPct - r.histWinPct;
  return diff >= 10 ? "up" : diff <= -10 ? "down" : "flat";
}

// Scheduled-view comparator. Pairs without data for the active column ("new" /
// "–") are always last, whatever the direction. Ties: more games first, then name.
function compareSched(sort) {
  const useAll = sort.key === "all";
  return (x, y) => {
    const px = useAll ? x.histWinPct : x.recentPct;
    const py = useAll ? y.histWinPct : y.recentPct;
    if ((px == null) !== (py == null)) return px == null ? 1 : -1;
    if (px != null && px !== py) return sort.dir === "asc" ? px - py : py - px;
    const gx = useAll ? x.histMatches : x.recentGames;
    const gy = useAll ? y.histMatches : y.recentGames;
    if (gx !== gy) return gy - gx;
    return `${x.name_a} ${x.name_b}`.localeCompare(`${y.name_a} ${y.name_b}`);
  };
}

const dimText = { color: "var(--muted2)" };
const gamesText = { fontSize: 11, color: "var(--muted)", marginLeft: 3 };

function AllTimeCell({ r }) {
  if (r.histWinPct == null)
    return <span style={{ fontSize: 11, ...dimText }}>new</span>;
  return (
    <>
      <span
        style={{ fontWeight: 700, fontSize: 14, color: wc(r.histWinPct) }}
      >
        {r.histWinPct}%
      </span>
      <span style={gamesText}>({r.histMatches})</span>
    </>
  );
}

function RecentCell({ r, status }) {
  if (status === "loading") return <span style={dimText}>…</span>;
  if (status === "error" || r.recentGames === 0)
    return <span style={dimText}>–</span>;
  const enough = r.recentGames >= 3;
  const t = trendOf(r);
  return (
    <>
      <span
        style={{
          fontWeight: 700,
          fontSize: 14,
          color: enough ? wc(r.recentPct) : "var(--muted)",
        }}
      >
        {r.recentPct}%
      </span>
      <span style={gamesText}>({r.recentGames})</span>
      {t && (
        <span
          title={TREND[t].label}
          aria-label={TREND[t].label}
          style={{
            fontSize: 11,
            fontWeight: 700,
            marginLeft: 3,
            color: TREND[t].color,
          }}
        >
          {TREND[t].glyph}
        </span>
      )}
    </>
  );
}

// "A & B" with ×N glued to the last word so the badge never wraps on its own.
function PairName({ r }) {
  const words = `${r.name_a} & ${r.name_b}`.split(" ");
  const last = words.pop();
  return (
    <div className="sched-name">
      {words.join(" ")}{" "}
      <span className="sched-nowrap">
        {last}
        <span className="sched-x">×{r.matches}</span>
      </span>
    </div>
  );
}

const ChevronDown = () => (
  <svg
    className="ms-chev"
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
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

// ── Players panel: fit the list on screen, scroll it into view ──────────────
// Visible band = between the sticky app header and the fixed bottom tab bar.
// Both heights are read from the real elements (.app-header, .bottom-nav),
// which take them from --header-h and --bnav-height in index.css.
const MS_GAP = 8; // breathing room under the header and above the tab bar
const MS_ROW = 44;
const MS_MIN_ROWS = 3;
const MS_MAX_ROWS = 8;

function visibleBand() {
  const headerH = document.querySelector(".app-header")?.offsetHeight || 0;
  const navH = document.querySelector(".bottom-nav")?.offsetHeight || 0;
  return { top: headerH + MS_GAP, bottom: window.innerHeight - navH - MS_GAP };
}

// Cap the checklist so the whole panel (incl. the footer) fits in the band once
// the Players block sits at the top of it: as many rows as fit, 3 to 8.
// Measured because the field's height depends on how many chips wrap.
function fitMsList(wrap) {
  const panel = wrap?.querySelector(".ms-panel");
  const list = wrap?.querySelector(".ms-list");
  if (!panel || !list) return;
  const { top, bottom } = visibleBand();
  const other = wrap.getBoundingClientRect().height - list.getBoundingClientRect().height;
  const max = Math.max(
    MS_MIN_ROWS * MS_ROW,
    Math.min(MS_MAX_ROWS * MS_ROW, bottom - top - other),
  );
  panel.style.setProperty("--ms-list-max", `${Math.floor(max)}px`);
}

// Scroll only if the block isn't already fully inside the band. The offset
// comes from scroll-margin-top on .ms-wrap (header height + gap).
function scrollMsIntoView(wrap) {
  if (!wrap) return;
  const { top, bottom } = visibleBand();
  const r = wrap.getBoundingClientRect();
  if (r.top >= top - 1 && r.bottom <= bottom + 1) return;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  wrap.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
}

export default function PairingStats() {
  // Deep link from the Scoreboard: ?players=<id>[,<id>...][&date=YYYY-MM-DD].
  // Read once on mount (lazy initialisers), then removed from the URL below, so
  // refresh, Latest and Clear never re-apply them.
  const [searchParams, setSearchParams] = useSearchParams();
  const [initial] = useState(() => parsePairingParams(searchParams));

  const [date, setDate] = useState(initial.date);
  const [mode, setMode] = useState("recorded"); // "recorded" | "scheduled"
  const [pairs, setPairs] = useState([]);
  const [loading, setLoading] = useState(false);

  // Player multi-select: selectedIds is what filters the list; staged holds the
  // ticks while the panel is open and only becomes selectedIds on Done.
  const [players, setPlayers] = useState([]);
  const [playersLoaded, setPlayersLoaded] = useState(false);
  const [selectedIds, setSelectedIds] = useState(initial.ids);
  // "any": a pair shows if either player is selected; "all": only if both are.
  // Applied immediately (not staged). Only takes effect with 2+ players selected,
  // and is kept if the selection shrinks and grows again.
  const [matchMode, setMatchMode] = useState("any");
  const [staged, setStaged] = useState([]);
  // While the panel is open the switch is staged with the ticks (Done commits
  // both; Cancel / Escape / outside tap discard both).
  const [stagedMode, setStagedMode] = useState("any");
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const msRef = useRef(null);
  const [sortBy, setSortBy] = useState({ key: "matches", dir: "desc" });

  // Scheduled view only: recent-form window, its data, and its own sort state
  const [recentMonths, setRecentMonths] = useState(3);
  const [recentRes, setRecentRes] = useState({
    key: null,
    status: "idle", // "ok" | "error"
    map: null,
  });
  const [schedSort, setSchedSort] = useState(DEFAULT_SCHED_SORT);
  const loadSeq = useRef(0); // ignore responses from superseded load() calls
  const isScheduled = mode === "scheduled" && !!date;

  // ── Data loader ───────────────────────────────────────────────────────────
  const load = useCallback(
    async (d = date, m = mode) => {
      const seq = ++loadSeq.current;
      setLoading(true);
      try {
        let data, error;
        if (m === "scheduled" && d) {
          // New RPC — scheduled pairings, includes hist win% for context
          ({ data, error } = await fetchPairingStatsScheduled(d));
        } else {
          // Original RPC — recorded results only
          ({ data, error } = await fetchPairingStatsRecorded(
            d || null,
            d || null,
          ));
        }
        if (seq !== loadSeq.current) return; // a newer load superseded this one
        if (error) throw error;
        setPairs(data || []);
      } catch (err) {
        if (seq !== loadSeq.current) return;
        console.error("PairingStats load error", err);
        setPairs([]);
      } finally {
        if (seq === loadSeq.current) setLoading(false);
      }
    },
    [date, mode],
  );

  useEffect(() => {
    load();
  }, [load]);

  // Game scores per pair, for the chosen date (Recorded view only). Failure or
  // no date: null, and the cards keep the win-rate bar.
  const [dayGames, setDayGames] = useState(null);
  useEffect(() => {
    if (!date || mode !== "recorded") {
      setDayGames(null);
      return undefined;
    }
    let stale = false;
    setDayGames(null);
    fetchMatchesForDate(date)
      .then(({ data, error }) => {
        if (stale) return;
        setDayGames(error ? null : buildPairGames(data || []));
      })
      .catch(() => {
        if (!stale) setDayGames(null);
      });
    return () => {
      stale = true;
    };
  }, [date, mode]);
  const gamesFor = (r) => dayGames?.get(pairKey(r.player_a, r.player_b)) || null;

  // Apply-once: drop the deep-link params from the URL (replace, no new history entry)
  useEffect(() => {
    if (searchParams.has("players") || searchParams.has("date")) {
      const next = new URLSearchParams(searchParams);
      next.delete("players");
      next.delete("date");
      setSearchParams(next, { replace: true });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Player list for the multi-select; ids from the URL that aren't real players
  // are dropped once it arrives. Until then, pre-selected ids show as "Loading…"
  // chips. If the fetch fails, the selection is cleared, so the list is never
  // filtered by names the user cannot see.
  useEffect(() => {
    let cancelled = false;
    const failed = () => {
      if (cancelled) return;
      setSelectedIds((ids) => (ids.length ? [] : ids));
      setPlayersLoaded(true);
    };
    fetchPlayers()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error || !data) return failed();
        setPlayers(data);
        const known = new Set(data.map((p) => p.id));
        setSelectedIds((ids) => {
          const kept = ids.filter((id) => known.has(id));
          return kept.length === ids.length ? ids : kept;
        });
        setPlayersLoaded(true);
      })
      .catch(failed);
    return () => {
      cancelled = true;
    };
  }, []);

  // While the panel is open: Escape or a click/tap outside discards the staged
  // ticks and mode. Click-based (not pointerdown) so a drag-scroll that starts
  // outside the panel, which never produces a click, leaves them alone. The
  // press must also have started outside, so a drag that starts inside (e.g.
  // selecting search text) and ends outside doesn't close it. composedPath() is
  // used because React may already have removed the target (a chip x) by the
  // time this document-level listener runs.
  useEffect(() => {
    if (!open) return;
    let downInside = false;
    const inWrap = (e) => !!msRef.current && e.composedPath().includes(msRef.current);
    const onPointerDown = (e) => {
      downInside = inWrap(e);
    };
    const onClick = (e) => {
      const startedInside = downInside;
      downInside = false;
      if (!inWrap(e) && !startedInside) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // On open: size the list, then scroll the Players block into view if needed
  // (once per open). Re-fit when the chip count changes (the field's height
  // changes) and on a width change (rotation). Height-only resizes (on-screen
  // keyboard, address bar) are ignored, and nothing scrolls again.
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (!open) {
      wasOpen.current = false;
      return;
    }
    fitMsList(msRef.current);
    if (!wasOpen.current) {
      wasOpen.current = true;
      scrollMsIntoView(msRef.current);
    }
  }, [open, staged.length]);
  useEffect(() => {
    if (!open) return;
    let w = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth === w) return;
      w = window.innerWidth;
      fitMsList(msRef.current);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open]);

  // Recent form: the existing recorded-results RPC over [date - N months, date - 1].
  // Runs in parallel with the scheduled load above; changing only the window
  // refetches only this. recentKey makes stale responses harmless.
  const recentKey = isScheduled ? `${date}|${recentMonths}` : null;
  useEffect(() => {
    if (!recentKey) return;
    let cancelled = false;
    const { start, end } = recentRange(date, recentMonths);
    (async () => {
      try {
        const { data, error } = await fetchPairingStatsRecorded(start, end);
        if (error) throw error;
        const map = new Map();
        (data || []).forEach((r) =>
          map.set(pairKey(r.player_a, r.player_b), {
            matches: Number(r.matches || 0),
            wins: Number(r.wins || 0),
          }),
        );
        if (!cancelled) setRecentRes({ key: recentKey, status: "ok", map });
      } catch (err) {
        console.error("PairingStats recent form error", err);
        if (!cancelled)
          setRecentRes({ key: recentKey, status: "error", map: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [recentKey, date, recentMonths]);
  // No result for the current key yet (new date or window) → still loading
  const recentStatus =
    recentRes.key === recentKey ? recentRes.status : "loading";

  // When mode changes and a date is set, reload immediately
  function switchMode(m) {
    setMode(m);
    setSchedSort(DEFAULT_SCHED_SORT);
    setSortBy({ key: "matches", dir: "desc" }); // reset sort — win% not valid in scheduled
    load(date, m);
  }

  // Newest scheduled date (any match, recorded or not). Setting date + mode makes
  // the [load] effect above refetch, so load() is not called here.
  async function loadLatest() {
    const { data, error } = await supabase
      .from("matches")
      .select("match_date")
      .order("match_date", { ascending: false })
      .limit(1);
    if (error) {
      console.error("PairingStats latest error", error);
      return;
    }
    const latest = data?.[0]?.match_date;
    if (!latest) return;
    setDate(latest);
    setMode("scheduled");
    setSchedSort(DEFAULT_SCHED_SORT);
  }

  // ── Normalise rows from both RPCs into a common shape ──────────────────────
  const normalized = useMemo(() => {
    if (mode === "scheduled") {
      return (pairs || []).map((r) => ({
        player_a: r.player_a,
        player_b: r.player_b,
        name_a: r.name_a || r.player_a,
        name_b: r.name_b || r.player_b,
        matches: Number(r.matches || 0),
        wins: null, // not available for scheduled
        losses: null,
        winPct: null, // not available for scheduled
        histMatches: Number(r.hist_matches || 0),
        histWins: Number(r.hist_wins || 0),
        histWinPct: r.hist_win_pct != null ? Number(r.hist_win_pct) : null,
      }));
    }
    // recorded mode — same as original
    return (pairs || []).map((r) => ({
      player_a: r.player_a,
      player_b: r.player_b,
      name_a: r.name_a || r.player_a,
      name_b: r.name_b || r.player_b,
      matches: Number(r.matches || 0),
      wins: Number(r.wins || 0),
      losses: Number(r.losses || 0),
      winPct: r.matches
        ? Math.round((Number(r.wins || 0) / Number(r.matches)) * 100)
        : 0,
      histMatches: null,
      histWins: null,
      histWinPct: null,
    }));
  }, [pairs, mode]);

  // ── Filter ────────────────────────────────────────────────────────────────
  // Empty selection = all pairs. Pair rows carry player ids in player_a/b.
  // "any": a pair is shown if EITHER of its players is selected.
  // "all": only if BOTH are (every played pair inside the selected group).
  // With fewer than 2 players selected the mode is always "any".
  const effectiveMatchMode =
    selectedIds.length >= 2 && matchMode === "all" ? "all" : "any";
  const filtered = useMemo(() => {
    if (selectedIds.length === 0) return normalized;
    const sel = new Set(selectedIds);
    if (effectiveMatchMode === "all")
      return normalized.filter((r) => sel.has(r.player_a) && sel.has(r.player_b));
    return normalized.filter((r) => sel.has(r.player_a) || sel.has(r.player_b));
  }, [normalized, selectedIds, effectiveMatchMode]);

  // The switch always shows. It is active only with 2+ players selected:
  // the staged ticks while the panel is open, the committed selection otherwise.
  // Open: changes are staged with the ticks. Closed: they apply immediately.
  const switchOn = (open ? staged : selectedIds).length >= 2;
  const shownMode = switchOn && (open ? stagedMode : matchMode) === "all" ? "all" : "any";
  function pickMode(next) {
    if (!switchOn) return;
    if (open) setStagedMode(next);
    else setMatchMode(next);
  }
  function onMatchKey(e) {
    if (!switchOn) return;
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const next = shownMode === "any" ? "all" : "any";
    pickMode(next);
    e.currentTarget.querySelector(`[data-mode="${next}"]`)?.focus();
  }

  // ── Multi-select helpers ──────────────────────────────────────────────────
  const nameById = useMemo(
    () => new Map(players.map((p) => [p.id, p.name])),
    [players],
  );
  const shownIds = open ? staged : selectedIds;
  const visiblePlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q
      ? players.filter((p) => (p.name || "").toLowerCase().includes(q))
      : players;
  }, [players, search]);

  function togglePanel() {
    if (open) {
      setOpen(false);
    } else {
      setStaged(selectedIds);
      setStagedMode(matchMode);
      setSearch("");
      setOpen(true);
    }
  }
  function toggleStaged(id) {
    setStaged((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
    );
  }
  function removeChip(id) {
    if (open) setStaged((cur) => cur.filter((x) => x !== id));
    else setSelectedIds((cur) => cur.filter((x) => x !== id));
  }
  function applyStaged() {
    setSelectedIds(staged);
    setMatchMode(stagedMode);
    setOpen(false);
  }

  // ── Sort — win% disabled in scheduled mode ────────────────────────────────
  const sorted = useMemo(() => {
    const arr = [...filtered];
    arr.sort((x, y) => {
      const a = x[sortBy.key] ?? 0;
      const b = y[sortBy.key] ?? 0;
      return sortBy.dir === "asc" ? a - b : b - a;
    });
    return arr;
  }, [filtered, sortBy]);

  // Scheduled view: attach recent form to each filtered row, then sort
  const schedSorted = useMemo(() => {
    if (!isScheduled) return [];
    const rows = filtered.map((r) => {
      const rec =
        recentStatus === "ok"
          ? recentRes.map.get(pairKey(r.player_a, r.player_b))
          : null;
      const recentGames = rec ? rec.matches : 0;
      return {
        ...r,
        recentGames,
        recentPct:
          recentGames > 0 ? Math.round((rec.wins / recentGames) * 100) : null,
      };
    });
    return rows.sort(compareSched(schedSort));
  }, [isScheduled, filtered, recentStatus, recentRes, schedSort]);

  function toggleSched(key) {
    setSchedSort((s) =>
      s.key === key
        ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "desc" },
    );
  }
  const schedArrow = (k) =>
    schedSort.key === k ? (schedSort.dir === "desc" ? " ↓" : " ↑") : "";
  // Table headers: the arrow slot is always rendered (hidden when inactive) so
  // switching the sort column never changes a column's width.
  const tableArrow = (k) => (
    <span
      className="sched-arrow"
      style={{ visibility: schedSort.key === k ? "visible" : "hidden" }}
    >
      {schedSort.dir === "desc" ? "↓" : "↑"}
    </span>
  );
  const recentWindowText =
    recentMonths === 1 ? "the last month" : `the last ${recentMonths} months`;
  const schedAria = (k) =>
    schedSort.key === k
      ? schedSort.dir === "desc"
        ? "descending"
        : "ascending"
      : "none";

  function toggleSort(key) {
    // Win% sort is disabled in scheduled mode
    if (mode === "scheduled" && key === "winPct") return;
    setSortBy((s) =>
      s.key === key
        ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "desc" },
    );
  }
  const arr = (k) =>
    sortBy.key === k ? (sortBy.dir === "desc" ? " ↓" : " ↑") : "";

  // ── Render helpers ────────────────────────────────────────────────────────
  return (
    <div className="container" style={{ paddingTop: 12 }}>
      {/* ── Filter card ──────────────────────────────────────────────────── */}
      <div className="card">
        <div className="card-header">
          <span className="card-title">🤝 Pairing Stats</span>
          <span className="badge blue">
            {(isScheduled ? schedSorted : sorted).length} /{" "}
            {normalized.length}
          </span>
        </div>
        <div className="card-body">
          {/* Date + action buttons */}
          <div
            className="by-date-row"
            style={{
              display: "flex",
              gap: 8,
              alignItems: "flex-end",
              marginBottom: 10,
              flexWrap: "wrap",
            }}
          >
            <DateField
              value={date}
              onChange={(v) => {
                setDate(v);
                setSchedSort(DEFAULT_SCHED_SORT);
                // If clearing the date, snap back to recorded mode
                if (!v && mode === "scheduled") {
                  setMode("recorded");
                }
              }}
            />
            <button
              className="btn small"
              onClick={loadLatest}
              aria-label="Latest schedule"
              title="Latest schedule"
            >
              <SkipEndIcon />
            </button>
            <button
              className="btn small"
              onClick={() => load(date, mode)}
              disabled={loading}
              aria-label="Refresh"
              title="Refresh"
            >
              <RefreshIcon />
            </button>
            <button
              className="btn small"
              onClick={() => {
                setDate("");
                setMode("recorded");
                setSchedSort(DEFAULT_SCHED_SORT);
                setSelectedIds([]);
                setMatchMode("any");
                setOpen(false);
                load("", "recorded");
              }}
              aria-label="All dates"
              title="All dates"
            >
              <BroomIcon />
            </button>
          </div>

          {/* Mode toggle — only shown when a date is selected */}
          {date && (
            <div style={{ marginBottom: 10 }}>
              <label className="form-label">View</label>
              <div
                style={{
                  display: "flex",
                  background: "var(--surface2)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  padding: 3,
                  gap: 3,
                }}
              >
                {[
                  { key: "recorded", label: "🏆 Recorded results" },
                  { key: "scheduled", label: "📅 Scheduled pairings" },
                ].map(({ key, label }) => (
                  <button
                    key={key}
                    onClick={() => switchMode(key)}
                    style={{
                      flex: 1,
                      padding: "7px 8px",
                      borderRadius: 6,
                      border:
                        mode === key
                          ? "1px solid var(--border)"
                          : "1px solid transparent",
                      background:
                        mode === key ? "var(--surface)" : "transparent",
                      color: mode === key ? "var(--text)" : "var(--muted)",
                      fontWeight: mode === key ? 700 : 500,
                      fontSize: 12,
                      cursor: "pointer",
                      fontFamily: "inherit",
                      transition: "all .15s",
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Players multi-select */}
          <div ref={msRef} className="ms-wrap">
            <label className="form-label" id="ms-label">
              Players
            </label>
            <div
              className={`ms-field${open ? " open" : ""}`}
              onClick={(e) => {
                if (!e.target.closest(".ms-chip")) togglePanel();
              }}
            >
              <div className="ms-chips">
                {shownIds.map((id) =>
                  !playersLoaded ? (
                    <span className="ms-chip loading" key={id}>
                      Loading…
                    </span>
                  ) : nameById.has(id) ? (
                    <span className="ms-chip" key={id}>
                      {nameById.get(id)}
                      <button
                        type="button"
                        aria-label={`Remove ${nameById.get(id)}`}
                        onClick={() => removeChip(id)}
                      >
                        ×
                      </button>
                    </span>
                  ) : null,
                )}
                <button
                  type="button"
                  className="ms-toggle"
                  aria-expanded={open}
                  aria-controls="ms-panel"
                  aria-labelledby="ms-label"
                >
                  {shownIds.length === 0 ? "All players" : ""}
                </button>
              </div>
              <ChevronDown />
            </div>

            {/* Any / All switch: always shown, right under the field and above the
                panel. Dimmed and inert until 2+ players are selected. */}
            <div className={`match-switch${switchOn ? "" : " is-disabled"}`}>
              <span className="match-switch-label" id="match-label">
                Show
              </span>
              <div
                className="match-seg"
                role="radiogroup"
                aria-labelledby="match-label"
                aria-disabled={!switchOn}
                aria-describedby={switchOn ? undefined : "match-hint"}
                onKeyDown={onMatchKey}
              >
                {[
                  ["any", "Any selected"],
                  ["all", "All combinations"],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={shownMode === key}
                    aria-disabled={!switchOn}
                    tabIndex={switchOn && shownMode === key ? 0 : -1}
                    data-mode={key}
                    onClick={() => pickMode(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {/* Fixed-height line so the page doesn't change height when the
                second player is applied. */}
            <div className="match-hint" id="match-hint">
              {switchOn ? "" : "Pick 2 or more players to use this"}
            </div>

            {open && (
              <div className="ms-panel" id="ms-panel" role="group" aria-label="Choose players">
                <div className="ms-tools">
                  <input
                    type="text"
                    className="ms-search"
                    placeholder="🔍 Search players…"
                    aria-label="Search players"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => setStaged(players.map((p) => p.id))}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => setStaged([])}
                  >
                    Clear
                  </button>
                </div>
                <div className="ms-list">
                  {visiblePlayers.map((p) => {
                    const on = staged.includes(p.id);
                    return (
                      <label className={`ms-row${on ? " on" : ""}`} key={p.id}>
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => toggleStaged(p.id)}
                        />
                        <span className="ms-box" aria-hidden="true" />
                        <span className="ms-name">{p.name}</span>
                      </label>
                    );
                  })}
                  {visiblePlayers.length === 0 && (
                    <div className="ms-empty">
                      {playersLoaded ? "No players match." : "Loading players…"}
                    </div>
                  )}
                </div>
                <div className="ms-foot">
                  <span className="ms-count">{staged.length} selected</span>
                  <button type="button" className="btn" onClick={() => setOpen(false)}>
                    Cancel
                  </button>
                  <button type="button" className="btn success" onClick={applyStaged}>
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Sort buttons (Recorded / All dates only) ─────────────────────── */}
      {!isScheduled && (
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          {[
            ["matches", "Matches"],
            ["wins", "Wins"],
            ["winPct", "Win%"],
          ].map(([k, l]) => {
            const disabled = isScheduled && k === "winPct";
            return (
              <button
                key={k}
                className="btn small"
                onClick={() => toggleSort(k)}
                disabled={disabled}
                style={{
                  flex: 1,
                  background:
                    sortBy.key === k ? "var(--accent-dim)" : "var(--surface)",
                  color: disabled
                    ? "var(--muted2)"
                    : sortBy.key === k
                      ? "var(--accent)"
                      : "var(--muted)",
                  borderColor:
                    sortBy.key === k ? "var(--accent-border)" : "var(--border)",
                  opacity: disabled ? 0.45 : 1,
                  cursor: disabled ? "not-allowed" : "pointer",
                }}
              >
                {l}
                {arr(k)}
              </button>
            );
          })}
        </div>
      )}

      {/* ── Results ──────────────────────────────────────────────────────── */}
      <div className="card">
        {/* Recent-form window — Scheduled view only, all widths */}
        {isScheduled && (
          <div style={{ padding: "10px 12px 0" }}>
            <label className="form-label">
              Recent win % from {recentWindowText}
            </label>
            <div
              role="group"
              aria-label={`Recent win % from ${recentWindowText}`}
              style={{
                display: "flex",
                background: "var(--surface2)",
                border: "1px solid var(--border)",
                borderRadius: 8,
                padding: 3,
                gap: 3,
              }}
            >
              {MONTH_OPTIONS.map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={recentMonths === n}
                  onClick={() => setRecentMonths(n)}
                  style={{
                    flex: 1,
                    padding: "7px 8px",
                    borderRadius: 6,
                    border:
                      recentMonths === n
                        ? "1px solid var(--border)"
                        : "1px solid transparent",
                    background:
                      recentMonths === n ? "var(--surface)" : "transparent",
                    color: recentMonths === n ? "var(--text)" : "var(--muted)",
                    fontWeight: recentMonths === n ? 700 : 500,
                    fontSize: 12,
                    cursor: "pointer",
                    fontFamily: "inherit",
                    transition: "all .15s",
                  }}
                >
                  {n} mo
                </button>
              ))}
            </div>
          </div>
        )}

        {loading && (
          <div style={{ padding: 16, color: "var(--muted)" }}>Loading…</div>
        )}
        {!loading && sorted.length === 0 && (
          <div style={{ padding: 16, color: "var(--muted)" }}>
            {selectedIds.length > 0 && normalized.length > 0
              ? effectiveMatchMode === "all"
                ? "No pairs among the selected players."
                : "No pairs for the selected players."
              : isScheduled
                ? "No matches scheduled for this date yet."
                : "No recorded pairs found."}
          </div>
        )}

        {/* ── Scheduled: compact rows (phones) ───────────────────────────── */}
        {isScheduled && !loading && schedSorted.length > 0 && (
          <div className="sched-list" role="table" style={{ marginTop: 10 }}>
            <div className="sched-head" role="row">
              <div role="columnheader" style={{ flex: 1, minWidth: 0 }}>
                Pair
              </div>
              <div
                role="columnheader"
                aria-sort={schedAria("all")}
                className="sched-col all"
              >
                <button
                  type="button"
                  className={`sched-hbtn${schedSort.key === "all" ? " active" : ""}`}
                  onClick={() => toggleSched("all")}
                >
                  All-time{schedArrow("all")}
                </button>
              </div>
              <div
                role="columnheader"
                aria-sort={schedAria("recent")}
                className="sched-col recent"
              >
                <button
                  type="button"
                  className={`sched-hbtn${schedSort.key === "recent" ? " active" : ""}`}
                  onClick={() => toggleSched("recent")}
                >
                  Last {recentMonths} mo{schedArrow("recent")}
                </button>
              </div>
            </div>
            {schedSorted.map((r) => (
              <div
                key={`${r.player_a}|${r.player_b}`}
                className="sched-row"
                role="row"
                style={{
                  borderLeftColor:
                    r.histWinPct == null ? "var(--muted2)" : wc(r.histWinPct),
                }}
              >
                <PairName r={r} />
                <div role="cell" className="sched-col all">
                  <AllTimeCell r={r} />
                </div>
                <div role="cell" className="sched-col recent">
                  <RecentCell r={r} status={recentStatus} />
                </div>
              </div>
            ))}
          </div>
        )}
        {/* ── Scheduled: table (wider screens) ───────────────────────────── */}
        {isScheduled && !loading && schedSorted.length > 0 && (
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table className="paired-table sched-table">
              <thead>
                <tr>
                  <th style={{ cursor: "default" }}>Player A</th>
                  <th style={{ cursor: "default" }}>Player B</th>
                  <th style={{ cursor: "default" }}>Scheduled</th>
                  <th
                    aria-sort={schedAria("all")}
                    style={{ cursor: "pointer" }}
                    onClick={() => toggleSched("all")}
                  >
                    All-time win%{tableArrow("all")}
                  </th>
                  <th
                    aria-sort={schedAria("recent")}
                    style={{ cursor: "pointer" }}
                    onClick={() => toggleSched("recent")}
                  >
                    {recentMonths} mo win%{tableArrow("recent")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {schedSorted.map((r) => (
                  <tr key={`${r.player_a}|${r.player_b}`}>
                    <td style={{ fontWeight: 600 }}>{r.name_a}</td>
                    <td style={{ fontWeight: 600 }}>{r.name_b}</td>
                    <td style={{ textAlign: "center" }}>×{r.matches}</td>
                    <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                      <AllTimeCell r={r} />
                    </td>
                    <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                      <RecentCell r={r} status={recentStatus} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {isScheduled && !loading && schedSorted.length > 0 && (
          <div
            style={{
              padding: "8px 12px 10px",
              fontSize: 11,
              lineHeight: 1.4,
              color: "var(--muted)",
            }}
          >
            ▲ improving &nbsp;→ steady &nbsp;▼ declining (recent vs all-time,
            10-point gap, needs 3+ recent games). (n) = games together.
          </div>
        )}

        {/* ── Desktop table ──────────────────────────────────────────────── */}
        {!isScheduled && !loading && sorted.length > 0 && (
          <div className="table-wrap">
            <table className="paired-table">
              <thead>
                <tr>
                  <th>Player A</th>
                  <th>Player B</th>
                  <th
                    style={{ cursor: "pointer" }}
                    onClick={() => toggleSort("matches")}
                  >
                    {isScheduled ? "Scheduled" : "Matches"}
                    {arr("matches")}
                  </th>
                  {!isScheduled && (
                    <>
                      <th
                        style={{ cursor: "pointer" }}
                        onClick={() => toggleSort("wins")}
                      >
                        Wins{arr("wins")}
                      </th>
                      <th
                        style={{ cursor: "pointer" }}
                        onClick={() => toggleSort("losses")}
                      >
                        Losses{arr("losses")}
                      </th>
                    </>
                  )}
                  {dayGames && <th>Games</th>}
                  <th
                    style={{
                      cursor: isScheduled ? "default" : "pointer",
                      opacity: isScheduled ? 0.5 : 1,
                    }}
                    onClick={() => toggleSort("winPct")}
                  >
                    {isScheduled ? "All-time Win%" : `Win%${arr("winPct")}`}
                  </th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={`${r.player_a}|${r.player_b}`}>
                    <td style={{ fontWeight: 600 }}>{r.name_a}</td>
                    <td style={{ fontWeight: 600 }}>{r.name_b}</td>
                    <td style={{ textAlign: "center" }}>{r.matches}</td>
                    {!isScheduled && (
                      <>
                        <td
                          style={{
                            textAlign: "center",
                            color: "var(--success)",
                            fontWeight: 700,
                          }}
                        >
                          {r.wins}
                        </td>
                        <td
                          style={{
                            textAlign: "center",
                            color: "var(--danger)",
                            fontWeight: 700,
                          }}
                        >
                          {r.losses}
                        </td>
                      </>
                    )}
                    {dayGames && (
                      <td>
                        {gamesFor(r) && <PairGameScores games={gamesFor(r)} />}
                      </td>
                    )}
                    <td style={{ textAlign: "center" }}>
                      {isScheduled ? (
                        r.histWinPct != null ? (
                          <span
                            style={{
                              fontWeight: 800,
                              color: wc(r.histWinPct),
                              background: wbg(r.histWinPct),
                              padding: "2px 6px",
                              borderRadius: 6,
                              fontSize: 11,
                            }}
                          >
                            {r.histWinPct}% ({r.histMatches}M)
                          </span>
                        ) : (
                          <span
                            style={{ color: "var(--muted2)", fontSize: 11 }}
                          >
                            new
                          </span>
                        )
                      ) : (
                        <span
                          style={{
                            fontWeight: 800,
                            color: wc(r.winPct),
                            background: wbg(r.winPct),
                            padding: "2px 6px",
                            borderRadius: 6,
                          }}
                        >
                          {r.winPct}%
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* ── Mobile cards ───────────────────────────────────────────────── */}
        {!isScheduled &&
          !loading &&
          sorted.length > 0 &&
          sorted.map((r) => (
            <div key={`${r.player_a}|${r.player_b}`} className="pair-row-card">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  marginBottom: 8,
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                    {r.name_a} & {r.name_b}
                  </div>
                  <div style={{ fontSize: 11, color: "var(--muted)" }}>
                    {isScheduled
                      ? `${r.matches} game${r.matches !== 1 ? "s" : ""} scheduled`
                      : `${r.matches} matches together`}
                  </div>
                  {/* Historical pill — only in scheduled mode */}
                  {isScheduled && r.histWinPct != null && (
                    <span
                      style={{
                        display: "inline-block",
                        marginTop: 4,
                        fontSize: 10,
                        fontWeight: 700,
                        padding: "1px 7px",
                        borderRadius: 20,
                        background: "rgba(9,105,218,0.09)",
                        color: "var(--primary)",
                        border: "1px solid rgba(9,105,218,0.2)",
                      }}
                    >
                      all-time: {r.histWinPct}% ({r.histMatches}M)
                    </span>
                  )}
                  {isScheduled && r.histWinPct == null && (
                    <span
                      style={{
                        display: "inline-block",
                        marginTop: 4,
                        fontSize: 10,
                        padding: "1px 7px",
                        borderRadius: 20,
                        background: "var(--surface2)",
                        color: "var(--muted2)",
                        border: "1px solid var(--border)",
                      }}
                    >
                      new pair
                    </span>
                  )}
                </div>
                {/* Win% badge — recorded mode only */}
                {!isScheduled && (
                  <span
                    style={{
                      fontWeight: 800,
                      fontSize: 18,
                      color: wc(r.winPct),
                      background: wbg(r.winPct),
                      padding: "2px 8px",
                      borderRadius: 8,
                    }}
                  >
                    {r.winPct}%
                  </span>
                )}
              </div>

              {/* Stats row */}
              <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
                {!isScheduled ? (
                  <>
                    {[
                      ["Played", r.matches, "var(--text)"],
                      ["Wins", r.wins, "var(--success)"],
                      ["Losses", r.losses, "var(--danger)"],
                    ].map(([label, val, color]) => (
                      <div key={label} style={{ textAlign: "center" }}>
                        <div style={{ fontWeight: 800, fontSize: 16, color }}>
                          {val}
                        </div>
                        <div
                          style={{
                            fontSize: 9,
                            color: "var(--muted)",
                            textTransform: "uppercase",
                            fontWeight: 600,
                          }}
                        >
                          {label}
                        </div>
                      </div>
                    ))}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      {gamesFor(r) ? (
                        <PairGameScores games={gamesFor(r)} />
                      ) : (
                        <div
                          style={{
                            height: 4,
                            background: "var(--surface3)",
                            borderRadius: 2,
                            overflow: "hidden",
                          }}
                        >
                          <div
                            style={{
                              height: "100%",
                              width: `${r.winPct}%`,
                              background: wc(r.winPct),
                              borderRadius: 2,
                            }}
                          />
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{ textAlign: "center" }}>
                      <div
                        style={{
                          fontWeight: 800,
                          fontSize: 16,
                          color: "var(--text)",
                        }}
                      >
                        {r.matches}
                      </div>
                      <div
                        style={{
                          fontSize: 9,
                          color: "var(--muted)",
                          textTransform: "uppercase",
                          fontWeight: 600,
                        }}
                      >
                        Today
                      </div>
                    </div>
                    {r.histMatches > 0 && (
                      <>
                        <div style={{ textAlign: "center" }}>
                          <div
                            style={{
                              fontWeight: 800,
                              fontSize: 16,
                              color: "var(--muted)",
                            }}
                          >
                            {r.histMatches}
                          </div>
                          <div
                            style={{
                              fontSize: 9,
                              color: "var(--muted)",
                              textTransform: "uppercase",
                              fontWeight: 600,
                            }}
                          >
                            All-time
                          </div>
                        </div>
                        <div style={{ flex: 1 }}>
                          <div
                            style={{
                              height: 4,
                              background: "var(--surface3)",
                              borderRadius: 2,
                              overflow: "hidden",
                            }}
                          >
                            <div
                              style={{
                                height: "100%",
                                width: `${r.histWinPct}%`,
                                background: wc(r.histWinPct),
                                borderRadius: 2,
                              }}
                            />
                          </div>
                          <div
                            style={{
                              fontSize: 9,
                              color: "var(--muted2)",
                              marginTop: 2,
                            }}
                          >
                            historical win rate
                          </div>
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          ))}

        {/* Hint for the game-score chips, at the bottom of the list */}
        {dayGames && !isScheduled && !loading && sorted.length > 0 && (
          <div className="pg-legend">
            <span>Game scores, each pair's own points first:</span>
            <span className="pg-chip is-win">won</span>
            <span className="pg-chip is-loss">lost</span>
          </div>
        )}
      </div>
      <div style={{ height: 16 }} />
    </div>
  );
}
