/** Node.js runs a timer with a longer delay at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** Calls back at a time in epoch milliseconds, and at once when that has passed. Answers what cancels the call. */
export function runAt(time: number, callback: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watch = (): void => {
    const wait = time - Date.now();
    if (wait <= 0) {
      callback();
      return;
    }
    timer = setTimeout(watch, Math.min(wait, LONGEST_TIMER_MS));
  };
  watch();
  return () => clearTimeout(timer);
}
