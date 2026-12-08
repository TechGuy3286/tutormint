// lib/storageRetryCore.ts — PR-29 Part C. Supabase Storage listing sometimes
// fails for a moment (a 5xx or a dropped connection), which made
// `npm run check:erased` fail with nothing wrong. A storage LIST is retried up
// to 3 times with backoff (0.5 s, 1 s, 2 s) before the error is passed on.
// Only an ERROR is retried: a list that succeeds and finds a file is a real
// leftover and is returned as it is, so the check still fails on it.
// Pure (no server-only), so the check script and the tests can use it.

export const STORAGE_LIST_RETRIES = 3
export const STORAGE_RETRY_BASE_MS = 500

type ListResult<T> = { data: T | null; error: { message: string } | null }

/** Run a storage list call; on an error result or a thrown error, try again up
 *  to `retries` more times, waiting base, 2×base, 4×base ms. The last failure
 *  is returned (an error result) or re-thrown (a thrown error) unchanged. */
export async function withStorageRetry<T>(
  call: () => PromiseLike<ListResult<T>>,
  opts: { retries?: number; baseMs?: number; sleep?: (ms: number) => Promise<void>; onRetry?: (attempt: number) => void } = {},
): Promise<ListResult<T>> {
  const retries = opts.retries ?? STORAGE_LIST_RETRIES
  const base = opts.baseMs ?? STORAGE_RETRY_BASE_MS
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  for (let attempt = 0; ; attempt++) {
    let res: ListResult<T> | null = null
    let thrown: unknown = null
    try {
      res = await call()
    } catch (e) {
      thrown = e
    }
    const failed = thrown !== null || !!res?.error
    if (!failed) return res as ListResult<T>
    if (attempt >= retries) {
      if (thrown !== null) throw thrown
      return res as ListResult<T>
    }
    opts.onRetry?.(attempt + 1)
    await sleep(base * 2 ** attempt)
  }
}
