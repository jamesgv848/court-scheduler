// src/pages/SchedulePage.jsx
import React, {
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { supabase } from "../supabaseClient";
import { generateSchedule } from "../utils/scheduler.simple";
import { groupRounds, lastCourtCount, lastRound } from "../utils/rounds";
import {
  fetchPlayers,
  fetchPairingHistoryMap,
  fetchOpponentHistoryMap,
  fetchPlayerTotalsOverall,
  saveScheduleToDb,
  fetchMatchesForDate,
  fetchLatestScheduleDate,
  deleteScheduleForDate,
  fetchPairingStatsRecorded,
  fetchPlayerTotalsForRange,
  fetchSessionDates,
} from "../api/supabase-actions";
import {
  SkipEndIcon,
  SpinnerIcon,
  ExportSparkleIcon,
  ScheduleCopyIcon,
} from "../components/ButtonIcons";
import { buildScheduleJson } from "../utils/scheduleExport";
import { buildDayAnalysisText } from "../utils/dayAnalysis";
import { buildStrengthText, buildPairingStatsText } from "../utils/promptStats";
import {
  ODDS_SESSIONS,
  buildOddsModel,
  matchupsForDay,
} from "../utils/matchupOdds";
import MatchCard from "../components/MatchCard";
import DateField from "../components/DateField";
import { parseScore } from "../utils/pairGames";
import ConfirmModal from "../components/ConfirmModal";
import useNotice from "../hooks/useNotice";

const STORAGE_KEY = "cs_selected_date";

// YYYY-MM-DD shifted by whole days / months (local calendar, no time zones)
function shiftIso(iso, { days = 0, months = 0 }) {
  const d = new Date(iso + "T00:00:00");
  d.setMonth(d.getMonth() + months);
  d.setDate(d.getDate() + days);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Copy text that is built asynchronously. Passing the pending text to the
// clipboard keeps the tap's permission alive while the stats are fetched.
async function copyTextLater(textPromise) {
  if (window.ClipboardItem && navigator.clipboard?.write) {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": textPromise.then(
          (t) => new Blob([t], { type: "text/plain" }),
        ),
      }),
    ]);
    return;
  }
  await navigator.clipboard.writeText(await textPromise);
}

// Chat apps (ChatGPT, Gemini and others) cut a pasted message at about this
// many characters. The panel warns a little before it, and offers the text as
// a file to attach instead.
const PASTE_LIMIT = 20000;
const PASTE_WARN_FROM = 19000;

