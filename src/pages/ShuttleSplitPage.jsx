// src/pages/ShuttleSplitPage.jsx
// Split the cost of a shuttle purchase between players, by games in a period.
// Nothing is stored: amount, payer and period live only in this screen.
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  fetchPlayers,
  fetchPlayerTotalsForRange,
  fetchPlayerSessionCounts,
  fetchSessionDates,
} from "../api/supabase-actions";
import DateField from "../components/DateField";
import PlayerPicker from "../components/PlayerPicker";
import { CopyIcon, CheckIcon } from "../components/ButtonIcons";
import { rollingMonthsRange } from "../utils/dateRanges";
import {
  settle,
  fmtKr,
  summaryText,
  parseSwish,
  limitSwishInput,
} from "../utils/shuttleSplit";

const OTHER = "__other__";

const fmtShort = (d) =>
  d
    ? new Date(d + "T00:00:00").toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";

export default function ShuttleSplitPage() {
  const [amountStr, setAmountStr] = useState("");
  const [mode, setMode] = useState("dates"); // "dates" | "sessions"
  const [preset, setPreset] = useState("3"); // "1" | "3" | "6" | "custom"
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [lastN, setLastN] = useState("10");
  const [basis, setBasis] = useState("equal"); // "equal" | "games"
  const [payer, setPayer] = useState(null); // {type:"player",id} | {type:"other",name}
  const [swishStr, setSwishStr] = useState(""); // optional "pay to" Swish number
  const [swishTouched, setSwishTouched] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [manual, setManual] = useState({}); // id -> true/false (overrides default)
  const [showAll, setShowAll] = useState(false);

  const [players, setPlayers] = useState([]); // [{id, name}]
  const [games, setGames] = useState({}); // id -> games played in period
  const [sessions, setSessions] = useState({}); // id -> sessions attended
  const [range, setRange] = useState(null); // {start, end}
  const [totalSessions, setTotalSessions] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    fetchPlayers().then(({ data }) =>
      setPlayers(
        (data || [])
          .map((p) => ({ id: p.id, name: p.name }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      ),
    );
  }, []);

  // Resolve the chosen period to a start/end date pair, or null if incomplete.
  const resolveRange = useCallback(async () => {
    if (mode === "sessions") {
      const n = Math.max(1, parseInt(lastN, 10) || 0);
      if (!n) return null;
      const { data, error: e } = await fetchSessionDates(n);
      if (e) throw e;
      const dates = (data || []).map((r) => r.match_date).sort();
      return dates.length
        ? { start: dates[0], end: dates[dates.length - 1] }
        : null;
    }
    if (preset === "custom") {
      return from && to && from <= to ? { start: from, end: to } : null;
    }
    return rollingMonthsRange(parseInt(preset, 10));
  }, [mode, preset, from, to, lastN]);

  useEffect(() => {
    const my = ++seq.current;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const r = await resolveRange();
        if (my !== seq.current) return;
        if (!r) {
          setRange(null);
          setGames({});
          setSessions({});
          setTotalSessions(0);
          return;
        }
        const [{ data: totals, error: e1 }, { data: sc, error: e2 }] =
          await Promise.all([
            fetchPlayerTotalsForRange(r.start, r.end),
            fetchPlayerSessionCounts(r.start, r.end),
          ]);
        if (my !== seq.current) return;
        if (e1) throw e1;
        if (e2) throw e2;
        const g = {};
        (totals || []).forEach((row) => {
          g[row.id ?? row.player_id] = Number(
            row.matches ?? row.total_matches ?? 0,
          );
        });
        const s = {};
        let max = 0;
        (sc || []).forEach((row) => {
          s[row.player_id] = Number(row.session_count);
          max = Math.max(max, Number(row.session_count));
        });
        setRange(r);
        setGames(g);
        setSessions(s);
        setTotalSessions(max);
      } catch (e) {
        if (my === seq.current) setError(e.message || "Could not load games");
      } finally {
        if (my === seq.current) setLoading(false);
      }
    })();
  }, [resolveRange]);

  const isSelected = (id) => manual[id] ?? (games[id] || 0) > 0;
  const toggle = (id) => setManual((m) => ({ ...m, [id]: !isSelected(id) }));

  const withGames = players.filter((p) => (games[p.id] || 0) > 0);
  // Most games first (then by name), for the chips and the result list
  const ranked = [...players].sort(
    (a, b) =>
      (games[b.id] || 0) - (games[a.id] || 0) || a.name.localeCompare(b.name),
  );
  const shown = showAll
    ? ranked
    : ranked.filter((p) => (games[p.id] || 0) > 0 || manual[p.id]);
  const hiddenCount = players.length - shown.length;
  const picked = ranked
    .filter((p) => isSelected(p.id))
    .map((p) => ({
      ...p,
      games: games[p.id] || 0,
      sessions: sessions[p.id] || 0,
    }));
  const totalGames = Math.round(
    Object.values(games).reduce((a, b) => a + b, 0) / 4,
  );

  const total = Math.max(
    0,
    Math.round(Number(amountStr.replace(",", ".")) || 0),
  );
  const payerPlayer =
    payer?.type === "player" ? players.find((p) => p.id === payer.id) : null;
  const payerName = payerPlayer
    ? payerPlayer.name
    : payer?.type === "other"
      ? payer.name.trim() || "someone else"
      : "";

  const result = useMemo(
    () =>
      payer && total > 0 && picked.length > 0
        ? settle({ total, players: picked, basis, payer })
        : null,
    // picked is rebuilt each render; key it by its content instead
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [payer, total, basis, picked.map((p) => `${p.id}:${p.games}`).join(",")],
  );

  const swishParsed = parseSwish(swishStr);
  const swish = swishParsed.ok ? swishParsed.display : "";

  const periodLabel = range
    ? `${fmtShort(range.start)} to ${fmtShort(range.end)}`
    : "";

  async function copySummary() {
    if (!result) return;
    const text = summaryText({
      total,
      payerName,
      rows: result.rows,
      basis,
      periodLabel,
      games: totalGames,
      swish,
    });
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  // ── Paid-by picker ─────────────────────────────────────────────────────────
  const inSplit = new Set(picked.map((p) => p.id));
  const pickerGroups = [
    {
      title: "Someone outside the split",
      rows: [
        {
          id: OTHER,
          name: "Someone else",
          current: payer?.type === "other",
          tag: payer?.type === "other" ? "Selected" : undefined,
          tone: "cur",
          extra:
            payer?.type === "other" ? (
              <div className="ss-other">
                <input
                  type="text"
                  autoFocus
                  placeholder="Name, e.g. the seller"
                  value={payer.name}
                  maxLength={40}
                  onChange={(e) =>
                    setPayer({ type: "other", name: e.target.value })
                  }
                  onKeyDown={(e) => e.key === "Enter" && setPickerOpen(false)}
                />
                <button
                  type="button"
                  className="btn primary small"
                  onClick={() => setPickerOpen(false)}
                >
                  Done
                </button>
              </div>
            ) : undefined,
        },
      ],
    },
    {
      title: "Players",
      rows: players.map((p) => {
        const cur = payer?.type === "player" && payer.id === p.id;
        return {
          id: p.id,
          name: p.name,
          current: cur,
          tag: cur
            ? "Selected"
            : inSplit.has(p.id)
              ? "In the split"
              : undefined,
          tone: cur ? "cur" : "in",
        };
      }),
    },
  ];

  function onPickPayer(id) {
    if (id === OTHER) {
      setPayer((cur) =>
        cur?.type === "other" ? cur : { type: "other", name: "" },
      );
      return; // keep the sheet open so a name can be typed
    }
    setPayer({ type: "player", id });
    setPickerOpen(false);
  }

  const periodNote =
    mode === "sessions"
      ? range
        ? `Last ${lastN} sessions: ${fmtShort(range.start)} to ${fmtShort(range.end)}`
        : "Enter how many sessions"
      : preset === "custom" && !range
        ? "Pick a From and To date"
        : range
          ? `${fmtShort(range.start)} to ${fmtShort(range.end)}`
          : "";

  return (
    <div className="container">
      <div className="card">
        <div className="card-header">
          <span className="card-title">🏸 Shuttle split</span>
        </div>
        <div className="card-body ss-body">
          {/* Amount */}
          <div>
            <label className="form-label" htmlFor="ss-amount">
              Total paid
            </label>
            <div className="ss-amount">
              <input
                id="ss-amount"
                inputMode="numeric"
                placeholder="0"
                value={amountStr}
                onChange={(e) =>
                  setAmountStr(e.target.value.replace(/[^\d.,]/g, ""))
                }
              />
              <span>kr</span>
            </div>
          </div>

          {/* Period */}
          <div>
            <div className="form-label">Period</div>
            <div className="ss-seg" role="group" aria-label="Period type">
              {[
                ["dates", "Dates"],
                ["sessions", "Last sessions"],
              ].map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  className={mode === k ? "on" : ""}
                  aria-pressed={mode === k}
                  onClick={() => setMode(k)}
                >
                  {l}
                </button>
              ))}
            </div>
            {mode === "dates" ? (
              <>
                <div className="ss-chips" style={{ marginTop: 8 }}>
                  {[
                    ["1", "1 month"],
                    ["3", "3 months"],
                    ["6", "6 months"],
                    ["custom", "Custom"],
                  ].map(([k, l]) => (
                    <button
                      key={k}
                      type="button"
                      className={`ss-chip${preset === k ? " on" : ""}`}
                      aria-pressed={preset === k}
                      onClick={() => setPreset(k)}
                    >
                      {l}
                    </button>
                  ))}
                </div>
                {preset === "custom" && (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 8,
                      marginTop: 8,
                    }}
                  >
                    <DateField label="From" value={from} onChange={setFrom} />
                    <DateField label="To" value={to} onChange={setTo} />
                  </div>
                )}
              </>
            ) : (
              <div className="ss-n">
                <span>Last</span>
                <input
                  inputMode="numeric"
                  value={lastN}
                  aria-label="Number of sessions"
                  onChange={(e) =>
                    setLastN(e.target.value.replace(/\D/g, "").slice(0, 3))
                  }
                />
                <span>sessions</span>
              </div>
            )}
            <div className="ss-mut">
              {periodNote}
              {range && !loading && (
                <>
                  {" "}
                  · {totalSessions} sessions · {totalGames} games
                </>
              )}
              {loading && " · loading…"}
            </div>
            {error && <div className="ss-err">{error}</div>}
          </div>

          {/* Players */}
          <div>
            <div className="ss-row">
              <div className="form-label" style={{ margin: 0 }}>
                Split between ({picked.length} of {withGames.length || 0})
              </div>
              <span style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setManual({})}
                >
                  All
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() =>
                    setManual(
                      Object.fromEntries(players.map((p) => [p.id, false])),
                    )
                  }
                >
                  None
                </button>
              </span>
            </div>
            <div className="ss-chips" style={{ marginTop: 8 }}>
              {shown.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`ss-chip${isSelected(p.id) ? " on" : ""}`}
                  aria-pressed={isSelected(p.id)}
                  onClick={() => toggle(p.id)}
                >
                  {p.name}
                  <small>{games[p.id] || 0}</small>
                </button>
              ))}
            </div>
            <div className="ss-mut">
              Numbers are games played in the period.
              {hiddenCount > 0 && !showAll && (
                <>
                  {" "}
                  <button
                    type="button"
                    className="ss-link"
                    onClick={() => setShowAll(true)}
                  >
                    Show {hiddenCount} with no games
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Paid by + basis */}
          <div>
            <div className="form-label">Paid by</div>
            <button
              type="button"
              className="ss-field"
              onClick={() => setPickerOpen(true)}
            >
              <span style={{ color: payer ? "var(--text)" : "var(--muted2)" }}>
                {payer ? payerName : "Choose who paid"}
              </span>
              <span aria-hidden="true">▾</span>
            </button>
          </div>
          <div>
            <label className="form-label" htmlFor="ss-swish">
              Swish number to pay <span className="ss-opt">(optional)</span>
            </label>
            <input
              id="ss-swish"
              className="ss-swish"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              placeholder="07X XXX XX XX"
              maxLength={20}
              value={swishStr}
              onChange={(e) => setSwishStr(limitSwishInput(e.target.value))}
              onBlur={() => {
                setSwishTouched(true);
                if (swishParsed.ok) setSwishStr(swishParsed.display);
              }}
              aria-invalid={
                swishTouched && !swishParsed.empty && !swishParsed.ok
              }
            />
            {swishTouched && !swishParsed.empty && !swishParsed.ok ? (
              <div className="ss-err">
                Enter a Swedish mobile number, like 076 153 12 34 or +46 76 153
                12 34. It is left out of the summary until it is valid.
              </div>
            ) : (
              <div className="ss-mut">
                Any number, not tied to the person who paid. Shown in the
                summary as "pay to Swish".
              </div>
            )}
          </div>
          <div>
            <div className="form-label">Split</div>
            <div className="ss-seg" role="group" aria-label="Split basis">
              {[
                ["equal", "Equally"],
                ["games", "By games played"],
              ].map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  className={basis === k ? "on" : ""}
                  aria-pressed={basis === k}
                  onClick={() => setBasis(k)}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Result */}
      <div className="card">
        <div className="card-header">
          <span className="card-title">Split summary</span>
        </div>
        <div className="card-body">
          {!result ? (
            <div className="ss-mut" style={{ marginTop: 0 }}>
              {total <= 0
                ? "Enter the amount paid."
                : !payer
                  ? "Choose who paid."
                  : "Select at least one player."}
            </div>
          ) : (
            <>
              <div className="ss-sum">
                <div>
                  <span>Total</span>
                  <b>{fmtKr(total)}</b>
                </div>
                <div>
                  <span>
                    {basis === "games"
                      ? "Split by games between"
                      : "Split equally between"}
                  </span>
                  <b>{picked.length} players</b>
                </div>
                {!result.payerInSplit && (
                  <div>
                    <span>Paid by</span>
                    <b>{payerName} (not in the split)</b>
                  </div>
                )}
                {swish && (
                  <div>
                    <span>Pay to Swish</span>
                    <b>{swish}</b>
                  </div>
                )}
              </div>
              <div className="ss-rows">
                {/* payer (gets back) first, then the others in games order */}
                {[...result.rows]
                  .sort((a, b) => Number(b.isPayer) - Number(a.isPayer))
                  .map((r) => (
                    <div
                      key={r.id}
                      className={`ss-r${r.isPayer ? " pay" : ""}`}
                    >
                      <div>
                        {r.name}
                        <div className="ss-sub">
                          {r.isPayer
                            ? `Paid ${fmtKr(total)} · own share ${fmtKr(r.share)}`
                            : `${r.games} games · ${r.sessions} sessions`}
                        </div>
                      </div>
                      <div className={`ss-amt${r.isPayer ? " back" : ""}`}>
                        {r.isPayer
                          ? `gets back ${fmtKr(r.net)}`
                          : `pays ${fmtKr(r.share)}`}
                      </div>
                    </div>
                  ))}
              </div>
              <div className="ss-mut">
                Whole kronor, rounded so the shares add up to exactly{" "}
                {fmtKr(total)}.
              </div>
              <button
                type="button"
                className="btn primary"
                style={{ width: "100%", marginTop: 10, minHeight: 46 }}
                onClick={copySummary}
              >
                {copied ? <CheckIcon /> : <CopyIcon />}{" "}
                {copied ? "Copied" : "Copy summary for the group chat"}
              </button>
            </>
          )}
        </div>
      </div>

      <PlayerPicker
        open={pickerOpen}
        title="Who paid?"
        groups={pickerGroups}
        onPick={onPickPayer}
        onClose={() => setPickerOpen(false)}
      />
    </div>
  );
}
