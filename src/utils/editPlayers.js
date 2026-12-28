// Pure helpers for the Edit players dialog.
// A game has four slots: 0,1 = first pair, 2,3 = second pair.
// Two slots of the same pair can be in either order, and the two pairs can be
// on either side, so only *which* players are teamed together counts as a change.

export const pairOf = (slot) => (slot < 2 ? 0 : 1);
const pairIds = (ids, p) => ids.slice(p * 2, p * 2 + 2);

// Picking a player already in another slot swaps the two slots, so the game
// always keeps four different players. Anyone else just replaces the slot.
export function applyPick(players, slot, pickedId) {
  const next = [...players];
  const from = next.indexOf(pickedId);
  if (from === slot) return next;
  if (from !== -1) next[from] = next[slot];
  next[slot] = pickedId;
  return next;
}

// The same two teams, whichever side (top / bottom) each one is on.
function sameTeams(orig, cur) {
  const key = (ids, p) => [...pairIds(ids, p)].sort().join("|");
  const a = [key(orig, 0), key(orig, 1)].sort().join("#");
  const b = [key(cur, 0), key(cur, 1)].sort().join("#");
  return a === b;
}

// For every slot: the player it held before if it now holds someone who was
// not in that pair, otherwise null (unchanged).
export function slotWas(orig, cur) {
  const was = [null, null, null, null];
  if (sameTeams(orig, cur)) return was; // same game, only sides or order differ
  [0, 1].forEach((p) => {
    const before = pairIds(orig, p);
    const after = pairIds(cur, p);
    const left = before.filter((id) => !after.includes(id));
    let k = 0;
    [p * 2, p * 2 + 1].forEach((slot) => {
      if (!before.includes(cur[slot])) was[slot] = left[k++] ?? null;
    });
  });
  return was;
}

export function hasChanges(orig, cur) {
  return slotWas(orig, cur).some(Boolean);
}

// Short human lines describing the net change, e.g.
// ["Bikram and James swapped", "Anikethan out, Hanumant in"].
export function summarize(orig, cur, nameOf) {
  const was = slotWas(orig, cur);
  const slots = [0, 1, 2, 3].filter((i) => was[i]);
  const used = new Set();
  const lines = [];
  for (const i of slots) {
    if (used.has(i)) continue;
    const j = slots.find(
      (k) =>
        k !== i &&
        !used.has(k) &&
        pairOf(k) !== pairOf(i) &&
        was[i] === cur[k] &&
        was[k] === cur[i],
    );
    if (j !== undefined) {
      used.add(i);
      used.add(j);
      lines.push(`${nameOf(was[i])} and ${nameOf(was[j])} swapped`);
    }
  }
  for (const i of slots) {
    if (used.has(i)) continue;
    lines.push(
      orig.includes(cur[i])
        ? `${nameOf(cur[i])} took ${nameOf(was[i])}'s place`
        : `${nameOf(was[i])} out, ${nameOf(cur[i])} in`,
    );
  }
  return lines;
}
