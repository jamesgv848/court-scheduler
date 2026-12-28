// A pair's game scores for the day, in game order, own score first.
// Blue = won (solid), red = lost (outlined). The outline vs fill keeps the two
// apart for red/green colour blindness too. A game with no recorded score shows
// just "W" or "L".
const MAX_SHOWN = 6;

export default function PairGameScores({ games }) {
  const shown = games.slice(0, MAX_SHOWN);
  const more = games.length - shown.length;
  return (
    <div className="pg-scores" role="list" aria-label="Game scores">
      {shown.map((g, i) => (
        <span
          key={i}
          role="listitem"
          className={`pg-chip ${g.won ? "is-win" : "is-loss"}`}
          aria-label={
            g.own != null
              ? `${g.won ? "Won" : "Lost"} ${g.own} to ${g.opp}`
              : g.won
                ? "Won"
                : "Lost"
          }
        >
          {g.own != null ? `${g.own}-${g.opp}` : g.won ? "W" : "L"}
        </span>
      ))}
      {more > 0 && <span className="pg-more">+{more}</span>}
    </div>
  );
}
