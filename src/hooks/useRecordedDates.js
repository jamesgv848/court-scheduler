import { useEffect, useSyncExternalStore } from "react";
import {
  ensureRecordedDates,
  getRecordedDatesSnapshot,
  subscribeRecordedDates,
} from "../utils/recordedDates";

// Set of "YYYY-MM-DD" strings with recorded results, or null until loaded.
// Only fetches while `active` (the calendar is open), and again if the cache
// was invalidated or went stale while it is open.
export default function useRecordedDates(active) {
  const dates = useSyncExternalStore(
    subscribeRecordedDates,
    getRecordedDatesSnapshot,
  );
  useEffect(() => {
    if (!active) return undefined;
    ensureRecordedDates();
    return subscribeRecordedDates(() => {
      ensureRecordedDates();
    });
  }, [active]);
  return dates;
}
