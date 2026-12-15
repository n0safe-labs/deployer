import { describe, expect, it } from 'vitest'

import {
    METRIC_RAW_RETENTION_ENV,
    METRIC_ROLLUP_RETENTION_ENV,
    metricRetentionCutoff,
    resolveMetricRetention,
} from './metric-retention'

const NOW = new Date('2026-12-09T12:00:00.000Z')
const HOUR_MS = 60 * 60 * 1_000
const DAY_MS = 24 * HOUR_MS

describe('the metric retention resolver', () => {
    it('lets stored policy rows win over the environment', () => {
        const resolved = resolveMetricRetention({
            samplePolicy: {
                enabled: true,
                retentionDays: 365,
                retentionHours: 12,
            },
            rollupPolicy: {
                enabled: true,
                retentionDays: 90,
                retentionHours: null,
            },
            env: {
                [METRIC_RAW_RETENTION_ENV]: '240',
                [METRIC_ROLLUP_RETENTION_ENV]: '365',
            },
        })
        expect(resolved.raw).toMatchObject({
            scope: 'metric_samples',
            unit: 'hours',
            enabled: true,
            value: 12,
            source: 'policy',
            usable: true,
            configurationError: null,
        })
        expect(resolved.rollup).toMatchObject({
            scope: 'metric_rollups',
            unit: 'days',
            enabled: true,
            value: 90,
            source: 'policy',
            usable: true,
            configurationError: null,
        })
        expect(resolved.configurationError).toBeNull()
        expect(metricRetentionCutoff(resolved.raw, NOW)).toEqual(
            new Date(NOW.getTime() - 12 * HOUR_MS)
        )
        expect(metricRetentionCutoff(resolved.rollup, NOW)).toEqual(
            new Date(NOW.getTime() - 90 * DAY_MS)
        )
    })

    it('uses hours when present and falls back to days*24 otherwise', () => {
        const fromHours = resolveMetricRetention({
            samplePolicy: {
                enabled: true,
                retentionDays: 30,
                retentionHours: 6,
            },
            rollupPolicy: null,
            env: {},
        })
        expect(fromHours.raw.value).toBe(6)
        expect(fromHours.raw.source).toBe('policy')

        const fromDays = resolveMetricRetention({
            samplePolicy: {
                enabled: true,
                retentionDays: 3,
                retentionHours: null,
            },
            rollupPolicy: null,
            env: {},
        })
        expect(fromDays.raw.value).toBe(72)
    })

    it('parks a disabled policy without treating it as an error', () => {
        const resolved = resolveMetricRetention({
            samplePolicy: {
                enabled: false,
                retentionDays: 2,
                retentionHours: 6,
            },
            rollupPolicy: { enabled: false, retentionDays: 30 },
            env: { [METRIC_RAW_RETENTION_ENV]: '99' },
        })
        expect(resolved.raw.enabled).toBe(false)
        expect(resolved.raw.value).toBe(6)
        expect(resolved.raw.source).toBe('policy')
        expect(resolved.raw.configurationError).toBeNull()
        expect(resolved.rollup.enabled).toBe(false)
        expect(resolved.configurationError).toBeNull()
    })

    it('reports an invalid stored row and keeps the safe default fallback', () => {
        const resolved = resolveMetricRetention({
            samplePolicy: {
                enabled: true,
                retentionDays: 2,
                retentionHours: 999,
            },
            rollupPolicy: {
                enabled: true,
                retentionDays: 0,
                retentionHours: null,
            },
            env: {
                [METRIC_RAW_RETENTION_ENV]: '12',
                [METRIC_ROLLUP_RETENTION_ENV]: '10',
            },
        })
        expect(resolved.raw).toMatchObject({
            value: 48,
            source: 'policy',
            usable: false,
        })
        expect(resolved.raw.configurationError).toContain(
            'retention_policies.metric_samples'
        )
        expect(resolved.raw.configurationError).toContain('retention_hours')
        expect(resolved.rollup).toMatchObject({
            value: 30,
            source: 'policy',
            usable: false,
        })
        expect(resolved.rollup.configurationError).toContain(
            'retention_policies.metric_rollups'
        )
        expect(resolved.configurationError).toBe(
            resolved.raw.configurationError
        )
    })

    it('rejects stray retentionHours on metric_rollups as a configuration error', () => {
        const resolved = resolveMetricRetention({
            samplePolicy: null,
            rollupPolicy: {
                enabled: true,
                retentionDays: 30,
                retentionHours: 4,
            },
            env: {},
        })
        expect(resolved.rollup.usable).toBe(false)
        expect(resolved.rollup.configurationError).toContain(
            'only supported for metric_samples'
        )
    })

    it('falls back to environment, then defaults, only when no row exists', () => {
        const fromEnv = resolveMetricRetention({
            samplePolicy: null,
            rollupPolicy: null,
            env: {
                [METRIC_RAW_RETENTION_ENV]: '36',
                [METRIC_ROLLUP_RETENTION_ENV]: '45',
            },
        })
        expect(fromEnv.raw).toMatchObject({
            value: 36,
            source: 'environment',
            enabled: true,
        })
        expect(fromEnv.rollup).toMatchObject({
            value: 45,
            source: 'environment',
            enabled: true,
        })

        const defaults = resolveMetricRetention({
            samplePolicy: null,
            rollupPolicy: null,
            env: {},
        })
        expect(defaults.raw).toMatchObject({ value: 48, source: 'default' })
        expect(defaults.rollup).toMatchObject({ value: 30, source: 'default' })
        expect(defaults.configurationError).toBeNull()
    })
})
