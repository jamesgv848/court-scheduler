// Dates that have recorded results (matches with a winner), used for the green
// dots in the calendar. Held in memory only: a reload starts empty.
//
// Freshness:
//  - reused for 5 minutes, then re-fetched the next time a calendar opens;
//  - dropped at once when scores are saved in this app ("scores-changed");
//  - concurrent callers share one request;
//  - a response that arrives after an invalidation is discarded, never stored.
import { fetchSessionDates } from "../api/supabase-actions";

const TTL_MS = 5 * 60 * 1000;
// get_session_dates(p_limit) returns distinct recorded dates, newest first.
// A year is ~52 dates, so this covers the whole history in one small call.
const LIMIT = 10000;

let dates = null; // Set<string> of "YYYY-MM-DD", or null = nothing loaded
let loadedAt = 0;
let inflight = null;
let failedAt = 0; // after a failed load, wait before trying again
const RETRY_MS = 30 * 1000;
let generation = 0;
const listeners = new Set();

function emit() {
  listeners.forEach((fn) => fn());
}

export function getRecordedDatesSnapshot() {
  return dates;
}

export function subscribeRecordedDates(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function invalidateRecordedDates() {
  generation++;
  loadedAt = 0; // keep the old set on screen until the refresh lands
  inflight = null;
  failedAt = 0;
  emit();
}

// Fetch if there is nothing yet or the cache is older than the TTL.
export function ensureRecordedDates() {
  const fresh = dates && Date.now() - loadedAt < TTL_MS;
  if (fresh || inflight) return inflight;
  if (failedAt && Date.now() - failedAt < RETRY_MS) return null;
  const gen = generation;
  const p = (async () => {
    try {
      const { data, error } = await fetchSessionDates(LIMIT);
      if (error) throw error;
      if (gen !== generation) return; // invalidated while loading: drop it
      dates = new Set((data || []).map((r) => r.match_date));
      loadedAt = Date.now();
      failedAt = 0;
    } catch {
      // Keep whatever we had; the calendar still works, just without new dots.
      if (gen === generation) failedAt = Date.now();
    } finally {
      if (inflight === p) inflight = null;
      emit();
    }
  })();
  inflight = p;
  return p;
}

if (typeof window !== "undefined" && !window.__recordedDatesBound) {
  window.__recordedDatesBound = true;
  window.addEventListener("scores-changed", invalidateRecordedDates);
}
