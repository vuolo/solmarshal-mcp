import type { Deps } from "./deps.js";

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Sleep through the injected clock so tests never wait on real backoff. */
export function sleepFor(deps: Deps, ms: number): Promise<void> {
  return (deps.sleep ?? realSleep)(ms);
}

/** Short exponential backoff: 400ms, 1.2s, 3.6s. */
export function backoffMs(attempt: number): number {
  return Math.min(4000, 400 * 3 ** Math.max(0, attempt - 1));
}

/** True for HTTP statuses that are worth another try. A 400 or 404 is a real answer, so it is not retried. */
export function retryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}
