// Old games only record card IDs. Consume those records once per copy when
// loading an old snapshot; new games also record the exact spent slot.
export function starterSlotStates(deck, slots, used = [], sealed = []) {
  if (Array.isArray(slots) && slots.length >= deck.length && deck.length > 0) {
    return deck.map((_, index) => slots[index] || 'locked');
  }
  const played = [...used];
  const blocked = [...sealed];
  return deck.map(id => {
    const playedIndex = played.indexOf(id);
    if (playedIndex >= 0) {
      played.splice(playedIndex, 1);
      return 'played';
    }
    const sealedIndex = blocked.indexOf(id);
    if (sealedIndex >= 0) {
      blocked.splice(sealedIndex, 1);
      return 'sealed';
    }
    return 'ready';
  });
}
