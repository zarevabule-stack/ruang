import { describe, expect, it } from 'vitest'
import { createReadLimiter } from './read-limiter.js'

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('read limiter', () => {
  it('never runs more than the cap at once', async () => {
    const limiter = createReadLimiter(3)
    let running = 0
    let peak = 0
    const task = async () => {
      running += 1
      peak = Math.max(peak, running)
      await tick()
      await tick()
      running -= 1
    }
    await Promise.all(Array.from({ length: 12 }, () => limiter.run(task)))
    expect(peak).toBe(3)
    expect(limiter.active()).toBe(0)
  })

  it('keeps the cap when a fresh caller competes with a woken waiter', async () => {
    // The bug this guards: release() decremented the counter and woke a waiter, a new caller took
    // the free slot before the waiter resumed, and the waiter then incremented past the cap.
    const limiter = createReadLimiter(1)
    let running = 0
    let peak = 0
    const task = async () => {
      running += 1
      peak = Math.max(peak, running)
      await tick()
      running -= 1
    }
    const queued = [limiter.run(task), limiter.run(task), limiter.run(task)]
    await tick()
    const fresh = [limiter.run(task), limiter.run(task)]
    await Promise.all([...queued, ...fresh])
    expect(peak).toBe(1)
    expect(limiter.active()).toBe(0)
  })

  it('runs every queued task and frees the slot when one throws', async () => {
    const limiter = createReadLimiter(2)
    const done: number[] = []
    const results = await Promise.allSettled([
      limiter.run(async () => { throw new Error('boom') }),
      limiter.run(async () => { await tick(); done.push(1) }),
      limiter.run(async () => { await tick(); done.push(2) }),
      limiter.run(async () => { await tick(); done.push(3) }),
    ])
    expect(results[0].status).toBe('rejected')
    expect(done.sort()).toEqual([1, 2, 3])
    expect(limiter.active()).toBe(0)
  })

  it('rejects a cap that could never let a read through', () => {
    expect(() => createReadLimiter(0)).toThrow(/positive integer/)
    expect(() => createReadLimiter(1.5)).toThrow(/positive integer/)
  })
})
