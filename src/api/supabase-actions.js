// src/api/supabase-actions.js
import { supabase } from "../supabaseClient";

export async function saveScheduleToDb(schedule, matchDate) {
  // quick guard
  if (!Array.isArray(schedule) || schedule.length === 0) {
    return { data: [], error: null };
  }

  // normalize date string
  const dateStr =
    matchDate instanceof Date
      ? matchDate.toISOString().slice(0, 10)
      : matchDate;

  try {
    // 1) read current max(match_index) for the date
    const resp = await supabase
      .from("matches")
      .select("match_index")
      .eq("match_date", dateStr)
      .order("match_index", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (resp.error) {
      // if reading fails, return error so caller can handle
      return { data: null, error: resp.error };
    }

    const currentMax =
      resp && resp.data && typeof resp.data.match_index === "number"
        ? resp.data.match_index
        : 0;

    const restingByRound = new Map();
    schedule.forEach((s) => {
      if (s.round && s.resting) {
        restingByRound.set(s.round, s.resting);
      }
    });
    // 2) create rows with incremented match_index starting after currentMax
    const rows = schedule.map((s, idx) => ({
      match_date: dateStr,
      court: s.court,
      match_index: currentMax + idx + 1,
      player_ids: s.players,
      resting_player_ids: restingByRound.get(s.round) || null,
      winner: null,
      created_at: new Date().toISOString(),
    }));

    // 3) insert into DB
    const { data, error } = await supabase
      .from("matches")
      .insert(rows)
      .select("*");

    return { data, error };
  } catch (err) {
    console.error("saveScheduleToDb unexpected error", err);
    return { data: null, error: err };
  }
}

// Newest date that has any saved schedule row, whether or not scores are
// recorded yet. (Not get_session_dates: that only returns dates with a winner.)
export async function fetchLatestScheduleDate() {
  const { data, error } = await supabase
    .from("matches")
    .select("match_date")
    .order("match_date", { ascending: false })
    .limit(1);
  return { data: data?.[0]?.match_date ?? null, error };
}

// Dates that still have games without a result (match_date only). Newest
// first, capped at PostgREST's 1000-row default, which is far more than a
// normal run of unrecorded games.
export async function fetchPendingScheduleDates() {
  const { data, error } = await supabase
    .from("matches")
    .select("match_date")
    .is("winner", null)
    .order("match_date", { ascending: false })
    .limit(1000);
  return { data, error };
}

export async function fetchMatchesForDate(dateStr) {
  const { data, error } = await supabase
    .from("matches")
    .select("*")
    .eq("match_date", dateStr)
    .order("match_index", { ascending: true });
  return { data, error };
}

/**export async function recordTeamWinner(matchId, winnerPlayerIds) {
  const { data, error } = await supabase.rpc("record_team_winner", {
    p_match_id: matchId,
    p_winner_ids: winnerPlayerIds,
  });
  return { data, error };
}**/

export async function recordTeamWinner(
  matchId,
  winnerPlayerIds,
  scoreText = null,
) {
  if (!matchId) {
    return { data: null, error: new Error("matchId is required") };
  }

  try {
    // ensure scores rows exist (insert missing zeroed rows if needed)
    if (typeof ensureScoresForMatch === "function") {
      const ensure = await ensureScoresForMatch(matchId);
      if (!ensure.ok) {
        // if ensure failed, return the error so caller can handle
        return { data: null, error: ensure.error, ensure };
      }
    }

    // call RPC to record team winner
    const { data: rpcData, error: rpcError } = await supabase.rpc(
      "record_team_winner",
      {
        p_match_id: matchId,
        p_winner_ids: winnerPlayerIds,
        p_score_text: scoreText,
      },
    );

    // fetch scores after RPC so caller can inspect if points were updated
    const { data: scores, error: scoresError } =
      await fetchScoresForMatch(matchId);

    // return everything useful for diagnostics / UI update
    return { data: rpcData, error: rpcError, scores, scoresError };
  } catch (err) {
    console.error("recordTeamWinner unexpected", err);
    return { data: null, error: err };
  }
}

export async function recordSingleWinner(matchId, winnerPlayerId) {
  const { data, error } = await supabase.rpc("record_match_result", {
    p_match_id: matchId,
    p_winner_id: winnerPlayerId,
  });
  return { data, error };
}

export async function undoWinner(matchId) {
  const { data, error } = await supabase.rpc("undo_match_result", {
    p_match_id: matchId,
  });
  return { data, error };
}

export async function fetchPairingHistoryMap() {
  const { data, error } = await supabase
    .from("pairing_history_view")
    .select("*");
  if (error) throw error;
  const map = new Map();
  data.forEach((r) => map.set(`${r.player_a}|${r.player_b}`, r.pair_count));
  return map;
}

export async function fetchOpponentHistoryMap() {
  const { data, error } = await supabase
    .from("opponent_history_view")
    .select("*");
  if (error) throw error;
  const map = new Map();
  data.forEach((r) => map.set(`${r.player_a}|${r.player_b}`, r.opp_count));
  return map;
}

export async function fetchPlayers() {
  const { data, error } = await supabase
    .from("players")
    .select("*")
    .order("name", { ascending: true });
  return { data, error };
}

// fetch overall totals (existing view player_totals assumed)
export async function fetchPlayerTotals(overall = true) {
  if (overall) {
    const { data, error } = await supabase
      .from("player_totals")
      .select("*")
      .order("total_points", { ascending: false });
    return { data, error };
  } else {
    // fetch all players ordered by name if overall==false without date: still return zeroes
    const { data, error } = await supabase
      .from("players")
      .select("id, name")
      .order("name", { ascending: true });
    return { data, error };
  }
}

// fetch totals for a single date using RPC
export async function fetchPlayerTotalsByDate(dateStr) {
  // dateStr should be 'YYYY-MM-DD' or null
  const { data, error } = await supabase.rpc("player_totals_by_date", {
    p_date: dateStr,
  });
  return { data, error };
}

export function subscribeToScores(onChange) {
  return supabase
    .channel("public:scores")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "scores" },
      onChange,
    )
    .subscribe();
}

