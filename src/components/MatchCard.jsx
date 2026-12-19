// src/components/MatchCard.jsx
import React, { useEffect, useState } from "react";
import {
  recordTeamWinner,
  undoWinner,
  updateMatchPlayers,
  updateMatchRating,
  deleteMatchById,
} from "../api/supabase-actions";

// ── StarRating component ──────────────────────────────────────────────────────
// Used in both the winner dialog (during recording) and inline on the card footer
// (for editing completed matches).
//
// Props:
//   value      — current rating 1-5 or null
//   onChange   — called with new rating (1-5) or null (clear)
//   size       — "sm" (footer) | "md" | "lg" (score sheet, 44px tap targets)
//   disabled   — greys out, no interaction
function StarRating({ value, onChange, size = "md", disabled = false }) {
  const [hovered, setHovered] = useState(null);

  const isLg = size === "lg";
  const starSize = size === "sm" ? 16 : isLg ? 26 : 22;
  const gap = size === "sm" ? 3 : isLg ? 0 : 6;
  const activeCol = "var(--star)"; // warm amber
  const emptyCol = "var(--border)";

  return (
    <div
      style={{
        display: "inline-flex",
        gap,
        alignItems: "center",
        opacity: disabled ? 0.4 : 1,
        pointerEvents: disabled ? "none" : "auto",
      }}
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const filled = (hovered ?? value ?? 0) >= n;
        return (
          <button
            key={n}
            type="button"
            onMouseEnter={() => !disabled && setHovered(n)}
            onMouseLeave={() => !disabled && setHovered(null)}
            onClick={() => {
              if (disabled) return;
              // Touch devices keep :hover after a tap, which would hide a clear
              setHovered(null);
              // Tapping the current exact value clears it
              onChange(value === n ? null : n);
            }}
            style={{
              background: "none",
              border: "none",
              padding: 0,
              ...(isLg && { minWidth: 44, minHeight: 44 }),
              cursor: disabled ? "default" : "pointer",
              fontSize: starSize,
              lineHeight: 1,
              color: filled ? activeCol : emptyCol,
              transition: "color .1s",
            }}
            title={`${n} star${n > 1 ? "s" : ""}`}
          >
            ★
          </button>
        );
      })}
    </div>
  );
}

// ── Score formats & validation ────────────────────────────────────────────────
// "21" — classic: first to 21, win by 2, hard cap at 30 (30-29).
// "15" — new:     first to 15, deuce at 14-14 (win by 2),
//                 sudden death at 20-20 → first to 21 wins (21-20).
//
// Valid finished games in the 15-point format (winner-loser):
//   15-0 … 15-13
//   16-14, 17-15, 18-16, 19-17, 20-18   (2-point lead after deuce)
//   21-19, 21-20                        (cap: 20-19 → 21-19, 20-20 → 21-20)
const SCORE_FORMATS = {
  15: { label: "15-point", target: 15 },
  21: { label: "21-point", target: 21 },
};

// Formats offered in the score sheet. Add "21" to bring the 21-point option back.
const ENABLED_FORMATS = ["15"];

// Chips shown in the score sheet — exactly the scores validateMatchScore accepts.
//   opp   — opponent's score when the winner finishes on the target (15 / 21)
//   close — [winner, loser] pairs reached through deuce / sudden death
const range = (from, to) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

const SCORE_CHIPS = {
  15: {
    opp: range(0, 13),
    close: [...range(16, 20).map((w) => [w, w - 2]), [21, 19], [21, 20]],
  },
  21: {
    opp: range(0, 19),
    close: [...range(22, 29).map((w) => [w, w - 2]), [30, 29]],
  },
};

const FORMAT_STORAGE_KEY = "ib-score-format";

// A saved choice wins only if that format is currently enabled; otherwise the
// first enabled format is used (e.g. a phone with "21" saved lands on 15-point).
function loadSavedFormat() {
  try {
    const v = window.localStorage.getItem(FORMAT_STORAGE_KEY);
    return ENABLED_FORMATS.includes(v) ? v : ENABLED_FORMATS[0];
  } catch {
    return ENABLED_FORMATS[0];
  }
}

