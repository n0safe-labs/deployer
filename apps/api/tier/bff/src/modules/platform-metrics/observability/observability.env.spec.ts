import { describe, expect, it } from 'vitest'

import {
    MIN_SAMPLE_INTERVAL_MS,
    OBSERVABILITY_ENV_DEFAULTS,
    parseObservabilityEnv,
} from './observability.env'

describe('parseObservabilityEnv', () => {
    it('uses the documented defaults when nothing is set', () => {
        expect(parseObservabilityEnv({})).toEqual({
            traceQueryUrl: null,
            sampleIntervalMs: OBSERVABILITY_ENV_DEFAULTS.sampleIntervalMs,
            rawRetentionHours: OBSERVABILITY_ENV_DEFAULTS.rawRetentionHours,
            rollupBucketSeconds: OBSERVABILITY_ENV_DEFAULTS.rollupBucketSeconds,
            rollupRetentionDays: OBSERVABILITY_ENV_DEFAULTS.rollupRetentionDays,
            traceTimeoutMs: OBSERVABILITY_ENV_DEFAULTS.traceTimeoutMs,
        })
    })

    it('strips every trailing slash from the trace URL', () => {
        expect(
            parseObservabilityEnv({
                OBSERVABILITY_TRACE_QUERY_URL: ' http://tempo:3200/// ',
            }).traceQueryUrl
        ).toBe('http://tempo:3200')
        expect(
            parseObservabilityEnv({
                OBSERVABILITY_TRACE_QUERY_URL: '   ',
            }).traceQueryUrl
        ).toBeNull()
    })

    it('clamps the sample interval to the minimum', () => {
        expect(
            parseObservabilityEnv({
                OBSERVABILITY_SAMPLE_INTERVAL_MS: '100',
            }).sampleIntervalMs
        ).toBe(MIN_SAMPLE_INTERVAL_MS)
        expect(
            parseObservabilityEnv({
                OBSERVABILITY_SAMPLE_INTERVAL_MS: '60000',
            }).sampleIntervalMs
        ).toBe(60_000)
    })

    it('treats a malformed number as absent', () => {
        const env = parseObservabilityEnv({
            OBSERVABILITY_RAW_RETENTION_HOURS: 'two days',
            OBSERVABILITY_ROLLUP_BUCKET_SECONDS: '',
            OBSERVABILITY_ROLLUP_RETENTION_DAYS: 'NaN',
            OBSERVABILITY_TRACE_TIMEOUT_MS: '-4',
        })
        expect(env.rawRetentionHours).toBe(
            OBSERVABILITY_ENV_DEFAULTS.rawRetentionHours
        )
        expect(env.rollupBucketSeconds).toBe(
            OBSERVABILITY_ENV_DEFAULTS.rollupBucketSeconds
        )
        expect(env.rollupRetentionDays).toBe(
            OBSERVABILITY_ENV_DEFAULTS.rollupRetentionDays
        )
        expect(env.traceTimeoutMs).toBe(1)
    })
})