// NEW: totals for a specific date (points recorded_at on that date)
// returns rows: { player_id, name, points_on_date }
export async function fetchPlayerTotalsForDate(dateStr) {
  // Call the existing RPC 'player_totals_by_date' (p_date argument)
  const { data, error } = await supabase.rpc("player_totals_for_date", {
    p_date: dateStr,
  });
  return { data, error };
}

export async function fetchPlayerTotalsOverall() {
  const { data, error } = await supabase.rpc("player_totals_overall");
  return { data, error };
}

export async function fetchPlayerTotalsForPeriod(period) {
  // period: "overall" | 2025 | 2026
  const year = period === "overall" || !period ? null : Number(period);

  const { data, error } = await supabase.rpc("player_totals_for_period", {
    p_year: year,
  });

  return { data, error };
}

export async function fetchPlayerTotalsForRange(p_start = null, p_end = null) {
  const { data, error } = await supabase.rpc("player_totals_for_range", {
    p_start,
    p_end,
  });
  return { data, error };
}

// Returns the number of distinct sessions each player attended within
// a date range. Used by the scoreboard to show attendance fractions
// (e.g. "4/10") when a session-count or date-range filter is active.
// p_start / p_end: 'YYYY-MM-DD' strings or null.
export async function fetchPlayerSessionCounts(p_start = null, p_end = null) {
  const { data, error } = await supabase.rpc("get_player_session_counts", {
    p_start,
    p_end,
  });
  return { data, error };
}

export async function fetchSessionDates(limit = 10) {
  const { data, error } = await supabase.rpc("get_session_dates", {
    p_limit: limit,
  });
  return { data, error };
}

export async function deleteScheduleForDate(dateStr) {
  // 1) fetch match ids for date
  const { data: matches, error: fetchErr } = await supabase
    .from("matches")
    .select("id")
    .eq("match_date", dateStr);

  if (fetchErr) return { data: null, error: fetchErr };

  const ids = (matches || []).map((r) => r.id);
  if (ids.length === 0) return { data: [], error: null };

  // 2) delete scores for those match ids (if any)
  const { error: delScoresErr } = await supabase
    .from("scores")
    .delete()
    .in("match_id", ids);

  if (delScoresErr) return { data: null, error: delScoresErr };

  // 3) delete matches for that date (by ids)
  const { data: deletedMatches, error: delMatchesErr } = await supabase
    .from("matches")
    .delete()
    .in("id", ids)
    .select("*"); // optional: return deleted rows

  return { data: deletedMatches, error: delMatchesErr };
}

// fetch pairing statistics (player UUID pairs with totals/wins/losses)
export async function fetchPairingStats() {
  const { data, error } = await supabase.rpc("pairing_stats");
  return { data, error };
}