function saveFormat(fmt) {
  try {
    window.localStorage.setItem(FORMAT_STORAGE_KEY, fmt);
  } catch {
    /* ignore */
  }
}

// Returns an error string, or null when valid. Empty score is valid (optional).
function validateSet21(winner, loser) {
  if (winner < 21) return "Winning score must be at least 21";
  if (winner > 30) return "Maximum score allowed is 30";
  if (winner < 30 && winner - loser < 2)
    return "Set must be won by at least 2 points";
  if (winner === 30 && loser !== 29) return "At 29-29, next point wins (30-29)";
  return null;
}

function validateSet15(winner, loser) {
  if (winner < 15) return "Winning score must be at least 15";
  if (winner > 21) return "Maximum score allowed is 21";

  // Straight win to 15 — opponent must be on 13 or fewer
  if (winner === 15) {
    if (loser <= 13) return null;
    return "From 14-14 you need a 2-point lead (e.g. 16-14)";
  }

  // 16–20: only reachable from deuce, so the lead is exactly 2
  if (winner <= 20) {
    if (loser === winner - 2) return null;
    if (loser === winner - 1) return "Set must be won by at least 2 points";
    return `Not a valid score — game ends at 15, or by 2 points after 14-14 (e.g. ${winner}-${winner - 2})`;
  }

  // 21: cap — 21-19 (from 20-19) or 21-20 (sudden death at 20-20)
  if (loser === 19 || loser === 20) return null;
  return "21 is only reached as 21-19 or 21-20 (sudden death at 20-20)";
}

