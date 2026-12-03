// One cached read per source, shared by every concurrent caller.
//
// Stale-while-revalidate: once an entry exists it is served immediately and refreshed in the
// background, so dashboard polls never pile up on a slow CLI run. `forceFresh` awaits a read.
//
// `clear()` bumps a generation counter. A read that started before the clear finishes after it, and
// without the counter it would write its pre-clear value back into the cache (and drop the newer
// in-flight read). The generation makes those late results no-ops.

export type CachedSource<T> = ((now?: number, forceFresh?: boolean) => Promise<T>) & { clear: () => void }

export function createCachedSource<T>(collect: () => Promise<T>, ttl: number): CachedSource<T> {
  let entry: { value: T; expires: number } | undefined
  let inflight: { generation: number; promise: Promise<T> } | undefined
  let generation = 0

  const refresh = (): Promise<T> => {
    if (inflight && inflight.generation === generation) return inflight.promise
    const started = generation
    const promise = collect()
      .then((value) => {
        if (started === generation) entry = { value, expires: Date.now() + ttl }
        return value
      })
      .finally(() => {
        if (inflight?.promise === promise) inflight = undefined
      })
    inflight = { generation: started, promise }
    return promise
  }

  const get = (now = Date.now(), forceFresh = false): Promise<T> => {
    if (entry && entry.expires > now && !forceFresh) return Promise.resolve(entry.value)
    if (entry && !forceFresh) {
      void refresh().catch(() => {})
      return Promise.resolve(entry.value)
    }
    return refresh()
  }

  return Object.assign(get, {
    clear: () => {
      generation += 1
      entry = undefined
      inflight = undefined
    },
  })
}