export async function fetchPairingStatsSimple() {
  const { data, error } = await supabase.rpc("pairing_stats_simple");
  return { data, error };
}

// fetch pairs that have recorded results; optional startDate/endDate are 'YYYY-MM-DD' strings or null
export async function fetchPairingStatsRecorded(
  startDate = null,
  endDate = null,
) {
  // note: parameter names must match RPC args (p_start, p_end)
  const { data, error } = await supabase.rpc("pairing_stats_recorded", {
    p_start: startDate,
    p_end: endDate,
  });
  return { data, error };
}

// Fetch scheduled pairings for a date regardless of whether results are recorded.
// Returns each pair's count on the given date + their all-time historical win%.
// Used in PairingStats to preview upcoming pairings before games are played.
//
// p_date: 'YYYY-MM-DD' string | null (null = all dates)

export async function fetchPairingStatsScheduled(p_date = null) {
  const { data, error } = await supabase.rpc("pairing_stats_scheduled", {
    p_date: p_date,
  });
  return { data, error };
}

// Simple client-side createManualMatch (non-transactional, simple flow)
// params:
//  - matchDate: 'YYYY-MM-DD' (string) or Date
//  - court: integer or null/empty -> defaults to 1 (to satisfy NOT NULL)
//  - playerIds: array of 4 player uuids (order: A1, A2, B1, B2)
// returns: { data, error } where data is { match, scores }
export async function createManualMatch({
  matchDate,
  court = null,
  playerIds = [],
} = {}) {
  // normalize date string
  const dateStr =
    matchDate instanceof Date
      ? matchDate.toISOString().slice(0, 10)
      : matchDate;

  // Basic validation
  if (!dateStr) {
    return { data: null, error: new Error("matchDate is required") };
  }
  if (!Array.isArray(playerIds) || playerIds.length < 4) {
    return {
      data: null,
      error: new Error("playerIds must be an array of 4 ids"),
    };
  }

  try {
    // 1) compute next match_index for that date (use MAX(match_index) + 1)
    // If no rows exist for that date, single() may return an error from PostgREST; handle gracefully.
    let nextIndex = 1;
    try {
      const resp = await supabase
        .from("matches")
        .select("match_index")
        .eq("match_date", dateStr)
        .order("match_index", { ascending: false })
        .limit(1)
        .maybeSingle(); // maybeSingle avoids throwing when no rows
      if (resp.error) {
        // log but don't necessarily fail; we'll default nextIndex = 1
        console.warn(
          "createManualMatch: error reading max match_index:",
          resp.error,
        );
      } else if (resp.data && typeof resp.data.match_index === "number") {
        nextIndex = resp.data.match_index + 1;
      }
    } catch (err) {
      // fallback: leave nextIndex = 1
      console.warn("createManualMatch: reading max index failed, using 1", err);
    }

    // 2) choose court default if not provided (your DB had court NOT NULL)
    const courtVal = court === null || court === "" ? 1 : Number(court);

    // 3) insert into matches
    const matchRow = {
      match_date: dateStr,
      court: courtVal,
      match_index: nextIndex,
      player_ids: playerIds,
      winner: null,
      created_at: new Date().toISOString(),
    };

    const { data: insertedMatches, error: insertMatchErr } = await supabase
      .from("matches")
      .insert(matchRow)
      .select("*");

    if (insertMatchErr) {
      console.error(
        "createManualMatch: failed to insert match:",
        insertMatchErr,
      );
      return { data: null, error: insertMatchErr };
    }

    const insertedMatch = Array.isArray(insertedMatches)
      ? insertedMatches[0]
      : insertedMatches;

    if (!insertedMatch || !insertedMatch.id) {
      return { data: null, error: new Error("Failed to insert match row") };
    }

    // 4) insert initial scores rows for each player (points=0, is_win=false)
    const scoresRows = playerIds.map((pid) => ({
      match_id: insertedMatch.id,
      player_id: pid,
      points: 0,
      is_win: false,
      recorded_at: new Date().toISOString(),
    }));

    const { data: insertedScores, error: insertScoresErr } = await supabase
      .from("scores")
      .insert(scoresRows)
      .select("*");

    if (insertScoresErr) {
      console.error(
        "createManualMatch: failed to insert scores:",
        insertScoresErr,
      );
      // Try best-effort cleanup of the match row to avoid dangling match with no scores.
      try {
        await supabase.from("matches").delete().eq("id", insertedMatch.id);
      } catch (cleanupErr) {
        console.warn(
          "createManualMatch: failed cleanup after scores error:",
          cleanupErr,
        );
      }
      return { data: null, error: insertScoresErr };
    }

    // success: return the inserted match row and scores
    return {
      data: { match: insertedMatch, scores: insertedScores },
      error: null,
    };
  } catch (err) {
    console.error("createManualMatch: unexpected error", err);
    return { data: null, error: err };
  }
}

