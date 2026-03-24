import { describe, it, expect, vi } from 'vitest'
import { safe } from '../index'

// Helpers
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))
const asyncOk = async (val: any) => { await delay(1); return val }
const asyncFail = async (msg: string) => { await delay(1); throw new Error(msg) }

describe('safe', () => {

  describe('async', () => {
    it('returns [null, value] on success', async () => {
      const [err, result] = await safe(asyncOk(42))

      expect(err).toBeNull()
      expect(result).toBe(42)
    })

    it('returns [error, null] on failure', async () => {
      const [err, result] = await safe(asyncFail('boom'))

      expect(err).toBeInstanceOf(Error)
      expect(err!.message).toBe('boom')
      expect(result).toBeNull()
    })

    it('handles non-Error throws', async () => {
      const [err] = await safe(Promise.reject('string error'))

      expect(err).toBeInstanceOf(Error)
      expect(err!.message).toBe('string error')
    })

    it('handles rejected promises', async () => {
      const [err] = await safe(Promise.reject(new Error('rejected')))

      expect(err).toBeInstanceOf(Error)
      expect(err!.message).toBe('rejected')
    })

    it('works with fetch-like promises', async () => {
      const fakeApi = () => Promise.resolve({ id: 1, name: 'John' })

      const [err, user] = await safe(fakeApi())

      expect(err).toBeNull()
      expect(user).toEqual({ id: 1, name: 'John' })
    })
  })

  describe('safe.sync', () => {
    it('returns [null, value] on success', () => {
      const [err, result] = safe.sync(() => JSON.parse('{"a":1}'))

      expect(err).toBeNull()
      expect(result).toEqual({ a: 1 })
    })

    it('returns [error, null] on failure', () => {
      const [err, result] = safe.sync(() => JSON.parse('invalid'))

      expect(err).toBeInstanceOf(Error)
      expect(result).toBeNull()
    })

    it('works with any sync operation', () => {
      const [err, result] = safe.sync(() => {
        const map = new Map()
        map.set('key', 'value')
        return map.get('key')
      })

      expect(err).toBeNull()
      expect(result).toBe('value')
    })

    it('catches thrown strings', () => {
      const [err] = safe.sync(() => { throw 'oops' })

      expect(err).toBeInstanceOf(Error)
      expect(err!.message).toBe('oops')
    })
  })

  describe('safe.pipe', () => {
    it('chains successful operations', async () => {
      const [err, result] = await safe.pipe(
        () => Promise.resolve(1),
        (n) => Promise.resolve(n + 1),
        (n) => Promise.resolve(n * 10),
      )

      expect(err).toBeNull()
      expect(result).toBe(20)
    })

    it('stops at first error', async () => {
      const third = vi.fn()

      const [err, result] = await safe.pipe(
        () => Promise.resolve(1),
        () => Promise.reject(new Error('step 2 failed')),
        third,
      )

      expect(err).toBeInstanceOf(Error)
      expect(err!.message).toBe('step 2 failed')
      expect(result).toBeNull()
      expect(third).not.toHaveBeenCalled()
    })

    it('works with sync functions', async () => {
      const [err, result] = await safe.pipe(
        () => 5,
        (n) => n * 2,
        (n) => n + 1,
      )

      expect(err).toBeNull()
      expect(result).toBe(11)
    })

    it('works with mixed sync/async', async () => {
      const [err, result] = await safe.pipe(
        () => 5,
        (n) => Promise.resolve(n * 2),
        (n) => n + 1,
      )

      expect(err).toBeNull()
      expect(result).toBe(11)
    })
  })

  describe('safe.all', () => {
    it('resolves all promises', async () => {
      const [err, results] = await safe.all([
        Promise.resolve(1),
        Promise.resolve('two'),
        Promise.resolve(true),
      ])

      expect(err).toBeNull()
      expect(results).toEqual([1, 'two', true])
    })

    it('catches first rejection', async () => {
      const [err, results] = await safe.all([
        Promise.resolve(1),
        Promise.reject(new Error('fail')),
        Promise.resolve(3),
      ])

      expect(err).toBeInstanceOf(Error)
      expect(err!.message).toBe('fail')
      expect(results).toBeNull()
    })
  })

  describe('safe.race', () => {
    it('returns fastest result', async () => {
      const [err, result] = await safe.race([
        new Promise((r) => setTimeout(() => r('slow'), 100)),
        new Promise((r) => setTimeout(() => r('fast'), 10)),
      ])

      expect(err).toBeNull()
      expect(result).toBe('fast')
    })

    it('catches fastest rejection', async () => {
      const [err] = await safe.race([
        new Promise((_, r) => setTimeout(() => r(new Error('fast fail')), 10)),
        new Promise((r) => setTimeout(() => r('slow ok'), 100)),
      ])

      expect(err).toBeInstanceOf(Error)
      expect(err!.message).toBe('fast fail')
    })
  })

  describe('safe.retry', () => {
    it('returns on first success', async () => {
      const fn = vi.fn().mockResolvedValue('ok')

      const [err, result] = await safe.retry(fn, { attempts: 3 })

      expect(err).toBeNull()
      expect(result).toBe('ok')
      expect(fn).toHaveBeenCalledTimes(1)
    })

    it('retries on failure', async () => {
      const fn = vi.fn()
        .mockRejectedValueOnce(new Error('fail 1'))
        .mockRejectedValueOnce(new Error('fail 2'))
        .mockResolvedValue('ok')

      const [err, result] = await safe.retry(fn, { attempts: 3 })

      expect(err).toBeNull()
      expect(result).toBe('ok')
      expect(fn).toHaveBeenCalledTimes(3)
    })

    it('returns error after all attempts fail', async () => {
      const fn = vi.fn().mockRejectedValue(new Error('always fails'))

      const [err, result] = await safe.retry(fn, { attempts: 3 })

      expect(err).toBeInstanceOf(Error)
      expect(err!.message).toBe('always fails')
      expect(result).toBeNull()
      expect(fn).toHaveBeenCalledTimes(3)
    })

    it('calls onRetry callback', async () => {
      const onRetry = vi.fn()
      const fn = vi.fn()
        .mockRejectedValueOnce(new Error('fail'))
        .mockResolvedValue('ok')

      await safe.retry(fn, { attempts: 3, onRetry })

      expect(onRetry).toHaveBeenCalledTimes(1)
      expect(onRetry).toHaveBeenCalledWith(expect.any(Error), 1)
    })

    it('waits with delay between retries', async () => {
      const fn = vi.fn()
        .mockRejectedValueOnce(new Error('fail'))
        .mockResolvedValue('ok')

      const start = Date.now()
      await safe.retry(fn, { attempts: 2, delay: 50 })
      const elapsed = Date.now() - start

      expect(elapsed).toBeGreaterThanOrEqual(40)
    })

    it('uses exponential backoff', async () => {
      const fn = vi.fn()
        .mockRejectedValueOnce(new Error('1'))
        .mockRejectedValueOnce(new Error('2'))
        .mockResolvedValue('ok')

      const start = Date.now()
      await safe.retry(fn, { attempts: 3, delay: 50, backoff: true })
      const elapsed = Date.now() - start

      // delay: 50ms (attempt 1) + 100ms (attempt 2) = 150ms
      expect(elapsed).toBeGreaterThanOrEqual(130)
    })
  })

  describe('safe.wrap', () => {
    it('wraps sync function', () => {
      const safeJsonParse = safe.wrap((raw: string) => JSON.parse(raw))

      const [err, data] = safeJsonParse('{"a":1}')
      expect(err).toBeNull()
      expect(data).toEqual({ a: 1 })

      const [err2, data2] = safeJsonParse('invalid')
      expect(err2).toBeInstanceOf(Error)
      expect(data2).toBeNull()
    })

    it('wraps async function', async () => {
      const safeFetch = safe.wrap(async (url: string) => {
        if (url === 'bad') throw new Error('not found')
        return { status: 200 }
      })

      const [err, res] = await safeFetch('good')
      expect(err).toBeNull()
      expect(res).toEqual({ status: 200 })

      const [err2, res2] = await safeFetch('bad')
      expect(err2).toBeInstanceOf(Error)
      expect(res2).toBeNull()
    })

    it('preserves function arguments', () => {
      const safeAdd = safe.wrap((a: number, b: number) => {
        if (b === 0) throw new Error('no zero')
        return a + b
      })

      const [err, result] = safeAdd(2, 3)
      expect(err).toBeNull()
      expect(result).toBe(5)

      const [err2] = safeAdd(2, 0)
      expect(err2).toBeInstanceOf(Error)
    })
  })

  describe('typescript narrowing', () => {
    it('narrows types correctly after check', async () => {
      const [err, value] = await safe(Promise.resolve(42))

      if (err) {
        // TypeScript knows: err is Error, value is null
        const message: string = err.message
        expect(message).toBeDefined()
        return
      }

      // TypeScript knows: err is null, value is number
      const num: number = value
      expect(num).toBe(42)
    })
  })
})