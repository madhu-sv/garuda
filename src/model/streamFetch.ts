import { Agent, fetch as undiciFetch } from "undici";

/**
 * Longest wait for the next bytes of a response (0.14). Node's fetch closes a stream after 300 s
 * with no data (UND_ERR_BODY_TIMEOUT). A model that thinks for a long time before a long answer
 * sends nothing for longer than that, also with thinking summaries on: Fable reviews lost their
 * answers this way. The SDK's own timeout (10 minutes until the response starts) still applies.
 */
export const STREAM_IDLE_MS = 20 * 60_000;

/**
 * HTTP/1.1 only (0.19.0). undici 8 uses HTTP/2 when the server offers it, and the API does. The
 * idle limit above was built and checked on HTTP/1.1, where `bodyTimeout` is the wait for the next
 * bytes; HTTP/2 streams handle idle time in another way. Turn it on only after a check of long,
 * quiet streams.
 */
export const STREAM_ALLOW_H2 = false;

const dispatchers = new Map<number, Agent>();

/** A fetch whose streams may be quiet for up to `idleMs` (one shared connection pool per value). */
export function streamFetch(idleMs: number = STREAM_IDLE_MS): typeof globalThis.fetch {
  let agent = dispatchers.get(idleMs);
  if (agent === undefined) {
    agent = new Agent({ bodyTimeout: idleMs, allowH2: STREAM_ALLOW_H2 });
    dispatchers.set(idleMs, agent);
  }
  const dispatcher = agent;
  return ((input: Parameters<typeof undiciFetch>[0], init?: Parameters<typeof undiciFetch>[1]) =>
    undiciFetch(input, { ...init, dispatcher })) as unknown as typeof globalThis.fetch;
}