function validateMatchScore(scoreText, format = "21") {
  if (!scoreText) return null;
  const sets = scoreText
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (sets.length === 0) return "Invalid score format";
  const example = format === "15" ? "15-9" : "21-18";
  for (const set of sets) {
    if (!/^\d{1,2}-\d{1,2}$/.test(set))
      return `Each set must look like ${example}`;
    const [winner, loser] = set.split("-").map(Number);
    if (winner <= loser) return "Score must be written as winner-loser";
    const err =
      format === "15"
        ? validateSet15(winner, loser)
        : validateSet21(winner, loser);
    if (err) return err;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────

export default function MatchCard({ match, playersMap, onChange }) {
  const [busy, setBusy] = useState(false);

  const [scoreFormat, setScoreFormat] = useState(loadSavedFormat); // "15" | "21"
  const [pick, setPick] = useState(null); // { w, l } chosen in the sheet
  const [ratingInput, setRatingInput] = useState(null); // rating in winner sheet

  const [editOpen, setEditOpen] = useState(false);
  const [editPlayers, setEditPlayers] = useState([]);

  const [winnerOpen, setWinnerOpen] = useState(false);
  const [pendingTeam, setPendingTeam] = useState(null);

  const [undoOpen, setUndoOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const pids = match.player_ids || match.players || [];
  const teamA = pids.slice(0, 2);
  const teamB = pids.slice(2, 4);

  const winnerIds = Array.isArray(match.winner)
    ? match.winner
    : match.winner
      ? [match.winner]
      : [];

  const hasWinner = winnerIds.length > 0;
  const teamAWins = hasWinner && teamA.some((id) => winnerIds.includes(id));
  const teamBWins = hasWinner && teamB.some((id) => winnerIds.includes(id));

  // Current rating from match data (may be null)
  const currentRating = match.match_rating ?? null;

  const nameOf = (id) => playersMap?.[id] || id;

  // ── Record winner ─────────────────────────────────────────────────────────
  // Score sheet state, derived from the chosen chip (winner first, e.g. "15-11")
  const scoreText = pick ? `${pick.w}-${pick.l}` : "";
  const canRecord =
    !!pick && !busy && validateMatchScore(scoreText, scoreFormat) === null;

  // Escape closes the sheet; the page behind it must not scroll meanwhile
  useEffect(() => {
    if (!winnerOpen) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape" && !busy) setWinnerOpen(false);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [winnerOpen, busy]);

  function openWinnerConfirm(team) {
    if (hasWinner || busy) return;
    setPendingTeam(team);
    setPick(null); // a score must be chosen every time
    setRatingInput(null); // start with no rating
    setWinnerOpen(true);
  }

  // Switch between 15 / 21-point. The chips differ per format, so the pick resets.
  function switchFormat(fmt) {
    if (fmt === scoreFormat || !ENABLED_FORMATS.includes(fmt)) return;
    setScoreFormat(fmt);
    saveFormat(fmt);
    setPick(null);
  }

  async function doRecordWinner() {
    if (!pendingTeam || !pick) return;
    const err = validateMatchScore(scoreText, scoreFormat);
    if (err) {
      alert(err);
      return;
    }
    setBusy(true);
    try {
      // recordTeamWinner uses an RPC — does not support rating param
      const { error } = await recordTeamWinner(
        match.id,
        pendingTeam,
        scoreText,
      );
      if (error) throw error;

      // Save rating separately if user tapped stars
      if (ratingInput) {
        await updateMatchRating(match.id, ratingInput);
      }

      setWinnerOpen(false);
      setPick(null);
      setRatingInput(null);
      onChange?.();
      window.dispatchEvent(new Event("scores-changed"));
    } catch {
      alert("Failed to record winner");
    } finally {
      setBusy(false);
    }
  }

  // ── Inline rating update (Option B — on completed card) ───────────────────
  async function handleInlineRating(newRating) {
    if (busy) return;
    setBusy(true);
    try {
      const { error } = await updateMatchRating(match.id, newRating);
      if (error) throw error;
      onChange?.();
    } catch {
      alert("Failed to update rating");
    } finally {
      setBusy(false);
    }
  }

  // ── Undo ──────────────────────────────────────────────────────────────────
  async function doUndo() {
    setBusy(true);
    try {
      const { error } = await undoWinner(match.id);
      if (error) throw error;

      // Clear rating separately — undoWinner RPC may not touch match_rating
      await updateMatchRating(match.id, null);

      setUndoOpen(false);
      onChange?.();
      window.dispatchEvent(new Event("scores-changed"));
    } catch {
      alert("Failed to undo");
    } finally {
      setBusy(false);
    }
  }

  // ── Delete ────────────────────────────────────────────────────────────────
  async function doDeleteMatch() {
    setBusy(true);
    try {
      const { error } = await deleteMatchById(match.id);
      if (error) throw error;
      setDeleteOpen(false);
      onChange?.();
      window.dispatchEvent(new Event("scores-changed"));
    } catch {
      alert("Failed to delete match");
    } finally {
      setBusy(false);
    }
  }

  // ── Edit players ──────────────────────────────────────────────────────────
  function openEdit() {
    setEditPlayers([...pids]);
    setEditOpen(true);
  }

  async function doSaveEditedPlayers() {
    const unique = new Set(editPlayers.filter(Boolean));
    if (unique.size !== 4) {
      alert("Each player must be unique.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await updateMatchPlayers(match.id, editPlayers);
      if (error) throw error;
      setEditOpen(false);
      onChange?.();
      window.dispatchEvent(new Event("scores-changed"));
    } catch {
      alert("Failed to update players");
    } finally {
      setBusy(false);
    }
  }

  // ── Dialog wrapper ────────────────────────────────────────────────────────
  function Dialog({ onClose, children }) {
    return (
      <div
        onClick={onClose}
        style={{
          position: "fixed",
          inset: 0,
          background: "rgba(0,0,0,.5)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 2000,
          padding: 20,
        }}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            background: "#fff",
            borderRadius: 16,
            padding: 22,
            width: "100%",
            maxWidth: 340,
            boxShadow: "0 20px 60px rgba(0,0,0,.22)",
            border: "1px solid var(--border)",
          }}
        >
          {children}
        </div>
      </div>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <>
      <div className={`match-card${hasWinner ? " match-completed" : ""}`}>
        {/* Top row */}
        <div className="match-top-row">
          <span className="match-game-label">Game #{match.match_index}</span>
          <span className="badge yellow">Court {match.court}</span>
        </div>

        {/* Teams */}
        <div className="teams-column">
          <button
            className={`team-block${teamAWins ? " team-winner" : ""}${hasWinner && !teamAWins ? " team-lost" : ""}`}
            onClick={() => openWinnerConfirm(teamA)}
            type="button"
          >
            <div className="team-label">A</div>
            <div className="team-names">
              <div className="team-name-main">{nameOf(teamA[0])}</div>
              <div className="team-name-sub">{nameOf(teamA[1])}</div>
            </div>
            {teamAWins && <span className="trophy">🏆</span>}
            {!hasWinner && <span className="tap-hint">tap</span>}
          </button>

          <div className="vs-divider">
            <div className="vs-line" />
            <span className="vs">vs</span>
            <div className="vs-line" />
          </div>

          <button
            className={`team-block${teamBWins ? " team-winner" : ""}${hasWinner && !teamBWins ? " team-lost" : ""}`}
            onClick={() => openWinnerConfirm(teamB)}
            type="button"
          >
            <div className="team-label team-label-b">B</div>
            <div className="team-names">
              <div className="team-name-main">{nameOf(teamB[0])}</div>
              <div className="team-name-sub">{nameOf(teamB[1])}</div>
            </div>
            {teamBWins && <span className="trophy">🏆</span>}
            {!hasWinner && <span className="tap-hint">tap</span>}
          </button>
        </div>

        {/* ── Footer — two-row layout on completed cards ── */}
        <div
          className="match-footer"
          style={{ flexDirection: "column", alignItems: "stretch", gap: 0 }}
        >
          {/* Row 1: status + score + undo/edit/delete */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div className="footer-left">
              {hasWinner ? (
                <>
                  <span className="footer-status done">✓</span>
                  {match.score_text && (
                    <span className="score-display">{match.score_text}</span>
                  )}
                </>
              ) : (
                <span className="footer-status pending">⏳</span>
              )}
            </div>
            <div className="footer-actions">
              {hasWinner ? (
                <button
                  className="footer-icon-btn"
                  title="Clear result"
                  onClick={() => setUndoOpen(true)}
                  disabled={busy}
                >
                  ↩
                </button>
              ) : (
                <>
                  <button
                    className="footer-icon-btn"
                    title="Edit players"
                    onClick={openEdit}
                    disabled={busy}
                  >
                    ✏️
                  </button>
                  <button
                    className="footer-icon-btn danger"
                    title="Remove game"
                    onClick={() => setDeleteOpen(true)}
                    disabled={busy}
                  >
                    🗑
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Row 2: star rating — only on completed cards */}
          {hasWinner && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                paddingTop: 6,
                borderTop: "1px solid var(--border)",
                marginTop: 6,
              }}
            >
              <StarRating
                value={currentRating}
                onChange={handleInlineRating}
                size="sm"
                disabled={busy}
              />
              {currentRating && (
                <button
                  type="button"
                  onClick={() => handleInlineRating(null)}
                  disabled={busy}
                  title="Clear rating"
                  style={{
                    background: "none",
                    border: "none",
                    padding: "0 2px",
                    cursor: "pointer",
                    fontSize: 12,
                    color: "var(--muted2)",
                    lineHeight: 1,
                    marginLeft: 2,
                  }}
                >
                  ✕
                </button>
              )}
              {!currentRating && (
                <span
                  style={{
                    fontSize: 10,
                    color: "var(--muted2)",
                    marginLeft: 2,
                  }}
                >
                  Rate game
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Winner sheet (bottom sheet, score is mandatory) ── */}
      {winnerOpen &&
        (() => {
          const chips = SCORE_CHIPS[scoreFormat];
          const winnerIsA = pendingTeam?.[0] === teamA[0];
          const winnerName = pendingTeam?.map(nameOf).join(" & ");
          const loserName = (winnerIsA ? teamB : teamA).map(nameOf).join(" & ");
          const closeCols = chips.close.length > 7 ? " cols-5" : "";
          const closeSheet = () => !busy && setWinnerOpen(false);
          return (
            <div className="modal-overlay" onClick={closeSheet}>
              <div
                className="modal-sheet score-sheet"
                role="dialog"
                aria-modal="true"
                aria-labelledby={`score-sheet-title-${match.id}`}
                onClick={(e) => e.stopPropagation()}
              >
                {/* Pinned header */}
                <div className="score-sheet-header">
                  <div className="modal-drag-handle" />
                  <div className="score-sheet-title-row">
                    <div className="score-sheet-trophy">🏆</div>
                    <div className="score-sheet-title">
                      <div
                        className="modal-title"
                        id={`score-sheet-title-${match.id}`}
                      >
                        {winnerName} won
                      </div>
                      <div className="score-sheet-subtitle">
                        Game #{match.match_index} · Court {match.court}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="score-sheet-close"
                      aria-label="Close"
                      onClick={closeSheet}
                      disabled={busy}
                    >
                      ✕
                    </button>
                  </div>
                </div>

                {/* Scrolling body */}
                <div className="score-sheet-body">
                  {ENABLED_FORMATS.length > 1 && (
                    <div
                      className="score-sheet-seg"
                      role="group"
                      aria-label="Game format"
                    >
                      {Object.entries(SCORE_FORMATS)
                        .filter(([key]) => ENABLED_FORMATS.includes(key))
                        .map(([key, f]) => (
                          <button
                            key={key}
                            type="button"
                            className={scoreFormat === key ? "active" : ""}
                            aria-pressed={scoreFormat === key}
                            onClick={() => switchFormat(key)}
                          >
                            {f.label}
                          </button>
                        ))}
                    </div>
                  )}

                  <div className="score-sheet-scoreboard">
                    <div className="score-sheet-side">
                      <div className="score-sheet-box">
                        {pick ? pick.w : SCORE_FORMATS[scoreFormat].target}
                      </div>
                      <div className="score-sheet-team">{winnerName}</div>
                    </div>
                    <div className="score-sheet-dash">–</div>
                    <div className="score-sheet-side">
                      <div
                        className={`score-sheet-box ${pick ? "filled" : "empty"}`}
                      >
                        {pick ? pick.l : "?"}
                      </div>
                      <div className="score-sheet-team">{loserName}</div>
                    </div>
                  </div>

                  <div className="score-sheet-label">Opponents&apos; score</div>
                  <div className="score-sheet-grid">
                    {chips.opp.map((n) => {
                      const selected =
                        pick?.w === SCORE_FORMATS[scoreFormat].target &&
                        pick.l === n;
                      return (
                        <button
                          key={n}
                          type="button"
                          className={`score-sheet-chip${selected ? " selected" : ""}`}
                          aria-pressed={selected}
                          onClick={() =>
                            setPick({
                              w: SCORE_FORMATS[scoreFormat].target,
                              l: n,
                            })
                          }
                        >
                          {n}
                        </button>
                      );
                    })}
                  </div>

                  <div className="score-sheet-label">
                    Close games (deuce and sudden death)
                  </div>
                  <div className={`score-sheet-grid close${closeCols}`}>
                    {chips.close.map(([w, l]) => {
                      const selected = pick?.w === w && pick.l === l;
                      return (
                        <button
                          key={`${w}-${l}`}
                          type="button"
                          className={`score-sheet-chip${selected ? " selected" : ""}`}
                          aria-pressed={selected}
                          onClick={() => setPick({ w, l })}
                        >
                          {w}-{l}
                        </button>
                      );
                    })}
                  </div>

                  <div className="score-sheet-rate">
                    <div className="score-sheet-rate-label">
                      Rate this game
                      <span>optional</span>
                    </div>
                    <StarRating
                      value={ratingInput}
                      onChange={setRatingInput}
                      size="lg"
                    />
                  </div>
                </div>

                {/* Pinned footer */}
                <div className="score-sheet-footer">
                  <button
                    type="button"
                    className="btn"
                    style={{ flex: 1 }}
                    onClick={closeSheet}
                    disabled={busy}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn success score-sheet-record"
                    style={{ flex: 2 }}
                    onClick={doRecordWinner}
                    disabled={!canRecord}
                  >
                    {busy
                      ? "Saving…"
                      : pick
                        ? `Record ${scoreText}`
                        : "Pick the score to record"}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* ── Undo dialog ── */}
      {undoOpen && (
        <Dialog onClose={() => !busy && setUndoOpen(false)}>
          <div style={{ textAlign: "center", marginBottom: 18 }}>
            <div style={{ fontSize: 32, marginBottom: 8 }}>↩</div>
            <div
              style={{
                fontWeight: 800,
                fontSize: 16,
                color: "var(--text)",
                marginBottom: 6,
              }}
            >
              Clear Result?
            </div>
            <div
              style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}
            >
              Remove the recorded winner, score
              {currentRating ? " and rating" : ""} for Game #{match.match_index}
              .
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              className="btn"
              style={{ flex: 1 }}
              onClick={() => setUndoOpen(false)}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              className="btn danger"
              style={{ flex: 1 }}
              onClick={doUndo}
              disabled={busy}
            >
              {busy ? "Clearing…" : "Clear"}
            </button>
          </div>
        </Dialog>
      )}

      {/* ── Delete dialog ── */}
      {deleteOpen && (
        <Dialog onClose={() => !busy && setDeleteOpen(false)}>
          <div style={{ textAlign: "center", marginBottom: 18 }}>
            <div style={{ fontSize: 32, marginBottom: 8 }}>🗑</div>
            <div
              style={{
                fontWeight: 800,
                fontSize: 16,
                color: "var(--text)",
                marginBottom: 6,
              }}
            >
              Remove Match?
            </div>
            <div
              style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}
            >
              Game #{match.match_index} · Court {match.court}
              <br />
              This permanently deletes this game.
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              className="btn"
              style={{ flex: 1 }}
              onClick={() => setDeleteOpen(false)}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              className="btn danger"
              style={{ flex: 1 }}
              onClick={doDeleteMatch}
              disabled={busy}
            >
              {busy ? "Removing…" : "Remove"}
            </button>
          </div>
        </Dialog>
      )}

      {/* ── Edit players dialog ── */}
      {editOpen &&
        (() => {
          const slots = [
            { label: "Team A · P1", idx: 0, isA: true },
            { label: "Team A · P2", idx: 1, isA: true },
            { label: "Team B · P1", idx: 2, isA: false },
            { label: "Team B · P2", idx: 3, isA: false },
          ];
          const hasDupe = new Set(editPlayers.filter(Boolean)).size < 4;
          return (
            <Dialog onClose={() => !busy && setEditOpen(false)}>
              <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 4 }}>
                Edit Players
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: "var(--muted)",
                  marginBottom: 14,
                }}
              >
                Game #{match.match_index} · Court {match.court}
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 10,
                  marginBottom: 12,
                }}
              >
                {slots.map(({ label, idx, isA }) => (
                  <div key={idx}>
                    <label
                      style={{
                        display: "block",
                        fontSize: 9,
                        fontWeight: 700,
                        textTransform: "uppercase",
                        letterSpacing: 0.5,
                        marginBottom: 4,
                        color: isA ? "var(--primary)" : "var(--success)",
                      }}
                    >
                      {label}
                    </label>
                    <select
                      value={editPlayers[idx] || ""}
                      onChange={(e) => {
                        const next = [...editPlayers];
                        next[idx] = e.target.value;
                        setEditPlayers(next);
                      }}
                      style={{
                        width: "100%",
                        padding: "6px 8px",
                        borderRadius: 7,
                        fontSize: 12,
                        fontWeight: 600,
                        outline: "none",
                        fontFamily: "inherit",
                        background: isA
                          ? "var(--primary-dim)"
                          : "var(--success-dim)",
                        border: `1px solid ${isA ? "var(--primary-border)" : "var(--success-border)"}`,
                        color: "var(--text)",
                      }}
                    >
                      {Object.entries(playersMap).map(([id, name]) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
              {hasDupe && (
                <div
                  style={{
                    fontSize: 11,
                    color: "var(--danger)",
                    marginBottom: 10,
                    background: "var(--danger-dim)",
                    border: "1px solid var(--danger-border)",
                    borderRadius: 6,
                    padding: "6px 10px",
                  }}
                >
                  ⚠ Each position must have a different player
                </div>
              )}
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  className="btn"
                  style={{ flex: 1 }}
                  onClick={() => setEditOpen(false)}
                  disabled={busy}
                >
                  Cancel
                </button>
                <button
                  className="btn primary"
                  style={{ flex: 2 }}
                  onClick={doSaveEditedPlayers}
                  disabled={busy || hasDupe}
                >
                  {busy ? "Saving…" : "Save Pairing"}
                </button>
              </div>
            </Dialog>
          );
        })()}
    </>
  );
}