function downloadTextFile(filename, text) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function SchedulePage() {
  const [players, setPlayers] = useState([]);
  const [available, setAvailable] = useState([]);
  const [courtsInput, setCourtsInput] = useState("1");
  const [matchesPerCourtInput, setMatchesPerCourtInput] = useState("5");
  const [date, setDate] = useState(() => {
    return (
      window.localStorage.getItem(STORAGE_KEY) ||
      new Date().toISOString().slice(0, 10)
    );
  });
  const [preview, setPreview] = useState([]);
  const [savedMatches, setSavedMatches] = useState([]);
  // Date that savedMatches belongs to (the load for `date` may still be running)
  const [savedDate, setSavedDate] = useState("");
  const [loadingLatest, setLoadingLatest] = useState(false);
  // True until the Courts/Rounds boxes have been synced to the date just
  // chosen. Set on first load, date change and Latest; NOT on realtime reloads,
  // so numbers typed for a new schedule are never overwritten.
  const syncCounts = useRef(true);
  const [syncTick, setSyncTick] = useState(0); // re-run the fill on the same date
  const loadSeq = useRef(0);
  const lastSig = useRef(""); // last saved-matches payload shown (for quiet refresh)
  const savedDateRef = useRef(null);
  // Players + Generate panel: null = automatic (open when the date has no
  // schedule yet or a preview is waiting to be saved), true/false = the user's
  // choice for the current date.
  const [planOverride, setPlanOverride] = useState(null);
  // True until the live round has been scrolled into view for the date just
  // chosen (first load, date change, Latest). Not set by realtime reloads.
  const scrollToLive = useRef(true);
  const roundsRef = useRef(null);
  const [pairingMap, setPairingMap] = useState(new Map());
  const [opponentMap, setOpponentMap] = useState(new Map());
  const [ratingsMap, setRatingsMap] = useState(new Map());
  const { notify, noticeModal } = useNotice();
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [extraRules, setExtraRules] = useState("");
  const [focusIds, setFocusIds] = useState([]);
  const [focusQuestion, setFocusQuestion] = useState("");
  const [htmlReport, setHtmlReport] = useState(true);
  const [copying, setCopying] = useState(false);
  // Stats from before the date, fetched once per date while the panel is open
  // so the prompt length can be shown live as the options change
  const [analysisData, setAnalysisData] = useState(null);
  const [analysisDataError, setAnalysisDataError] = useState("");
  // Stats before the date, used for the flame (even match) and bolt (upset)
  const [oddsModel, setOddsModel] = useState(null);
  const [loadingSave, setLoadingSave] = useState(false);
  const [loadingMatches, setLoadingMatches] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [modalState, setModalState] = useState({
    open: false,
    type: null,
    payload: null,
    loading: false,
  });

  const playersMap = Object.fromEntries(
    (players || []).map((p) => [p.id, p.name]),
  );
  const parsePositiveInt = (v, fallback = 1) => {
    const n = parseInt(String(v ?? "").trim(), 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };

  // ── Data loaders ────────────────────────────────
  const loadPlayers = useCallback(async () => {
    try {
      const { data, error } = await fetchPlayers();
      if (error) throw error;
      setPlayers(data || []);
    } catch (err) {
      console.error("loadPlayers", err);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      setPairingMap(await fetchPairingHistoryMap());
      setOpponentMap(await fetchOpponentHistoryMap());
    } catch (err) {
      console.error("loadHistory", err);
    }
  }, []);

  const loadRatings = useCallback(async () => {
    try {
      const { data, error } = await fetchPlayerTotalsOverall();
      if (error) throw error;
      const map = new Map();
      (data || []).forEach((r) =>
        map.set(r.id, Math.max(50, Number(r.win_pct ?? 0))),
      );
      setRatingsMap(map);
    } catch (err) {
      console.error("loadRatings", err);
    }
  }, []);

  // silent = background refresh (realtime, catch-up, polling): no spinner, and
  // no state change when nothing differs, so the page does not flicker.
  const fetchMatches = useCallback(
    async (silent) => {
      const seq = ++loadSeq.current;
      try {
        if (!silent) setLoadingMatches(true);
        const { data, error } = await fetchMatchesForDate(date);
        if (error) throw error;
        if (seq !== loadSeq.current) return; // a newer load superseded this one
        const rows = data || [];
        const sig = JSON.stringify(rows);
        if (
          !silent ||
          sig !== lastSig.current ||
          savedDateRef.current !== date
        ) {
          lastSig.current = sig;
          savedDateRef.current = date;
          setSavedMatches(rows);
          setSavedDate(date);
        }
      } catch (err) {
        console.error("loadSavedMatches", err);
      } finally {
        if (seq === loadSeq.current) setLoadingMatches(false);
      }
    },
    [date],
  );
  const loadSavedMatches = useCallback(
    () => fetchMatches(false),
    [fetchMatches],
  );
  const refreshQuiet = useCallback(() => fetchMatches(true), [fetchMatches]);

  useEffect(() => {
    loadPlayers();
    loadHistory();
    loadRatings();
    loadSavedMatches();
  }, [loadPlayers, loadHistory, loadSavedMatches, loadRatings]);
  useEffect(() => {
    if (date) window.localStorage.setItem(STORAGE_KEY, date);
  }, [date]);

  // Live updates from other devices.
  // Realtime is best-effort: a phone that sleeps, switches tabs or changes
  // network misses events and nothing replays them. So alongside the
  // subscription we re-read the day quietly when (a) the subscription connects
  // or reconnects, (b) the page becomes visible / focused / back online, and
  // (c) every 30 s while visible. Deletes cannot be filtered by date on the
  // server (only the primary key arrives), so they use an unfiltered binding.
  useEffect(() => {
    if (!date) return undefined;

    let debounce = null;
    const onChange = () => {
      clearTimeout(debounce); // a saved schedule is many inserts: reload once
      debounce = setTimeout(refreshQuiet, 250);
    };

    const channel = supabase
      .channel(`public:matches:date=${date}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "matches",
          filter: `match_date=eq.${date}`,
        },
        onChange,
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "matches" },
        onChange,
      )
      .subscribe((status, err) => {
        if (status === "SUBSCRIBED") refreshQuiet();
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn("schedule realtime", status, err?.message || "");
        }
      });

    let last = 0;
    const catchUp = () => {
      if (document.hidden) return;
      const now = Date.now();
      if (now - last < 1500) return; // several triggers fire together on resume
      last = now;
      refreshQuiet();
    };
    document.addEventListener("visibilitychange", catchUp);
    window.addEventListener("focus", catchUp);
    window.addEventListener("online", catchUp);
    window.addEventListener("pageshow", catchUp);
    const poll = setInterval(catchUp, 30000);

    return () => {
      clearTimeout(debounce);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", catchUp);
      window.removeEventListener("focus", catchUp);
      window.removeEventListener("online", catchUp);
      window.removeEventListener("pageshow", catchUp);
      try {
        supabase.removeChannel(channel);
      } catch (e) {
        /* ignore */
      }
    };
  }, [date, refreshQuiet]);

  function chooseDate(d) {
    syncCounts.current = true; // fill Courts/Rounds once this date has loaded
    scrollToLive.current = true; // and bring the live round into view
    setPlanOverride(null);
    setAnalysisOpen(false);
    setFocusIds([]);
    setFocusQuestion("");
    setSyncTick((t) => t + 1);
    setDate(d);
  }

  async function loadLatest() {
    setLoadingLatest(true);
    try {
      const { data, error } = await fetchLatestScheduleDate();
      if (error) throw error;
      if (!data) {
        notify(
          "warning",
          "No saved schedules yet",
          "Generate and save a schedule first.",
        );
        return;
      }
      chooseDate(data);
    } catch (err) {
      console.error("loadLatest", err);
      notify("error", "Could not find the latest schedule", err.message);
    } finally {
      setLoadingLatest(false);
    }
  }

  function toggleAvailable(id) {
    setAvailable((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  // ── Actions ──────────────────────────────────────
  async function _doGenerate() {
    const courts = parsePositiveInt(courtsInput, 1);
    const matchesPerCourt = parsePositiveInt(matchesPerCourtInput, 5);

    if (!available || available.length < 4) {
      notify(
        "warning",
        "Select at least 4 players",
        "Pick the players for this session, then press Generate.",
      );
      return;
    }

    try {
      const lastR = lastRound(savedMatches);
      const rawSchedule = generateSchedule({
        players: available,
        courts,
        matchesPerCourt,
        existingMatches: savedMatches,
        startRound: (lastR?.round || 0) + 1,
        startIndex:
          savedMatches.reduce((mx, m) => Math.max(mx, m.match_index || 0), 0) +
          1,
      });

      // 🟢 Build resting per round (efficient version)
      const roundsMap = {};

      rawSchedule.forEach((m) => {
        if (!roundsMap[m.round]) {
          roundsMap[m.round] = {
            matches: [],
            played: new Set(),
          };
        }
        roundsMap[m.round].matches.push(m);
        m.players.forEach((p) => roundsMap[m.round].played.add(p));
      });

      const enriched = [];

      Object.entries(roundsMap).forEach(([round, data]) => {
        const resting = available.filter((p) => !data.played.has(p));

        data.matches.forEach((m) => {
          enriched.push({
            ...m,
            resting: resting.length ? resting : null,
          });
        });
      });

      setPreview(enriched);
    } catch (err) {
      console.error("generate error", err);
      notify("error", "Could not generate", err.message);
    }
  }

  async function _doSave() {
    if (!preview || preview.length === 0) {
      notify("warning", "No schedule to save", "Generate a schedule first.");
      return;
    }
    setLoadingSave(true);
    try {
      const { error } = await saveScheduleToDb(preview, date);
      if (error) throw error;
      // calendar dots (scheduled / recorded dates) are now out of date
      window.dispatchEvent(new Event("scores-changed"));
      await loadSavedMatches();
      setPreview([]);
      await loadHistory();
      notify(
        "success",
        hasGames ? "Games added" : "Schedule saved",
        hasGames
          ? `${preview.length} games added to ${date}.`
          : `The schedule for ${date} is saved.`,
      );
    } catch (err) {
      notify("error", "Could not save", err.message);
    } finally {
      setLoadingSave(false);
    }
  }

  async function _doClear() {
    if (!date) {
      notify("warning", "Select a date first");
      return;
    }
    setClearing(true);
    try {
      const { data, error } = await deleteScheduleForDate(date);
      if (error) throw error;
      window.dispatchEvent(new Event("scores-changed"));
      await loadSavedMatches();
      setPreview([]);
      setAvailable([]);
      await loadHistory();
      notify(
        "success",
        "Schedule cleared",
        `Removed ${data?.length ?? 0} matches for ${date}.`,
      );
    } catch (err) {
      notify("error", "Could not clear", err.message);
    } finally {
      setClearing(false);
    }
  }

  function handleGenerateConfirm() {
    if (!available || available.length < 4) {
      notify(
        "warning",
        "Select at least 4 players",
        "Pick the players for this session, then press Generate.",
      );
      return;
    }
    setModalState({
      open: true,
      type: "generate",
      payload: null,
      loading: false,
    });
  }
  function handleSaveConfirm() {
    if (!preview || preview.length === 0) {
      notify("warning", "Generate first", "Press Generate, then Save.");
      return;
    }
    setModalState({ open: true, type: "save", payload: null, loading: false });
  }
  function handleClearConfirm() {
    if (!date) {
      notify("warning", "Select a date first");
      return;
    }
    setModalState({ open: true, type: "clear", payload: null, loading: false });
  }
  async function handleModalConfirm() {
    setModalState((s) => ({ ...s, loading: true }));
    try {
      if (modalState.type === "generate") await _doGenerate();
      else if (modalState.type === "save") await _doSave();
      else if (modalState.type === "clear") await _doClear();
    } finally {
      setModalState({ open: false, type: null, payload: null, loading: false });
    }
  }

  // ── Round-derived values ─────────────────────────
  // Courts of the day's latest round: what "Add games" continues with
  const lastCourts = useMemo(
    () => lastCourtCount(savedMatches) || 1,
    [savedMatches],
  );
  const dayPlayers = useMemo(() => {
    const ids = new Set();
    savedMatches.forEach((m) =>
      (m.player_ids || []).forEach((p) => ids.add(p)),
    );
    return [...ids];
  }, [savedMatches]);
  const hasGames = savedMatches.length > 0;

  // ── Copy / download the date for GPT analysis ────
  // The stats before the date do not change while the panel is open, so they
  // are fetched once per date; the prompt itself is rebuilt as options change.
  useEffect(() => {
    if (!analysisOpen || !hasGames || !date) return undefined;
    let cancelled = false;
    setAnalysisData(null);
    setAnalysisDataError("");
    (async () => {
      try {
        const before = shiftIso(date, { days: -1 });
        const recentFrom = shiftIso(before, { months: -3 });
        const [pair, overall, recent] = await Promise.all([
          fetchPairingStatsRecorded(null, before),
          fetchPlayerTotalsForRange(null, before),
          fetchPlayerTotalsForRange(recentFrom, before),
        ]);
        const err = pair.error || overall.error || recent.error;
        if (err) throw err;
        if (!cancelled)
          setAnalysisData({
            date,
            pair: pair.data,
            overall: overall.data,
            recent: recent.data,
          });
      } catch (err) {
        console.error("analysis data", err);
        if (!cancelled) setAnalysisDataError(err?.message || String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [analysisOpen, hasGames, date]);

  // Win% before the date (all-time and the last ODDS_SESSIONS sessions), loaded
  // once per date for the flame and bolt on the game cards. A failure only
  // means no symbols; it never blocks the page.
  useEffect(() => {
    setOddsModel(null);
    if (!hasGames || !date) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const before = shiftIso(date, { days: -1 });
        const sessions = await fetchSessionDates(400);
        if (sessions.error) throw sessions.error;
        const recent = (sessions.data || [])
          .map((r) => r.match_date)
          .filter((d) => d && d < date)
          .slice(0, ODDS_SESSIONS);
        const start = recent.length ? recent[recent.length - 1] : null;
        const none = Promise.resolve({ data: [], error: null });
        const [playersAll, pairsAll, playersRecent, pairsRecent] =
          await Promise.all([
            fetchPlayerTotalsForRange(null, before),
            fetchPairingStatsRecorded(null, before),
            start ? fetchPlayerTotalsForRange(start, before) : none,
            start ? fetchPairingStatsRecorded(start, before) : none,
          ]);
        const err =
          playersAll.error ||
          pairsAll.error ||
          playersRecent.error ||
          pairsRecent.error;
        if (err) throw err;
        if (!cancelled)
          setOddsModel(
            buildOddsModel({
              playersAll: playersAll.data,
              playersRecent: playersRecent.data,
              pairsAll: pairsAll.data,
              pairsRecent: pairsRecent.data,
            }),
          );
      } catch (err) {
        console.error("matchup odds", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hasGames, date]);

  const matchups = useMemo(
    () =>
      oddsModel
        ? matchupsForDay(savedMatches, oddsModel, (id) => playersMap[id])
        : new Map(),
    // playersMap is rebuilt each render from `players`
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [oddsModel, savedMatches, players],
  );

  const analysisText = useMemo(() => {
    if (!analysisOpen || !hasGames || analysisData?.date !== date) return "";
    const names = dayPlayers.map((id) => playersMap[id]).filter(Boolean);
    return buildDayAnalysisText({
      date,
      matches: savedMatches,
      nameOf: (id) => playersMap[id] || "?",
      strengthText: buildStrengthText(
        analysisData.overall,
        analysisData.recent,
        names,
      ),
      pairingText: buildPairingStatsText(analysisData.pair, names),
      overallData: analysisData.overall,
      recentData: analysisData.recent,
      pairingData: analysisData.pair,
      extraRules,
      focusIds,
      focusQuestion,
      htmlReport,
    });
    // playersMap is rebuilt each render from `players`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    analysisOpen,
    hasGames,
    analysisData,
    date,
    savedMatches,
    dayPlayers,
    players,
    extraRules,
    focusIds,
    focusQuestion,
    htmlReport,
  ]);
  const analysisLength = analysisText.length;
  const analysisTooLong = analysisLength >= PASTE_WARN_FROM;

  async function copyForAnalysis() {
    if (!analysisText) return;
    setCopying(true);
    try {
      await copyTextLater(Promise.resolve(analysisText));
      notify(
        "success",
        "Copied for GPT",
        `${savedMatches.length} games (${doneGames} with results) and the stats before ${date}, ${analysisLength.toLocaleString("en-GB")} characters. ${
          analysisTooLong
            ? "Long text: if the chat app cuts it, use Download and attach the file."
            : "Paste it into GPT."
        }`,
      );
    } catch (err) {
      console.error("copyForAnalysis", err);
      notify("error", "Could not copy", err?.message || String(err));
    } finally {
      setCopying(false);
    }
  }

  // Copies just the schedule, in the same JSON the Import screen reads
  async function copyScheduleJson() {
    try {
      const { text, games } = buildScheduleJson(
        savedMatches,
        (id) => playersMap[id],
      );
      await copyTextLater(Promise.resolve(text));
      notify(
        "success",
        "Schedule copied",
        `${games} games for ${date} copied to the clipboard, in the same format as the Import screen.`,
      );
    } catch (err) {
      console.error("copyScheduleJson", err);
      notify("error", "Could not copy", err?.message || String(err));
    }
  }

  function downloadForAnalysis() {
    if (!analysisText) return;
    downloadTextFile(`badminton-analysis-${date}.txt`, analysisText);
    notify(
      "success",
      "Downloaded",
      `badminton-analysis-${date}.txt. Attach it in the chat app and ask it to follow the instructions in the file.`,
    );
  }
  const sortedMatches = useMemo(
    () => [...savedMatches].sort((a, b) => a.match_index - b.match_index),
    [savedMatches],
  );
  const roundMap = useMemo(() => groupRounds(sortedMatches), [sortedMatches]);
  const roundEntries = useMemo(
    () => Object.entries(roundMap).sort((a, b) => Number(a[0]) - Number(b[0])),
    [roundMap],
  );

  const totalGames = savedMatches.length;
  const doneGames = savedMatches.filter((m) => m.winner?.length > 0).length;
  const pendingGames = totalGames - doneGames;
  const totalRounds = roundEntries.length;
  const doneRounds = roundEntries.filter(([, ms]) =>
    ms.every((m) => m.winner?.length > 0),
  ).length;
  const currentRound = roundEntries.find(([, ms]) =>
    ms.some((m) => !m.winner?.length),
  )?.[0];
  const progressPct =
    totalGames > 0 ? Math.round((doneGames / totalGames) * 100) : 0;
  // Open by itself when there is nothing saved for the date yet (or a preview
  // is waiting to be saved); folded away while the date's schedule is loading
  // or exists. A tap on the toggle overrides this for the current date.
  const planOpen =
    planOverride ??
    (preview.length > 0 ||
      (savedDate === date && !loadingMatches && savedMatches.length === 0));

  // Bring the live round into view once per date choice, after that date has
  // loaded. Only when something sits above it (finished rounds); a day that
  // has not started stays at the top with the controls in view.
  useEffect(() => {
    if (!scrollToLive.current || savedDate !== date || loadingMatches) return;
    scrollToLive.current = false;
    const live = roundsRef.current?.querySelector("[data-live-round]");
    if (!live || roundsRef.current.firstElementChild === live) return;
    live.scrollIntoView({ block: "start" });
  }, [savedDate, date, loadingMatches, syncTick, savedMatches]);

  // Fill Courts / Rounds from the loaded schedule (or the defaults when the
  // date has none). Runs once per date choice, after that date has loaded.
  useEffect(() => {
    if (!syncCounts.current || savedDate !== date || loadingMatches) return;
    syncCounts.current = false;
    if (savedMatches.length > 0) {
      // Add games: same courts as the latest round, 5 more rounds, and the
      // players already in the day's games selected
      setCourtsInput(String(lastCourts));
      setMatchesPerCourtInput("5");
      setAvailable(dayPlayers);
    } else {
      // a date without games starts clean: no players carried over from the
      // date that was open before
      setCourtsInput("1");
      setMatchesPerCourtInput("5");
      setAvailable([]);
    }
  }, [
    syncTick,
    savedMatches,
    savedDate,
    date,
    loadingMatches,
    lastCourts,
    dayPlayers,
  ]);

  const fmtDate = (d) => {
    if (!d) return "—";
    return new Date(d + "T00:00:00").toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  };

  return (
    <div className="container">
      {/* ── Controls card ── */}
      <div className="card" style={{ marginTop: 12 }}>
        <div className="card-body">
          {/* Date + latest + counts row */}
          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "flex-end",
              marginBottom: 12,
            }}
          >
            <DateField value={date} onChange={chooseDate} showScheduled />
            <button
              type="button"
              className="btn small schedule-latest-btn"
              onClick={loadLatest}
              disabled={loadingLatest}
              aria-label="Latest schedule"
              title="Latest schedule"
            >
              {loadingLatest ? <SpinnerIcon /> : <SkipEndIcon />}
            </button>
            {hasGames && (
              <button
                type="button"
                className="btn small schedule-latest-btn"
                onClick={() => setAnalysisOpen((o) => !o)}
                aria-expanded={analysisOpen}
                aria-label="Copy for GPT analysis"
                title="Copy for GPT analysis"
              >
                <ExportSparkleIcon />
              </button>
            )}
            {hasGames && (
              <button
                type="button"
                className="btn small schedule-latest-btn"
                onClick={copyScheduleJson}
                aria-label="Copy schedule"
                title="Copy schedule"
              >
                <ScheduleCopyIcon />
              </button>
            )}
          </div>

          {analysisOpen && hasGames && (
            <div className="analysis-panel">
              <div className="form-label">
                Focus on (optional, up to 3)
                {focusIds.length > 0 && (
                  <span className="badge blue" style={{ marginLeft: 8 }}>
                    {focusIds.length} selected
                  </span>
                )}
              </div>
              <div className="analysis-hint" style={{ margin: "2px 0 6px" }}>
                None selected gives the report for the whole group.
              </div>
              <div className="analysis-chips">
                {[...dayPlayers]
                  .sort((a, b) =>
                    (playersMap[a] || "").localeCompare(playersMap[b] || ""),
                  )
                  .map((id) => {
                    const on = focusIds.includes(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        className={`ss-chip${on ? " on" : ""}`}
                        aria-pressed={on}
                        onClick={() =>
                          setFocusIds((prev) =>
                            prev.includes(id)
                              ? prev.filter((x) => x !== id)
                              : prev.length >= 3
                                ? prev
                                : [...prev, id],
                          )
                        }
                      >
                        {playersMap[id] || "?"}
                      </button>
                    );
                  })}
              </div>
              <label
                className="form-label"
                htmlFor="analysis-question"
                style={{ marginTop: 10 }}
              >
                Anything specific to look at? (optional)
              </label>
              <textarea
                id="analysis-question"
                className="analysis-box"
                rows={2}
                value={focusQuestion}
                onChange={(e) => setFocusQuestion(e.target.value)}
                placeholder="e.g. why does he lose with weak partners"
              />
              <label
                className="form-label"
                htmlFor="analysis-rules"
                style={{ marginTop: 10 }}
              >
                Extra rules used for this schedule (optional)
              </label>
              <textarea
                id="analysis-rules"
                className="analysis-box"
                rows={2}
                value={extraRules}
                onChange={(e) => setExtraRules(e.target.value)}
                placeholder="e.g. Nagu and Bikram not together"
              />
              <label className="analysis-check">
                <input
                  type="checkbox"
                  checked={htmlReport}
                  onChange={(e) => setHtmlReport(e.target.checked)}
                />
                <span>Ask GPT for a formatted HTML report</span>
              </label>
              <div className="analysis-hint">
                Copies this date&apos;s games, results and scores, the stats
                from before the date, and instructions for GPT.
              </div>
              <div
                className={`analysis-length${analysisTooLong ? " long" : ""}`}
                role="status"
              >
                {analysisDataError ? (
                  <span>Could not load the stats: {analysisDataError}</span>
                ) : !analysisText ? (
                  <span>Preparing the stats…</span>
                ) : (
                  <>
                    <span className="analysis-length-count">
                      {analysisLength.toLocaleString("en-GB")} characters
                    </span>
                    {analysisTooLong && (
                      <span>
                        {" "}
                        {analysisLength > PASTE_LIMIT
                          ? "Over the limit."
                          : "Close to the limit."}{" "}
                        Chat apps often cut a pasted message at about{" "}
                        {PASTE_LIMIT.toLocaleString("en-GB")} characters. Use
                        Download and attach the file instead, or untick the HTML
                        report.
                      </span>
                    )}
                  </>
                )}
              </div>
              <div className="analysis-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={copyForAnalysis}
                  disabled={copying || !analysisText}
                >
                  {copying ? "Copying…" : "Copy"}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={downloadForAnalysis}
                  disabled={!analysisText}
                >
                  Download
                </button>
              </div>
            </div>
          )}

          {/* Progress bar */}
          {totalGames > 0 && (
            <div className="round-progress-wrap">
              <div className="round-progress-stats">
                <div className="round-progress-badges">
                  <span className="badge green">{doneGames} done</span>
                  <span className="badge">{pendingGames} pending</span>
                  <span className="badge round">
                    R{doneRounds}/{totalRounds}
                  </span>
                </div>
                <span className="round-progress-pct">{progressPct}%</span>
              </div>
              <div className="round-progress-bar">
                <div
                  className="round-progress-fill"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Players + Generate: folded away once the date has a schedule */}
          <button
            type="button"
            className="plan-toggle"
            onClick={() => setPlanOverride(!planOpen)}
            aria-expanded={planOpen}
            aria-controls="schedule-plan"
          >
            <span className="plan-toggle-label">
              {hasGames
                ? `👥 Add games${
                    available.length > 0 ? ` · ${available.length} players` : ""
                  }`
                : `👥 Players${
                    available.length > 0 ? ` · ${available.length}` : ""
                  } · Generate`}
            </span>
            <span
              className={`rf-chev${planOpen ? " up" : ""}`}
              aria-hidden="true"
            >
              <ChevronIcon />
            </span>
          </button>

          {planOpen && (
            <div id="schedule-plan" className="plan-panel">
              {/* Courts and rounds for the games to generate */}
              <div className="plan-counts">
                <div>
                  <label className="form-label">Courts</label>
                  <input
                    className="number-input schedule-count-input"
                    type="text"
                    inputMode="numeric"
                    value={courtsInput}
                    onChange={(e) => setCourtsInput(e.target.value)}
                  />
                </div>
                <div>
                  <label className="form-label">
                    {hasGames ? "Add rounds" : "Rounds"}
                  </label>
                  <input
                    className="number-input schedule-count-input"
                    type="text"
                    inputMode="numeric"
                    value={matchesPerCourtInput}
                    onChange={(e) => setMatchesPerCourtInput(e.target.value)}
                  />
                </div>
              </div>

              {/* Player chips */}
              <div style={{ marginBottom: 10 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 7,
                  }}
                >
                  <label className="form-label" style={{ margin: 0 }}>
                    Players
                  </label>
                  <button
                    className="btn small"
                    onClick={() => setAvailable(players.map((p) => p.id))}
                  >
                    All
                  </button>
                  <button
                    className="btn small"
                    onClick={() => setAvailable([])}
                  >
                    None
                  </button>
                  {available.length > 0 && (
                    <span className="badge blue">
                      {available.length} selected
                    </span>
                  )}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {players.map((p) => {
                    const on = available.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        onClick={() => toggleAvailable(p.id)}
                        style={{
                          padding: "5px 10px",
                          borderRadius: 20,
                          border: "1px solid",
                          fontSize: 12,
                          fontWeight: 500,
                          cursor: "pointer",
                          background: on
                            ? "var(--primary-dim)"
                            : "var(--surface)",
                          color: on ? "var(--primary)" : "var(--muted)",
                          borderColor: on
                            ? "var(--primary-border)"
                            : "var(--border)",
                        }}
                      >
                        {p.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Action buttons */}
              <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
                <button
                  className="btn generate"
                  onClick={handleGenerateConfirm}
                >
                  ⚡ Generate
                </button>
                {preview.length > 0 && (
                  <button
                    className="btn primary"
                    onClick={handleSaveConfirm}
                    disabled={loadingSave}
                  >
                    {loadingSave ? "Saving…" : "💾 Save"}
                  </button>
                )}
                {savedMatches.length > 0 && (
                  <button
                    className="btn danger"
                    onClick={handleClearConfirm}
                    disabled={clearing}
                  >
                    {clearing ? "Clearing…" : "🗑 Clear"}
                  </button>
                )}
                <button
                  className="btn"
                  onClick={loadSavedMatches}
                  disabled={loadingMatches}
                >
                  {loadingMatches ? "…" : "↺"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Preview ── */}
      {preview.length > 0 &&
        (() => {
          const previewRounds = groupRounds(preview);
          const previewEntries = Object.entries(previewRounds).sort(
            (a, b) => Number(a[0]) - Number(b[0]),
          );
          // games each selected player will have once the preview is saved
          const afterCounts = available.map((id) => {
            let n = 0;
            [...savedMatches, ...preview].forEach((m) => {
              if ((m.player_ids || m.players || []).includes(id)) n += 1;
            });
            return n;
          });
          const minG = Math.min(...afterCounts);
          const maxG = Math.max(...afterCounts);
          return (
            <>
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: "var(--primary)",
                  textTransform: "uppercase",
                  letterSpacing: 0.8,
                  marginBottom: 8,
                }}
              >
                Preview — {preview.length} games · {previewEntries.length}{" "}
                rounds
                {hasGames && previewEntries.length > 0
                  ? ` after round ${Number(previewEntries[0][0]) - 1}`
                  : ""}
              </div>
              {afterCounts.length > 0 && (
                <div className="plan-note">
                  {minG === maxG
                    ? `Games per player after saving: everyone ${maxG}`
                    : `Games per player after saving: ${minG} to ${maxG}`}
                </div>
              )}
              {previewEntries.map(([r, ms]) => (
                <PreviewRoundBlock
                  key={r}
                  roundNum={r}
                  roundMatches={ms}
                  playersMap={playersMap}
                />
              ))}
            </>
          );
        })()}

      {/* ── Saved matches — round blocks ── */}
      {roundEntries.length > 0 && (
        <>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 8,
            }}
          >
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: "var(--muted)",
                textTransform: "uppercase",
                letterSpacing: 0.8,
              }}
            >
              {fmtDate(date)}
            </span>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>
              {totalGames} games · {totalRounds} rounds
            </span>
          </div>
          <div ref={roundsRef}>
            {roundEntries.map(([roundNum, roundMatches]) => (
              <RoundBlock
                key={`${savedDate}-${roundNum}`}
                roundNum={roundNum}
                roundMatches={roundMatches}
                currentRound={currentRound}
                playersMap={playersMap}
                matchups={matchups}
                onChange={loadSavedMatches}
              />
            ))}
          </div>
        </>
      )}

      {!preview.length && !savedMatches.length && !loadingMatches && (
        <div className="card">
          <div className="empty-state">
            <div className="empty-icon">🏸</div>
            <div style={{ fontSize: 13 }}>
              Select players and generate, or import from GPT.
            </div>
          </div>
        </div>
      )}
      {loadingMatches && (
        <div
          style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}
        >
          Loading…
        </div>
      )}

      <div style={{ height: 16 }} />

      {noticeModal}

      <ConfirmModal
        open={modalState.open}
        title={
          modalState.type === "clear"
            ? "Clear schedule?"
            : modalState.type === "save"
              ? hasGames
                ? "Add games?"
                : "Save schedule?"
              : modalState.type === "generate"
                ? hasGames
                  ? "Generate more games?"
                  : "Generate schedule?"
                : "Confirm"
        }
        message={
          modalState.type === "clear"
            ? `Remove all matches and scores for ${date}. Cannot be undone.`
            : modalState.type === "save"
              ? hasGames
                ? `Add ${preview.length} games after the ${savedMatches.length} already on ${date}?`
                : `Save the generated schedule for ${date}?`
              : hasGames
                ? `Generate a preview of ${parsePositiveInt(matchesPerCourtInput, 5)} more rounds on ${parsePositiveInt(courtsInput, 1)} ${parsePositiveInt(courtsInput, 1) === 1 ? "court" : "courts"} for ${date}? Your ${savedMatches.length} saved games stay. (Does not save until you press Save)`
                : `Generate a preview for ${date}? (Does not save until you press Save)`
        }
        onCancel={() =>
          setModalState({
            open: false,
            type: null,
            payload: null,
            loading: false,
          })
        }
        onConfirm={handleModalConfirm}
        confirmLabel={
          modalState.type === "clear"
            ? "Clear"
            : modalState.type === "save"
              ? hasGames
                ? "Add"
                : "Save"
              : "Generate"
        }
        cancelLabel="Cancel"
        loading={modalState.loading}
      />
    </div>
  );
}

// ── Round block (saved matches) ────────────────────────────────────────────
// A round with every game recorded folds into one short row (tap to open it
// and edit, undo or rate); the live round and upcoming rounds stay open.
function RoundBlock({
  roundNum,
  roundMatches,
  currentRound,
  playersMap,
  matchups,
  onChange,
}) {
  const [open, setOpen] = useState(false);
  const total = roundMatches.length;
  const partDone = roundMatches.filter((m) => m.winner?.length > 0).length;
  const allDone = partDone === total;
  const isCurrent = String(roundNum) === String(currentRound);
  const games = [...roundMatches].sort((a, b) => a.court - b.court);
  // Resting is stored on every game of the round but is cleared on a game when
  // its players are edited, so read all of them, and drop anyone now playing.
  const playingIds = new Set(games.flatMap((m) => m.player_ids || []));
  const restingIds = [
    ...new Set(roundMatches.flatMap((m) => m.resting_player_ids || [])),
  ].filter((id) => !playingIds.has(id));
  const resting = restingIds.map((id) => playersMap[id]).filter(Boolean);

  if (allDone && !open) {
    return (
      <button
        type="button"
        className="round-folded"
        onClick={() => setOpen(true)}
        aria-expanded="false"
        aria-label={`Round ${roundNum}, all games recorded. Show games`}
      >
        <span className="rb-num done">{roundNum}</span>
        <span className="rf-rows">
          {games.map((m) => (
            <FoldedGame
              key={m.id}
              match={m}
              playersMap={playersMap}
              matchup={matchups?.get(m.id)}
            />
          ))}
        </span>
        <span className="rf-chev" aria-hidden="true">
          <ChevronIcon />
        </span>
      </button>
    );
  }

  const headInner = (
    <>
      <span className={`rb-num${allDone ? " done" : isCurrent ? " now" : ""}`}>
        {roundNum}
      </span>
      {isCurrent && <span className="round-badge-now">NOW</span>}
      <span className="rb-rest">
        {resting.length > 0 ? `Rest: ${resting.join(", ")}` : ""}
      </span>
      <span className="rb-count">
        {partDone}/{total}
      </span>
      {allDone && (
        <span className="rf-chev up" aria-hidden="true">
          <ChevronIcon />
        </span>
      )}
    </>
  );

  return (
    <div
      className={`round-block${isCurrent ? " round-current" : ""}${allDone ? " round-done" : ""}`}
      data-live-round={isCurrent ? "" : undefined}
    >
      {allDone ? (
        <button
          type="button"
          className="rb-head rb-head-btn"
          onClick={() => setOpen(false)}
          aria-expanded="true"
          aria-label={`Round ${roundNum}, ${partDone} of ${total} recorded. Hide games`}
        >
          {headInner}
        </button>
      ) : (
        <div
          className="rb-head"
          role="group"
          aria-label={`Round ${roundNum}, ${partDone} of ${total} recorded`}
        >
          {headInner}
        </div>
      )}

      <div className="round-games-row">
        {games.map((m) => (
          <div key={m.id} className="round-game-slot">
            <MatchCard
              match={m}
              playersMap={playersMap}
              matchup={matchups?.get(m.id)}
              onChange={onChange}
              roundInfo={{
                games: games
                  .filter((g) => g.id !== m.id)
                  .map((g) => ({
                    match_index: g.match_index,
                    court: g.court,
                    player_ids: g.player_ids,
                  })),
                resting: restingIds,
                round: roundNum,
              }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function ChevronIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" focusable="false">
      <path
        d="M3.5 6l4.5 4.5L12.5 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// One finished game inside a folded round: team A | score | team B.
// The score chip is positional (left number = left team) so it never has to
// be read as "winner first".
function FoldedGame({ match, playersMap, matchup }) {
  const pids = match.player_ids || match.players || [];
  const a = pids.slice(0, 2);
  const b = pids.slice(2, 4);
  const winners = Array.isArray(match.winner)
    ? match.winner
    : match.winner
      ? [match.winner]
      : [];
  const aWins = a.some((id) => winners.includes(id));
  const bWins = b.some((id) => winners.includes(id));
  const sc = parseScore(match.score_text);
  const ptsA = sc ? (aWins ? sc.w : sc.l) : null;
  const ptsB = sc ? (bWins ? sc.w : sc.l) : null;
  const nm = (id) => playersMap[id] || "";
  // Same markers as the open card: the bolt sits on the winner's side, the
  // flame on the right. Both slots are always reserved so the score chips of
  // the games in a round line up.
  const upsetA = aWins && matchup?.favourite === "B";
  const upsetB = bWins && matchup?.favourite === "A";
  const bolt = (
    <span className="upset-bolt" role="img" aria-label="Upset">
      ⚡
    </span>
  );
  const flame = (
    <span className="even-flame" role="img" aria-label="Even match">
      🔥
    </span>
  );
  return (
    <span className="rf-game">
      <span className={`rf-team${aWins ? " win" : ""}`}>
        <span>{nm(a[0])}</span>
        <span>{nm(a[1])}</span>
      </span>
      <span className="rf-mid">
        <span className="rf-slot">{upsetA && bolt}</span>
        {sc ? (
          <span className="score-chip" aria-label={`${ptsA} to ${ptsB}`}>
            <b className={aWins ? "w" : ""}>{ptsA}</b>
            <b className={bWins ? "w" : ""}>{ptsB}</b>
          </span>
        ) : (
          <span
            className="score-chip none"
            title={match.score_text || undefined}
          >
            {match.score_text || "–"}
          </span>
        )}
        <span className="rf-slot">
          {upsetB && bolt}
          {matchup?.even && flame}
        </span>
      </span>
      <span className={`rf-team right${bWins ? " win" : ""}`}>
        <span>{nm(b[0])}</span>
        <span>{nm(b[1])}</span>
      </span>
    </span>
  );
}

// ── Preview round block (read-only) ───────────────────────────────────────
function PreviewRoundBlock({ roundNum, roundMatches, playersMap }) {
  const pname = (id) => playersMap[id] || id;
  return (
    <div className="round-block" style={{ marginBottom: 8 }}>
      <div className="round-header">
        <div className="round-header-left">
          <div className="round-number-circle">{roundNum}</div>
          <span className="round-title">Round {roundNum}</span>
        </div>
        <span className="badge">preview</span>
      </div>
      <div style={{ display: "flex", gap: 8, padding: "10px 10px 10px" }}>
        {[...roundMatches]
          .sort((a, b) => a.court - b.court)
          .map((m) => (
            <div
              key={m.match_index}
              style={{
                flex: 1,
                background: "var(--surface2)",
                border: "1px solid var(--border)",
                borderRadius: 10,
                padding: "9px 10px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  marginBottom: 6,
                }}
              >
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    color: "var(--muted2)",
                  }}
                >
                  Game #{m.match_index}
                </span>
                <span className="badge yellow">Court {m.court}</span>
              </div>
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: "var(--text)",
                  marginBottom: 2,
                }}
              >
                {pname(m.players?.[0])} & {pname(m.players?.[1])}
              </div>
              <div
                style={{ fontSize: 10, color: "var(--muted)", marginBottom: 2 }}
              >
                vs
              </div>
              <div
                style={{ fontSize: 12, fontWeight: 700, color: "var(--text)" }}
              >
                {pname(m.players?.[2])} & {pname(m.players?.[3])}
              </div>
            </div>
          ))}
      </div>
    </div>
  );
}
