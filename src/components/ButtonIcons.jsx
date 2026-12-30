// src/components/ButtonIcons.jsx
// Shared 20px stroke icons for icon-only buttons (e.g. the date rows on the
// Scoreboard and Pairing pages).

function ButtonIcon({ children, size = 20, className }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

// Log-out: door bracket with an arrow pointing out.
export const SignOutIcon = () => (
  <ButtonIcon>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <polyline points="16 17 21 12 16 7" />
    <line x1="21" y1="12" x2="9" y2="12" />
  </ButtonIcon>
);

export const SkipEndIcon = () => (
  <ButtonIcon>
    <polygon points="5 4 15 12 5 20 5 4" />
    <line x1="19" y1="5" x2="19" y2="19" />
  </ButtonIcon>
);

export const BroomIcon = () => (
  <ButtonIcon>
    <path d="M19 3 13 11" />
    <path d="M10.5 10.5 14 14c-.3 3-2 5.5-5 7-1-2-3.5-3.5-5-4 2-2.5 4-4.5 6.5-6.5Z" />
    <path d="M8.5 15.5 11 18" />
  </ButtonIcon>
);

export const RefreshIcon = () => (
  <ButtonIcon>
    <polyline points="23 4 23 10 17 10" />
    <polyline points="1 20 1 14 7 14" />
    <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
  </ButtonIcon>
);

// ── 22px icons for the Scoreboard period controls ───────────────────────────

export const FilterIcon = () => (
  <ButtonIcon size={22}>
    <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
  </ButtonIcon>
);

// Download arrow (lower left) plus a small 4-point AI sparkle (upper right)
export const ExportSparkleIcon = () => (
  <ButtonIcon size={22}>
    <path d="M8 6v9" />
    <path d="m4.5 11.5 3.5 3.5 3.5-3.5" />
    <path d="M4 20.5h8" />
    <path d="M18 2.5c.4 2.2 1.3 3.1 3.5 3.5-2.2.4-3.1 1.3-3.5 3.5-.4-2.2-1.3-3.1-3.5-3.5 2.2-.4 3.1-1.3 3.5-3.5Z" />
  </ButtonIcon>
);

// Clipboard with a list: copy the schedule
export const ScheduleCopyIcon = () => (
  <ButtonIcon size={22}>
    <rect x="8" y="2" width="8" height="4" rx="1" />
    <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
    <path d="M8 11h.01M8 15h.01M12 11h4M12 15h4" />
  </ButtonIcon>
);

export const CopyIcon = () => (
  <ButtonIcon size={22}>
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </ButtonIcon>
);

export const CheckIcon = () => (
  <ButtonIcon size={22}>
    <polyline points="20 6 9 17 4 12" />
  </ButtonIcon>
);

export const SpinnerIcon = () => (
  <ButtonIcon size={22} className="icon-spin">
    <circle cx="12" cy="12" r="9" opacity="0.25" />
    <path d="M21 12a9 9 0 0 0-9-9" />
  </ButtonIcon>
);
