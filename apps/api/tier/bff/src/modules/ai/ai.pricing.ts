/**
 * The only place a USD amount is derived from tokens.
 *
 * ── WHY NULL, NOT ZERO ─────────────────────────────────────────────────────
 * A missing token count or a missing price means "this deployment cannot tell
 * you what the request cost". Returning 0 would be a measurement the platform
 * never made, and a ledger that reports $0.00 for unknown usage is worse than
 * one that says "unknown". The LEDGER keeps the same rule; this function is
 * what makes it true.
 *
 * ── WHY THE PRICE IS PER MILLION ─────────────────────────────────────────
 * Both hosted providers price per million tokens in their own documentation.
 * Keeping the multiplication here means an operator sets the number they see
 * on the provider's price page, with no third place to convert.
 *
 * ── WHY ROUND TO SIX DECIMALS ───────────────────────────────────────────
 * `numeric(14,6)` is the storage column. Rounding here makes the value the
 * ledger stores and the value the API returns identical, so a client summing
 * the ledger and reading the summary cannot disagree with the database.
 */

/** The six decimals the `cost_usd` column stores. */
const COST_SCALE = 1_000_000

/** One million: the denominator both providers quote a price against. */
const PRICE_DENOMINATOR = 1_000_000

export type AiCostInput = {
    /** Provider-reported prompt tokens; null when it reported no usage. */
    readonly promptTokens: number | null
    /** Provider-reported completion tokens; null when it reported no usage. */
    readonly completionTokens: number | null
    /** USD per 1M input tokens; null when no price is configured. */
    readonly inputPer1mUsd: number | null
    /** USD per 1M output tokens; null when no price is configured. */
    readonly outputPer1mUsd: number | null
}

/**
 * The cost of one request, or null when either side is unknown.
 *
 * Zero tokens with a configured price is an honest zero: the provider said it
 * used none, and the price exists. That is different from "usage unknown".
 */
export function estimateAiCostUsd(input: AiCostInput): number | null {
    if (
        input.promptTokens === null ||
        input.completionTokens === null ||
        input.inputPer1mUsd === null ||
        input.outputPer1mUsd === null
    ) {
        return null
    }

    const raw =
        (input.promptTokens / PRICE_DENOMINATOR) * input.inputPer1mUsd +
        (input.completionTokens / PRICE_DENOMINATOR) * input.outputPer1mUsd

    return Math.round(raw * COST_SCALE) / COST_SCALE
}

/** True when both halves of a price are configured. */
export function hasAiPrice(
    inputPer1mUsd: number | null,
    outputPer1mUsd: number | null
): boolean {
    return inputPer1mUsd !== null && outputPer1mUsd !== null
}
