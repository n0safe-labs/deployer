import { describe, expect, it } from 'vitest'

import { estimateAiCostUsd, hasAiPrice } from './ai.pricing'

describe('AI cost estimation', () => {
    it('multiplies each half by its own per-million price', () => {
        // 1M input at $3 and 1M output at $15.
        expect(
            estimateAiCostUsd({
                promptTokens: 1_000_000,
                completionTokens: 1_000_000,
                inputPer1mUsd: 3,
                outputPer1mUsd: 15,
            })
        ).toBe(18)
    })

    it('rounds to the six decimals the ledger stores', () => {
        expect(
            estimateAiCostUsd({
                promptTokens: 1_000,
                completionTokens: 500,
                inputPer1mUsd: 2.5,
                outputPer1mUsd: 10,
            })
        ).toBe(0.0075)
    })

    it('returns null when a token count is unknown', () => {
        expect(
            estimateAiCostUsd({
                promptTokens: null,
                completionTokens: 10,
                inputPer1mUsd: 3,
                outputPer1mUsd: 15,
            })
        ).toBeNull()
        expect(
            estimateAiCostUsd({
                promptTokens: 10,
                completionTokens: null,
                inputPer1mUsd: 3,
                outputPer1mUsd: 15,
            })
        ).toBeNull()
    })

    it('returns null when no price is configured', () => {
        expect(
            estimateAiCostUsd({
                promptTokens: 10,
                completionTokens: 10,
                inputPer1mUsd: null,
                outputPer1mUsd: 15,
            })
        ).toBeNull()
    })

    it('keeps a measured zero: no tokens with a price is $0, not unknown', () => {
        expect(
            estimateAiCostUsd({
                promptTokens: 0,
                completionTokens: 0,
                inputPer1mUsd: 3,
                outputPer1mUsd: 15,
            })
        ).toBe(0)
    })

    it('reports whether a full price exists', () => {
        expect(hasAiPrice(3, 15)).toBe(true)
        expect(hasAiPrice(3, null)).toBe(false)
        expect(hasAiPrice(null, null)).toBe(false)
    })
})
