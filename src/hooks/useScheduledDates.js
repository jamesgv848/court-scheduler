import { useEffect, useSyncExternalStore } from "react";
import {
  ensureScheduledDates,
  getScheduledDatesSnapshot,
  subscribeScheduledDates,
} from "../utils/scheduledDates";

// Set of "YYYY-MM-DD" strings that have scheduled games with nothing recorded,
// or null until loaded. Fetches only while `active` (a calendar that shows
// these dots is open), and again if the cache is invalidated or goes stale.
export default function useScheduledDates(active) {
  const dates = useSyncExternalStore(
    subscribeScheduledDates,
    getScheduledDatesSnapshot,
  );
  useEffect(() => {
    if (!active) return undefined;
    ensureScheduledDates();
    return subscribeScheduledDates(() => {
      ensureScheduledDates();
    });
  }, [active]);
  return dates;
}
