/**
 * Counts the same sends of one invocation, so that a message which the code
 * sends twice on purpose goes out twice, and a repeat of the invocation finds
 * each of them again. A send that failed gives its place back: when the code
 * tries it again, that is the same send.
 */
export class RepeatableSendCount {
  private readonly taken = new Map<string, Set<number>>();

  /** The first free place among the sends that are alike, from 1. */
  take(alike: string): number {
    const places = this.taken.get(alike) ?? new Set<number>();
    this.taken.set(alike, places);
    let place = 1;
    while (places.has(place)) {
      place += 1;
    }
    places.add(place);
    return place;
  }

  giveBack(alike: string, place: number): void {
    this.taken.get(alike)?.delete(place);
  }
}
