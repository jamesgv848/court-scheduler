import { useEffect, useMemo, useRef, useState } from "react";
import useRecordedDates from "../hooks/useRecordedDates";
import useScheduledDates from "../hooks/useScheduledDates";

// Calendar date field. The value is an ISO "YYYY-MM-DD" string (or ""), exactly
// like a native <input type="date">, so pages keep their state unchanged.
//  - the field is a button; no typing, any day can be picked
//  - the calendar opens in the page flow, under the row the field sits in
//    (render the field inside a flex row with flexWrap: "wrap")
//  - green dot = results recorded; ring = today; blue = selected
//  - showScheduled: a hollow dot marks a date with games scheduled but none
//    recorded yet (the Schedule page uses it; other screens do not)

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

const pad = (n) => String(n).padStart(2, "0");
const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`; // m is 0-based

function parseIso(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || "");
  return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null;
}

function todayIso() {
  const t = new Date();
  return iso(t.getFullYear(), t.getMonth(), t.getDate());
}

// 5 or 6 rows x 7 columns starting on Monday; days outside the month are flagged.
function buildMonth(y, m) {
  const first = new Date(Date.UTC(y, m, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday = 0
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const t = new Date(Date.UTC(y, m, 1 - lead + i));
    cells.push({
      y: t.getUTCFullYear(),
      m: t.getUTCMonth(),
      d: t.getUTCDate(),
      outside: t.getUTCMonth() !== m,
    });
  }
  // Drop a last row that would hold only next-month days.
  return cells[35].outside ? cells.slice(0, 35) : cells;
}

function Chevron({ dir }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={dir === "left" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
    </svg>
  );
}

export default function DateField({
  value,
  onChange,
  label = "Date",
  showScheduled = false,
}) {
  const [open, setOpen] = useState(false);
  const sel = parseIso(value);
  const now = parseIso(todayIso());
  const [view, setView] = useState(() => ({
    y: (sel || now).y,
    m: (sel || now).m,
  }));
  const rootRef = useRef(null);
  const popRef = useRef(null);
  const fieldRef = useRef(null);
  const recorded = useRecordedDates(open);
  const scheduled = useScheduledDates(open && showScheduled);
  const today = todayIso();

  // Month shown when opening: the selected date's month, else the current one.
  function toggle() {
    if (!open) {
      const base = parseIso(value) || parseIso(todayIso());
      setView({ y: base.y, m: base.m });
    }
    setOpen((o) => !o);
  }

  // Close on a click outside (not pointerdown: that closes before a tap that
  // starts a scroll finishes) and on Escape.
  useEffect(() => {
    if (!open) return undefined;
    const onClick = (e) => {
      const t = e.target;
      if (rootRef.current?.contains(t) || popRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        fieldRef.current?.focus();
      }
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Bring the calendar fully into view when it opens (once per open), moving
  // the page as little as possible.
  useEffect(() => {
    if (!open) return;
    const reduce = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    popRef.current?.scrollIntoView({
      block: "nearest",
      behavior: reduce ? "auto" : "smooth",
    });
  }, [open]);

  const cells = useMemo(() => buildMonth(view.y, view.m), [view.y, view.m]);

  function shift(delta) {
    setView((v) => {
      const t = new Date(Date.UTC(v.y, v.m + delta, 1));
      return { y: t.getUTCFullYear(), m: t.getUTCMonth() };
    });
  }

  function pick(c) {
    onChange(iso(c.y, c.m, c.d));
    setOpen(false);
    fieldRef.current?.focus();
  }

  const shown = sel ? `${pad(sel.d)}/${pad(sel.m + 1)}/${sel.y}` : "";

  return (
    <>
      <div ref={rootRef} style={{ flex: 1, minWidth: 120 }}>
        <label className="form-label">{label}</label>
        <div className="date-input-wrap">
          <span className="date-input-icon">📅</span>
          <button
            ref={fieldRef}
            type="button"
            className={`date-input date-field-btn${shown ? "" : " is-empty"}`}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={toggle}
          >
            {shown || "dd/mm/yyyy"}
          </button>
        </div>
      </div>
      {open && (
        <div
          className="cal-pop"
          role="dialog"
          aria-label={
            label === "Date"
              ? "Choose date"
              : `Choose ${label.toLowerCase()} date`
          }
          ref={popRef}
        >
          <div className="cal-head">
            <button
              type="button"
              className="cal-nav"
              aria-label="Previous month"
              onClick={() => shift(-1)}
            >
              <Chevron dir="left" />
            </button>
            <div className="cal-title" aria-live="polite">
              {MONTHS[view.m]} {view.y}
            </div>
            <button
              type="button"
              className="cal-nav"
              aria-label="Next month"
              onClick={() => shift(1)}
            >
              <Chevron dir="right" />
            </button>
          </div>
          <div className="cal-grid cal-dow" aria-hidden="true">
            {WEEKDAYS.map((w, i) => (
              <span key={i}>{w}</span>
            ))}
          </div>
          <div className="cal-grid">
            {cells.map((c) => {
              const id = iso(c.y, c.m, c.d);
              const has = recorded ? recorded.has(id) : false;
              const sched =
                showScheduled && !has && scheduled ? scheduled.has(id) : false;
              const isSel = id === value;
              const cls = [
                "cal-day",
                c.outside ? "is-outside" : "",
                has ? "has-results" : "",
                sched ? "has-schedule" : "",
                id === today ? "is-today" : "",
                isSel ? "is-selected" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <button
                  key={id}
                  type="button"
                  className={cls}
                  aria-pressed={isSel}
                  aria-label={`${c.d} ${MONTHS[c.m]} ${c.y}${has ? ", results recorded" : ""}${sched ? ", scheduled" : ""}${id === today ? ", today" : ""}`}
                  onClick={() => pick(c)}
                >
                  {c.d}
                </button>
              );
            })}
          </div>
          <div className="cal-legend">
            <span>
              <i className="cal-dot" /> Results recorded
            </span>
            {showScheduled && (
              <span>
                <i className="cal-dot hollow" /> Scheduled
              </span>
            )}
            <span>
              <i className="cal-ring" /> Today
            </span>
          </div>
        </div>
      )}
    </>
  );
}
