// src/components/PlayerPicker.jsx
// App-styled bottom sheet for choosing a player, used by the Edit players dialog.
// groups: [{ title, rows: [{ id, name, tag, tone, current, extra }] }]
// extra: optional node rendered under the row (e.g. a text field)
// tone: "in" | "play" | "rest" | "cur"
import React, { useEffect, useRef } from "react";
import PropTypes from "prop-types";

export default function PlayerPicker({
  open,
  title,
  subtitle,
  groups,
  onPick,
  onClose,
}) {
  const curRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose?.();
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey, true);
    curRef.current?.scrollIntoView?.({ block: "center" });
    curRef.current?.focus?.({ preventScroll: true });
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="pk-overlay" onClick={onClose}>
      <div
        className="pk-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pk-head">
          <div className="pk-handle" />
          <div className="pk-title">{title}</div>
          {subtitle && <div className="pk-sub">{subtitle}</div>}
        </div>
        <div className="pk-list">
          {groups
            .filter((g) => g.rows.length > 0)
            .map((g) => (
              <div key={g.title}>
                <div className="pk-grp">{g.title}</div>
                {g.rows.map((r) => (
                  <React.Fragment key={r.id}>
                    <button
                      type="button"
                      ref={r.current ? curRef : undefined}
                      className={`pk-row${r.current ? " cur" : ""}`}
                      aria-current={r.current ? "true" : undefined}
                      onClick={() => onPick(r.id)}
                    >
                      <span className="pk-name">{r.name}</span>
                      {r.tag && (
                        <span className={`pk-tag ${r.tone || "in"}`}>
                          {r.tag}
                        </span>
                      )}
                    </button>
                    {r.extra}
                  </React.Fragment>
                ))}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}

PlayerPicker.propTypes = {
  open: PropTypes.bool,
  title: PropTypes.string,
  subtitle: PropTypes.string,
  groups: PropTypes.arrayOf(
    PropTypes.shape({
      title: PropTypes.string.isRequired,
      rows: PropTypes.arrayOf(
        PropTypes.shape({
          id: PropTypes.string.isRequired,
          name: PropTypes.string,
          tag: PropTypes.string,
          tone: PropTypes.string,
          current: PropTypes.bool,
          extra: PropTypes.node,
        }),
      ).isRequired,
    }),
  ).isRequired,
  onPick: PropTypes.func.isRequired,
  onClose: PropTypes.func,
};
