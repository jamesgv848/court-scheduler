// src/components/ButtonIcons.jsx
// Shared 20px stroke icons for icon-only buttons (e.g. the date rows on the
// Scoreboard and Pairing pages).

function ButtonIcon({ children }) {
  return (
    <svg
      width="20"
      height="20"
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
