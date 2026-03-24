/**
 * Result tuple: [error, null] or [null, value]
 * Inspired by Go's error handling pattern
 */
export type Result<T> = [Error, null] | [null, T]

/**
 * Wraps an async function — never throws, always returns [err, result]
 *
 * @example
 * ```ts
 * const [err, user] = await safe(db.findUser(id))
 * if (err) return handleError(err)
 * console.log(user.name)
 * ```
 */
export async function safe<T>(promise: Promise<T>): Promise<Result<T>> {
  try {
    const result = await promise
    return [null, result]
  } catch (err) {
    return [toError(err), null]
  }
}

/**
 * Wraps a sync function — never throws, always returns [err, result]
 *
 * @example
 * ```ts
 * const [err, data] = safe.sync(() => JSON.parse(rawJson))
 * if (err) return handleError(err)
 * console.log(data)
 * ```
 */
safe.sync = function safeSync<T>(fn: () => T): Result<T> {
  try {
    const result = fn()
    return [null, result]
  } catch (err) {
    return [toError(err), null]
  }
}

/**
 * Chains multiple async operations — stops at the first error
 *
 * @example
 * ```ts
 * const [err, result] = await safe.pipe(
 *   () => db.findUser(id),
 *   (user) => api.getPosts(user.id),
 *   (posts) => cache.set(id, posts),
 * )
 * if (err) return handleError(err)
 * ```
 */
safe.pipe = async function safePipe<T>(
  ...fns: [() => Promise<any> | any, ...((prev: any) => Promise<any> | any)[]]
): Promise<Result<T>> {
  try {
    let result: any

    for (let i = 0; i < fns.length; i++) {
      result = i === 0
        ? await (fns[i] as () => any)()
        : await (fns[i] as (prev: any) => any)(result)
    }

    return [null, result as T]
  } catch (err) {
    return [toError(err), null]
  }
}

/**
 * Wraps ALL promises — like Promise.all but returns [err, results]
 *
 * @example
 * ```ts
 * const [err, results] = await safe.all([
 *   db.findUser(1),
 *   db.findUser(2),
 *   db.findUser(3),
 * ])
 * if (err) return handleError(err)
 * const [user1, user2, user3] = results
 * ```
 */
safe.all = async function safeAll<T extends readonly unknown[]>(
  promises: readonly [...{ [K in keyof T]: Promise<T[K]> }]
): Promise<Result<T>> {
  try {
    const results = await Promise.all(promises)
    return [null, results as unknown as T]
  } catch (err) {
    return [toError(err), null]
  }
}

/**
 * Races promises — returns first to resolve/reject as [err, result]
 *
 * @example
 * ```ts
 * const [err, fastest] = await safe.race([
 *   fetch('https://api1.com/data'),
 *   fetch('https://api2.com/data'),
 * ])
 * ```
 */
safe.race = async function safeRace<T>(
  promises: Promise<T>[]
): Promise<Result<T>> {
  try {
    const result = await Promise.race(promises)
    return [null, result]
  } catch (err) {
    return [toError(err), null]
  }
}

/**
 * Retries an async function N times with optional delay
 *
 * @example
 * ```ts
 * const [err, data] = await safe.retry(
 *   () => fetch('https://api.com/data'),
 *   { attempts: 3, delay: 1000 }
 * )
 * ```
 */
safe.retry = async function safeRetry<T>(
  fn: () => Promise<T>,
  options: {
    attempts?: number
    delay?: number
    backoff?: boolean
    onRetry?: (err: Error, attempt: number) => void
  } = {}
): Promise<Result<T>> {
  const {
    attempts = 3,
    delay = 0,
    backoff = false,
    onRetry,
  } = options

  let lastError: Error = new Error('retry failed')

  for (let i = 1; i <= attempts; i++) {
    try {
      const result = await fn()
      return [null, result]
    } catch (err) {
      lastError = toError(err)

      if (i < attempts) {
        onRetry?.(lastError, i)

        if (delay > 0) {
          const wait = backoff ? delay * Math.pow(2, i - 1) : delay
          await sleep(wait)
        }
      }
    }
  }

  return [lastError, null]
}

/**
 * Wraps a function to always return Result tuple
 *
 * @example
 * ```ts
 * const safeParseJson = safe.wrap((raw: string) => JSON.parse(raw))
 *
 * const [err, data] = safeParseJson('{"a":1}')
 * const [err2, data2] = safeParseJson('invalid')
 * ```
 */
safe.wrap = function safeWrap<A extends any[], R>(
  fn: (...args: A) => R
): (...args: A) => R extends Promise<infer T> ? Promise<Result<T>> : Result<R> {
  return ((...args: A) => {
    try {
      const result = fn(...args)

      if (result instanceof Promise) {
        return result
          .then((val) => [null, val] as Result<any>)
          .catch((err) => [toError(err), null] as Result<any>)
      }

      return [null, result]
    } catch (err) {
      return [toError(err), null]
    }
  }) as any
}

/**
 * Converts unknown error to Error instance
 */
function toError(err: unknown): Error {
  if (err instanceof Error) return err
  if (typeof err === 'string') return new Error(err)
  return new Error(String(err))
}

/**
 * Simple sleep helper
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export default safe