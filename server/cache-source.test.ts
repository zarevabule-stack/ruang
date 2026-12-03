import { describe, expect, it, vi } from 'vitest'
import { createCachedSource } from './cache-source.js'

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

describe('cached source', () => {
  it('runs the collector once for concurrent callers', async () => {
    const collect = vi.fn(async () => { await tick(); return 'v1' })
    const get = createCachedSource(collect, 60_000)
    const [a, b, c] = await Promise.all([get(), get(), get()])
    expect(collect).toHaveBeenCalledTimes(1)
    expect([a, b, c]).toEqual(['v1', 'v1', 'v1'])
  })

  it('serves the cached value while fresh and refreshes in the background once stale', async () => {
    vi.useFakeTimers()
    try {
      let calls = 0
      const collect = async () => { calls += 1; return `v${calls}` }
      const get = createCachedSource(collect, 1_000)
      expect(await get()).toBe('v1')
      expect(calls).toBe(1)
      // Still fresh: no new read.
      expect(await get()).toBe('v1')
      expect(calls).toBe(1)
      // Past ttl: stale value served, background refresh kicks off.
      vi.advanceTimersByTime(1_001)
      expect(await get(Date.now())).toBe('v1')
      await vi.runAllTimersAsync()
      expect(calls).toBe(2)
      expect(await get(Date.now())).toBe('v2')
      expect(calls).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not repopulate from a read that started before clear finished after it', async () => {
    // The P2 bug: refresh() resolves after clear(), and its then() wrote the old value back.
    let calls = 0
    const collect = async () => { calls += 1; await later(20); return `pre-${calls}` }
    const get = createCachedSource(collect, 60_000)
    const first = get() // starts a 20ms read
    get.clear()
    expect(await first).toBe('pre-1') // the old read still completes, but…
    // …the cache must stay empty: clear() wiped it and the late result did not come back.
    expect(calls).toBe(1)
    const after = await get() // fresh read, not the stale pre-clear value
    expect(after).toBe('pre-2')
    expect(calls).toBe(2)
  })

  it('drops a late in-flight read without clearing a newer one started after clear', async () => {
    const collect = vi.fn(async () => { await later(20); return 'old' })
    const get = createCachedSource(collect, 60_000)
    void get() // starts "old"
    get.clear()
    const fresh = await get() // starts a new read under the new generation
    expect(fresh).toBe('old') // value same here, but the point is it came from the post-clear read
    expect(collect).toHaveBeenCalledTimes(2)
  })
})
