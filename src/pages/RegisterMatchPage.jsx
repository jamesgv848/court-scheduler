// src/pages/RegisterMatchPage.jsx
// Add a game by hand to a date. It shows up in the Schedule, where the score is
// recorded. The form keeps date and court after each add so several games can be
// added in a row; the games added in this visit are listed below the buttons.
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  fetchPlayers,
  fetchMatchesForDate,
  createManualMatch,
} from "../api/supabase-actions";
import DateField from "../components/DateField";
import PlayerPicker from "../components/PlayerPicker";
import {
  planCourts,
  gamesByPlayer,
  playersInRound,
} from "../utils/registerPlan";

const SLOTS = [
  { key: "a1", team: "A", label: "Team A, player 1" },
  { key: "a2", team: "A", label: "Team A, player 2" },
  { key: "b1", team: "B", label: "Team B, player 1" },
  { key: "b2", team: "B", label: "Team B, player 2" },
];
const EMPTY = { a1: "", a2: "", b1: "", b2: "" };
const SCHEDULE_DATE_KEY = "cs_selected_date"; // same key the Schedule page reads
const SHOW_ADDED = 5;

const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const fmtDay = (iso) =>
  new Date(iso + "T00:00:00").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });

export default function RegisterMatchPage() {
  const navigate = useNavigate();
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [court, setCourt] = useState(null);
  const [slots, setSlots] = useState(EMPTY);
  const [players, setPlayers] = useState([]);
  const [dayMatches, setDayMatches] = useState([]);
  const [dayLoading, setDayLoading] = useState(true);
  const [dayError, setDayError] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [pickSlot, setPickSlot] = useState(null);
  const [added, setAdded] = useState([]); // games added in this visit, newest first
  const seq = useRef(0);

  useEffect(() => {
    fetchPlayers().then(({ data, error }) => {
      if (error) setErr(error.message || "Failed to load players");
      else
        setPlayers(
          (data || [])
            .map((p) => ({ id: p.id, name: p.name }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
    });
  }, []);

  const loadDay = useCallback(async (d) => {
    const my = ++seq.current;
    setDayLoading(true);
    setDayError("");
    const { data, error } = await fetchMatchesForDate(d);
    if (my !== seq.current) return;
    if (error) {
      setDayError("Could not load this date's games.");
      setDayMatches([]);
    } else {
      setDayMatches(data || []);
    }
    setDayLoading(false);
  }, []);

  useEffect(() => {
    if (date) loadDay(date);
  }, [date, loadDay]);

  const pickedIds = SLOTS.map((s) => slots[s.key]).filter(Boolean);
  const pickedKey = pickedIds.join(",");
  // without picks: the round the game would join if nobody in it clashes
  const basePlan = useMemo(() => planCourts(dayMatches), [dayMatches]);
  // with the picks: a player already in that round moves the game to a new one
  const plan = useMemo(
    () => planCourts(dayMatches, pickedKey ? pickedKey.split(",") : []),
    [dayMatches, pickedKey],
  );
  const option = plan.options.find((o) => o.court === court) || plan.options[0];
  const baseOption = basePlan.options.find((o) => o.court === option?.court);
  const gamesToday = useMemo(() => gamesByPlayer(dayMatches), [dayMatches]);
  const inRound = useMemo(
    () =>
      baseOption ? playersInRound(dayMatches, baseOption.round) : new Set(),
    [dayMatches, baseOption],
  );

  const nameOf = (id) => players.find((p) => p.id === id)?.name || "?";
  const chosen = SLOTS.filter((s) => slots[s.key]);
  const missing = 4 - chosen.length;
  const canAdd = missing === 0 && !!option && !busy && !dayLoading && !dayError;

  // ── Picker ────────────────────────────────────────────────────────────────
  const gamesTag = (id) => `${plural(gamesToday[id] || 0, "game")} today`;
  const pickerGroups = (() => {
    if (!pickSlot) return [];
    const cur = slots[pickSlot];
    const elsewhere = SLOTS.filter((s) => s.key !== pickSlot && slots[s.key]);
    const used = new Set(elsewhere.map((s) => slots[s.key]));
    const toRow = (p) => {
      const isCur = p.id === cur;
      const playing = inRound.has(p.id);
      return {
        id: p.id,
        name: p.name,
        current: isCur,
        tag: isCur
          ? "Selected"
          : playing
            ? `In round ${baseOption.round} · ${gamesTag(p.id)}`
            : gamesTag(p.id),
        tone: isCur ? "cur" : playing ? "play" : "in",
      };
    };
    const free = players.filter((p) => !used.has(p.id));
    // On a game day extra games are mostly for people already there: those with
    // games first (fewest first), players with none yet below, A-Z.
    const played = free
      .filter((p) => (gamesToday[p.id] || 0) > 0)
      .sort(
        (a, b) =>
          gamesToday[a.id] - gamesToday[b.id] || a.name.localeCompare(b.name),
      )
      .map(toRow);
    const none = free
      .filter((p) => !(gamesToday[p.id] || 0))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(toRow);
    const groups = [];
    if (played.length > 0)
      groups.push({ title: "Fewest games today first", rows: played });
    groups.push({
      title: played.length > 0 ? "No games today yet" : "Players",
      rows: none,
    });
    groups.push({
      title: "Already chosen for this game",
      rows: elsewhere.map((s) => ({
        id: slots[s.key],
        name: nameOf(slots[s.key]),
        tag: s.label,
        tone: "in",
      })),
    });
    return groups;
  })();

  function onPick(id) {
    setSlots((prev) => {
      const next = { ...prev };
      const from = SLOTS.find((s) => s.key !== pickSlot && prev[s.key] === id);
      if (from) next[from.key] = prev[pickSlot]; // swap with the other slot
      next[pickSlot] = id;
      return next;
    });
    setPickSlot(null);
  }

  // ── Actions ───────────────────────────────────────────────────────────────
  async function addGame() {
    if (!canAdd) return;
    setErr("");
    setBusy(true);
    const ids = [slots.a1, slots.a2, slots.b1, slots.b2];
    const entry = {
      key: `${Date.now()}`,
      date,
      round: option.round,
      court: option.court,
      a: `${nameOf(slots.a1)} & ${nameOf(slots.a2)}`,
      b: `${nameOf(slots.b1)} & ${nameOf(slots.b2)}`,
    };
    try {
      const { error } = await createManualMatch({
        matchDate: date,
        court: option.court,
        playerIds: ids,
      });
      if (error) throw error;
      setAdded((a) => [entry, ...a]);
      setSlots(EMPTY); // date and court stay for the next game
      window.dispatchEvent(new Event("matches-changed"));
      window.dispatchEvent(new Event("scores-changed"));
      await loadDay(date);
    } catch (e) {
      setErr("Failed: " + (e.message || JSON.stringify(e)));
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setSlots(EMPTY);
    setErr("");
  }

  function openSchedule() {
    try {
      window.localStorage.setItem(SCHEDULE_DATE_KEY, date);
    } catch {
      /* private mode: the Schedule just opens on its own date */
    }
    navigate("/");
  }

  const ctx = dayLoading
    ? "Loading this date…"
    : dayError
      ? dayError
      : dayMatches.length === 0
        ? "No games on this date yet."
        : `${plural(dayMatches.length, "game")} · ${plural(plan.used.length, "court")} · ${plural(plan.rounds, "round")}`;

  return (
    <div className="container" style={{ paddingTop: 12 }}>
      <div className="card">
        <div className="card-header">
          <span className="card-title">➕ Register Game</span>
        </div>
        <div className="card-body ss-body">
          <div>
            <DateField value={date} onChange={setDate} showScheduled />
            <div className={dayError ? "ss-err" : "ss-mut"}>{ctx}</div>
          </div>

          <div>
            <div className="form-label">Court</div>
            <div className="ss-chips" style={{ marginTop: 6 }}>
              {plan.options.map((o) => (
                <button
                  key={o.court}
                  type="button"
                  className={`ss-chip${option?.court === o.court ? " on" : ""}`}
                  aria-pressed={option?.court === o.court}
                  disabled={dayLoading}
                  onClick={() => setCourt(o.court)}
                >
                  {o.isNew ? `+ Court ${o.court}` : `Court ${o.court}`}
                </button>
              ))}
            </div>
            <div className="ss-mut">
              {option
                ? `Goes into round ${option.round}${
                    plan.rounds && option.round > plan.rounds
                      ? " (a new round)"
                      : ""
                  }.`
                : dayLoading
                  ? ""
                  : "No free court to add to."}
            </div>
          </div>

          <div className="rg-teams">
            {["A", "B"].map((team) => (
              <div key={team} className={`rg-team ${team === "A" ? "a" : "b"}`}>
                <div className="rg-team-h">TEAM {team}</div>
                <div className="rg-team-b">
                  {SLOTS.filter((s) => s.team === team).map((s) => {
                    const id = slots[s.key];
                    return (
                      <button
                        key={s.key}
                        type="button"
                        className={`rg-slot${id ? " filled" : ""}`}
                        onClick={() => setPickSlot(s.key)}
                        aria-label={`${s.label}: ${id ? nameOf(id) : "choose"}`}
                      >
                        {id ? (
                          <span>
                            <b>{nameOf(id)}</b>
                            <small>{gamesTag(id)}</small>
                          </span>
                        ) : (
                          <span className="rg-empty">Choose player</span>
                        )}
                        <span aria-hidden="true">▾</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {err && <div className="ss-err">{err}</div>}

          <div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn generate"
                onClick={addGame}
                disabled={!canAdd}
              >
                {busy ? "Adding…" : "🏸 Add game"}
              </button>
              <button
                type="button"
                className="btn"
                onClick={reset}
                disabled={busy}
              >
                Reset
              </button>
              <button type="button" className="btn" onClick={openSchedule}>
                Open Schedule
              </button>
            </div>
            {missing > 0 && (
              <div className="ss-mut">
                Choose {missing} more {missing === 1 ? "player" : "players"} to
                add the game.
              </div>
            )}
          </div>

          {added.length > 0 && (
            <div className="rg-added">
              <div className="rg-added-h">
                <span>ADDED NOW ({added.length})</span>
                <span>ROUND · COURT</span>
              </div>
              {added.slice(0, SHOW_ADDED).map((g) => (
                <div key={g.key} className="rg-added-r">
                  <span>
                    {g.a} vs {g.b}
                  </span>
                  <span className="rg-added-c">
                    {g.date !== date ? `${fmtDay(g.date)} · ` : ""}R{g.round} ·
                    C{g.court}
                  </span>
                </div>
              ))}
              {added.length > SHOW_ADDED && (
                <div className="rg-added-more">
                  +{added.length - SHOW_ADDED} earlier
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <PlayerPicker
        open={!!pickSlot}
        title={SLOTS.find((s) => s.key === pickSlot)?.label || ""}
        groups={pickerGroups}
        onPick={onPick}
        onClose={() => setPickSlot(null)}
      />
      <div style={{ height: 16 }} />
    </div>
  );
}
