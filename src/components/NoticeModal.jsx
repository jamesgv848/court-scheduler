// src/components/NoticeModal.jsx
// In-app replacement for window.alert(): same look as ConfirmModal, one OK button.
import React, { useEffect, useRef } from "react";
import PropTypes from "prop-types";

const TONES = {
  success: { icon: "✓", bg: "rgba(26,127,55,.12)", fg: "#1a7f37" },
  warning: { icon: "!", bg: "#fff3cd", fg: "#7d4e00" },
  error: { icon: "✕", bg: "rgba(207,34,46,.1)", fg: "#cf222e" },
};

export default function NoticeModal({
  open,
  type = "warning",
  title,
  message,
  onClose,
}) {
  const okRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    okRef.current?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  const tone = TONES[type] || TONES.warning;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="notice-title"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,.35)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 2100, // above ConfirmModal and the MatchCard dialogs (2000)
        padding: 20,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 340,
          background: "#fff",
          borderRadius: 16,
          padding: 18,
          boxShadow: "0 20px 60px rgba(0,0,0,.2)",
          border: "1px solid var(--border)",
        }}
      >
        <h3
          id="notice-title"
          style={{
            margin: "0 0 6px",
            fontSize: 17,
            fontWeight: 800,
            color: "var(--text)",
            display: "flex",
            alignItems: "center",
            gap: 8,
            lineHeight: 1.3,
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: 26,
              height: 26,
              borderRadius: "50%",
              flexShrink: 0,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 14,
              fontWeight: 800,
              background: tone.bg,
              color: tone.fg,
            }}
          >
            {tone.icon}
          </span>
          {title}
        </h3>
        {message && (
          <p
            style={{
              margin: "0 0 16px",
              color: "var(--muted)",
              fontSize: 13,
              lineHeight: 1.6,
              overflowWrap: "anywhere",
            }}
          >
            {message}
          </p>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button
            ref={okRef}
            type="button"
            onClick={onClose}
            style={{
              padding: "9px 20px",
              minHeight: 40,
              borderRadius: 8,
              cursor: "pointer",
              border: "none",
              background: "var(--primary)",
              color: "#fff",
              fontWeight: 700,
              fontSize: 13,
              fontFamily: "inherit",
            }}
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}

NoticeModal.propTypes = {
  open: PropTypes.bool,
  type: PropTypes.oneOf(["success", "warning", "error"]),
  title: PropTypes.string,
  message: PropTypes.oneOfType([PropTypes.string, PropTypes.node]),
  onClose: PropTypes.func,
};
