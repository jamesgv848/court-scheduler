// Dates that have games on the schedule but nothing recorded yet, used for the
// hollow dots in the Schedule page calendar. Same rules as recordedDates.js:
//  - held in memory, reused for 5 minutes, then re-fetched when a calendar opens;
//  - dropped at once on "scores-changed" (also sent after a schedule is saved or
//    cleared, and when a game is recorded, undone or deleted);
//  - concurrent callers share one request;
//  - a response that arrives after an invalidation is discarded, never stored.
import { fetchPendingScheduleDates } from "../api/supabase-actions";

const TTL_MS = 5 * 60 * 1000;
const RETRY_MS = 30 * 1000;

let dates = null; // Set<string> of "YYYY-MM-DD", or null = nothing loaded
let loadedAt = 0;
let inflight = null;
let failedAt = 0;
let generation = 0;
const listeners = new Set();

function emit() {
  listeners.forEach((fn) => fn());
}

export function getScheduledDatesSnapshot() {
  return dates;
}

export function subscribeScheduledDates(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function invalidateScheduledDates() {
  generation++;
  loadedAt = 0; // keep the old set on screen until the refresh lands
  inflight = null;
  failedAt = 0;
  emit();
}

export function ensureScheduledDates() {
  const fresh = dates && Date.now() - loadedAt < TTL_MS;
  if (fresh || inflight) return inflight;
  if (failedAt && Date.now() - failedAt < RETRY_MS) return null;
  const gen = generation;
  const p = (async () => {
    try {
      const { data, error } = await fetchPendingScheduleDates();
      if (error) throw error;
      if (gen !== generation) return;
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

if (typeof window !== "undefined" && !window.__scheduledDatesBound) {
  window.__scheduledDatesBound = true;
  window.addEventListener("scores-changed", invalidateScheduledDates);
}
