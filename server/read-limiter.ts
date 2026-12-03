// Bounds how many expensive reads run at once. Hermes CLI reads are heavy (a Python start plus
// skills on every call), so a page that fans out to a dozen of them would make every one slower.
//
// The counter is checked in a loop: a slot can be taken by a fresh caller in the same tick that a
// waiter is woken, so a waiter must re-check instead of assuming the slot it was woken for is free.
// Without the loop the counter overshoots the cap (three workers plus one fresh caller = four).

export interface ReadLimiter {
  /** Run `task` once a slot is free, and give the slot back even if it throws. */
  run<T>(task: () => Promise<T>): Promise<T>
  /** Slots currently in use, for tests and diagnostics. */
  active(): number
}

export function createReadLimiter(maxConcurrent: number): ReadLimiter {
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) throw new Error('maxConcurrent must be a positive integer')
  let active = 0
  const waiters: Array<() => void> = []

  const acquire = async (): Promise<void> => {
    while (active >= maxConcurrent) await new Promise<void>((resolve) => waiters.push(resolve))
    active += 1
  }
  const release = (): void => {
    if (active > 0) active -= 1
    // One release frees one slot, so wake exactly one waiter; it re-checks before taking the slot.
    waiters.shift()?.()
  }

  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      await acquire()
      try {
        return await task()
      } finally {
        release()
      }
    },
    active: () => active,
  }
}
