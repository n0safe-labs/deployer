/**
 * The wall-clock budget for a CHANNEL TEST send, and the order every layer above
 * it must respect.
 *
 * A test is synchronous from the operator's point of view: the "Send test" button
 * waits for the delivery row, so every outer layer has a deadline of its own. The
 * innermost one must win every race, or the answer arrives after the proxy has
 * already given up and the ledger row is never written:
 *
 *     8 s   adapter budget        (CHANNEL_TEST_BUDGET_MS)
 *     9 s   dispatcher backstop   (budget + CHANNEL_TEST_OVERRUN_MS)
 *    10 s   dashboard `/api` proxy abort (`apps/dashboard/src/lib/api-proxy.ts`)
 *    15 s   tier service deadline
 *    30 s   edge / client timeout
 *
 * The adapter (HTTP retry loop or SMTP phases) answers within 8 s; the dispatcher
 * stops waiting 1 s later and records the failed attempt itself. The 10 s proxy
 * therefore always receives an answer and the ledger row survives the reload.
 */
export const CHANNEL_TEST_BUDGET_MS = 8_000

/** The dispatcher's own deadline: it stops waiting for an adapter that overran. */
export const CHANNEL_TEST_OVERRUN_MS = 1_000

/**
 * A test proves reachability once. Retrying is the outbox's job, not the button's,
 * and a retry would multiply the time the operator waits by the attempt count.
 */
export const CHANNEL_TEST_MAX_ATTEMPTS = 1
