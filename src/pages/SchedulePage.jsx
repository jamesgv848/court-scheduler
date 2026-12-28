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
import {
  fetchPlayers,
  fetchPairingHistoryMap,
  fetchOpponentHistoryMap,
  fetchPlayerTotalsOverall,
  saveScheduleToDb,
  fetchMatchesForDate,
  fetchLatestScheduleDate,
  deleteScheduleForDate,
} from "../api/supabase-actions";
import { SkipEndIcon, SpinnerIcon } from "../components/ButtonIcons";
import MatchCard from "../components/MatchCard";
import DateField from "../components/DateField";
import { parseScore } from "../utils/pairGames";
import ConfirmModal from "../components/ConfirmModal";
import useNotice from "../hooks/useNotice";

const STORAGE_KEY = "cs_selected_date";

// Groups matches by their native `round` field.
// Falls back to deriving round from match_index if field absent.
function groupByRounds(matches, numCourts = 2) {
  const sorted = [...matches].sort((a, b) => a.match_index - b.match_index);
  const rounds = {};
  sorted.forEach((m) => {
    const r = m.round ?? Math.ceil(m.match_index / numCourts);
    if (!rounds[r]) rounds[r] = [];
    rounds[r].push(m);
  });
  return rounds;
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
      const rawSchedule = generateSchedule({
        players: available,
        courts,
        matchesPerCourt,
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
      setAvailable([]);
      await loadHistory();
      notify("success", "Schedule saved", `The schedule for ${date} is saved.`);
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
  const numCourts = useMemo(() => {
    const courts = new Set(savedMatches.map((m) => m.court));
    return courts.size || 1;
  }, [savedMatches]);
  const sortedMatches = useMemo(
    () => [...savedMatches].sort((a, b) => a.match_index - b.match_index),
    [savedMatches],
  );
  const roundMap = useMemo(
    () => groupByRounds(sortedMatches, numCourts),
    [sortedMatches, numCourts],
  );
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
      setCourtsInput(String(numCourts));
      setMatchesPerCourtInput(String(totalRounds));
    } else {
      setCourtsInput("1");
      setMatchesPerCourtInput("5");
    }
  }, [
    syncTick,
    savedMatches,
    savedDate,
    date,
    loadingMatches,
    numCourts,
    totalRounds,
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
            <div>
              <label className="form-label schedule-count-label">Courts</label>
              <input
                className="number-input schedule-count-input"
                type="text"
                inputMode="numeric"
                value={courtsInput}
                onChange={(e) => setCourtsInput(e.target.value)}
              />
            </div>
            <div>
              <label className="form-label schedule-count-label">Rounds</label>
              <input
                className="number-input schedule-count-input"
                type="text"
                inputMode="numeric"
                value={matchesPerCourtInput}
                onChange={(e) => setMatchesPerCourtInput(e.target.value)}
              />
            </div>
          </div>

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
              👥 Players
              {available.length > 0 ? ` · ${available.length}` : ""} · Generate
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
          const previewRounds = groupByRounds(preview, numCourts);
          const previewEntries = Object.entries(previewRounds).sort(
            (a, b) => Number(a[0]) - Number(b[0]),
          );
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
              </div>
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
              ? "Save schedule?"
              : modalState.type === "generate"
                ? "Generate schedule?"
                : "Confirm"
        }
        message={
          modalState.type === "clear"
            ? `Remove all matches and scores for ${date}. Cannot be undone.`
            : modalState.type === "save"
              ? `Save the generated schedule for ${date}?`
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
              ? "Save"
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
            <FoldedGame key={m.id} match={m} playersMap={playersMap} />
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
function FoldedGame({ match, playersMap }) {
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
  return (
    <span className="rf-game">
      <span className={`rf-team${aWins ? " win" : ""}`}>
        <span>{nm(a[0])}</span>
        <span>{nm(a[1])}</span>
      </span>
      {sc ? (
        <span className="score-chip" aria-label={`${ptsA} to ${ptsB}`}>
          <b className={aWins ? "w" : ""}>{ptsA}</b>
          <b className={bWins ? "w" : ""}>{ptsB}</b>
        </span>
      ) : (
        <span className="score-chip none" title={match.score_text || undefined}>
          {match.score_text || "–"}
        </span>
      )}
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