// delete a single match by id (also deletes any scores for that match).
export async function deleteMatchById(matchId) {
  if (!matchId) {
    return { data: null, error: new Error("matchId is required") };
  }

  try {
    // 1) delete scores for that match (best-effort)
    const { error: delScoresErr } = await supabase
      .from("scores")
      .delete()
      .eq("match_id", matchId);

    if (delScoresErr) {
      // return early on error
      return { data: null, error: delScoresErr };
    }

    // 2) delete match row
    const { data: deletedMatches, error: delMatchErr } = await supabase
      .from("matches")
      .delete()
      .eq("id", matchId)
      .select("*");

    if (delMatchErr) {
      return { data: null, error: delMatchErr };
    }

    // return deleted match rows (array or single depending on PostgREST)
    return { data: deletedMatches, error: null };
  } catch (err) {
    console.error("deleteMatchById unexpected error", err);
    return { data: null, error: err };
  }
}

// fetch scores rows for a match id
export async function fetchScoresForMatch(matchId) {
  if (!matchId) {
    return { data: null, error: new Error("matchId is required") };
  }
  try {
    const { data, error } = await supabase
      .from("scores")
      .select("*")
      .eq("match_id", matchId)
      .order("player_id", { ascending: true });
    return { data, error };
  } catch (err) {
    console.error("fetchScoresForMatch unexpected", err);
    return { data: null, error: err };
  }
}

// ensure that there are score rows for a match; if missing insert them with zeros
export async function ensureScoresForMatch(matchId) {
  if (!matchId) return { ok: false, error: new Error("matchId is required") };

  try {
    const { data: existingScores, error: existingErr } = await supabase
      .from("scores")
      .select("player_id")
      .eq("match_id", matchId);

    if (existingErr) return { ok: false, error: existingErr };

    const existingIds = new Set(
      (existingScores || []).map((r) => String(r.player_id)),
    );
    // If there are already 4 rows, assume fine (you can adjust threshold)
    if ((existingIds.size || 0) >= 4) return { ok: true, inserted: 0 };

    // fetch match to get player_ids
    const { data: matchRow, error: matchErr } = await supabase
      .from("matches")
      .select("player_ids")
      .eq("id", matchId)
      .limit(1)
      .maybeSingle();

    if (matchErr) return { ok: false, error: matchErr };
    if (!matchRow || !Array.isArray(matchRow.player_ids))
      return { ok: false, error: new Error("match row or player_ids missing") };

    const toInsert = matchRow.player_ids
      .map((p) => String(p))
      .filter((pid) => !existingIds.has(pid))
      .map((pid) => ({
        match_id: matchId,
        player_id: pid,
        points: 0,
        is_win: false,
        recorded_at: new Date().toISOString(),
      }));

    if (toInsert.length === 0) return { ok: true, inserted: 0 };

    const { data: inserted, error: insertErr } = await supabase
      .from("scores")
      .insert(toInsert)
      .select("*");

    if (insertErr) return { ok: false, error: insertErr };
    return { ok: true, inserted: inserted.length, rows: inserted };
  } catch (err) {
    console.error("ensureScoresForMatch unexpected", err);
    return { ok: false, error: err };
  }
}

export async function exportFullMatchAnalysis(p_start = null, p_end = null) {
  return await supabase.rpc("export_full_match_analysis", { p_start, p_end });
}

export async function updateMatchPlayers(matchId, playerIds) {
  if (!matchId || !Array.isArray(playerIds) || playerIds.length !== 4) {
    return { data: null, error: new Error("Invalid matchId or playerIds") };
  }

  const { data, error } = await supabase
    .from("matches")
    .update({ player_ids: playerIds, resting_player_ids: null })
    .eq("id", matchId)
    .select("*")
    .single();

  return { data, error };
}

export async function updateMatchRating(matchId, rating) {
  const { data, error } = await supabase
    .from("matches")
    .update({ match_rating: rating ?? null })
    .eq("id", matchId);
  return { data, error };
}
