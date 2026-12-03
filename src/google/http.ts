export class GoogleApiError extends Error {
  constructor(readonly status: number, message: string, readonly retryAfterMs?: number) { super(message); }
}

export interface RetryOptions { attempts?: number; baseDelayMs?: number; signal?: AbortSignal; sleep?: (ms: number) => Promise<void> }

export async function fetchGoogle(url: string, init: RequestInit = {}, options: RetryOptions = {}) {
  const attempts = options.attempts ?? 4;
  const base = options.baseDelayMs ?? 350;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { ...init, signal: options.signal ?? init.signal });
    if (response.ok) return response;
    const retryable = response.status === 429 || response.status >= 500;
    const retryHeader = Number(response.headers.get('retry-after'));
    const retryAfterMs = Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader * 1000 : undefined;
    if (!retryable || attempt >= attempts - 1) {
      let detail = '';
      try { detail = (await response.json() as { error?: { message?: string } }).error?.message ?? ''; } catch { /* no JSON */ }
      throw new GoogleApiError(response.status, detail || `Google API 請求失敗（${response.status}）。`, retryAfterMs);
    }
    const jitter = Math.floor(Math.random() * 100);
    await sleep(retryAfterMs ?? base * (2 ** attempt) + jitter);
    options.signal?.throwIfAborted();
  }
}
