import { describe, expect, it } from 'vitest'

import type { StatusCheckLastProbe } from '@deployer/fleet-contracts/modules/status-checks/contracts'

import {
    certificateFromSample,
    certificateState,
    probeOutcome,
    retentionCutoff,
    statusCheckReasons,
    statusCheckServiceState,
    statusCheckSweepBudgetMs,
    STATUS_CHECK_PROBE_CONCURRENCY,
    STATUS_CHECK_PROBE_TIMEOUT_MS,
    STATUS_CHECK_RESOLVE_TIMEOUT_MS,
    uptimeWindow,
    uptimeWindowStart,
    CERTIFICATE_EXPIRING_WINDOW_MS,
    MIN_UPTIME_SAMPLES,
    STATUS_CHECK_RETENTION_MS,
    STATUS_CHECK_STALE_AFTER_MS,
    UNKNOWN_CERTIFICATE,
} from './status-checks.model'

const NOW = new Date('2026-12-08T12:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000

const last = (
    over: Partial<StatusCheckLastProbe> = {}
): StatusCheckLastProbe => ({
    observedAt: NOW.toISOString(),
    outcome: 'up',
    latencyMs: 42,
    statusCode: 200,
    error: null,
    ...over,
})

describe('probe outcome classification', () => {
    it('treats 2xx and 3xx as up, and everything else as down', () => {
        expect(probeOutcome(200)).toBe('up')
        expect(probeOutcome(204)).toBe('up')
        expect(probeOutcome(302)).toBe('up')
        expect(probeOutcome(399)).toBe('up')
        expect(probeOutcome(404)).toBe('down')
        expect(probeOutcome(500)).toBe('down')
        expect(probeOutcome(null)).toBe('down')
    })
})

describe('uptime arithmetic', () => {
    it('is unknown below the minimum sample count, not 0% or 100%', () => {
        for (let total = 0; total < MIN_UPTIME_SAMPLES; total += 1) {
            expect(uptimeWindow(total, total)).toEqual({
                percentage: null,
                samples: total,
                state: 'unknown',
            })
        }
    })

    it('is a rounded percentage once there are enough samples', () => {
        expect(uptimeWindow(9, 10)).toEqual({
            percentage: 90,
            samples: 10,
            state: 'known',
        })
        expect(uptimeWindow(2, 3)).toEqual({
            percentage: 66.67,
            samples: 3,
            state: 'known',
        })
        expect(uptimeWindow(3, 3).percentage).toBe(100)
    })

    it('computes each window start inclusively', () => {
        expect(uptimeWindowStart(NOW, 'day').toISOString()).toBe(
            new Date(NOW.getTime() - DAY).toISOString()
        )
        expect(uptimeWindowStart(NOW, 'week').toISOString()).toBe(
            new Date(NOW.getTime() - 7 * DAY).toISOString()
        )
        expect(uptimeWindowStart(NOW, 'month').toISOString()).toBe(
            new Date(NOW.getTime() - 30 * DAY).toISOString()
        )
    })
})

describe('certificate expiry arithmetic', () => {
    it('reads valid, expiring, expired and unknown at the boundaries', () => {
        expect(certificateState(new Date(NOW.getTime() + 60 * DAY), NOW)).toBe(
            'valid'
        )
        expect(
            certificateState(
                new Date(NOW.getTime() + CERTIFICATE_EXPIRING_WINDOW_MS + 1),
                NOW
            )
        ).toBe('valid')
        expect(
            certificateState(
                new Date(NOW.getTime() + CERTIFICATE_EXPIRING_WINDOW_MS),
                NOW
            )
        ).toBe('expiring')
        expect(certificateState(new Date(NOW.getTime() + 1), NOW)).toBe(
            'expiring'
        )
        expect(certificateState(new Date(NOW.getTime()), NOW)).toBe('expired')
        expect(certificateState(new Date(NOW.getTime() - 1), NOW)).toBe(
            'expired'
        )
        expect(certificateState(null, NOW)).toBe('unknown')
    })

    it('recomputes the state from the stored expiry, so the line is crossed without a probe', () => {
        const observedAt = new Date(NOW.getTime() - 20 * DAY)
        const sample = {
            observedAt,
            certIssuer: 'Example CA',
            certExpiresAt: new Date(NOW.getTime() + 3 * DAY),
        }
        const before = certificateFromSample(sample, NOW)
        expect(before.state).toBe('expiring')
        expect(before.expiresAt).toBe(sample.certExpiresAt.toISOString())
        expect(before.checkedAt).toBe(observedAt.toISOString())

        const after = certificateFromSample(
            sample,
            new Date(NOW.getTime() + 4 * DAY)
        )
        expect(after.state).toBe('expired')
    })
})

describe('service state', () => {
    const base = {
        enabled: true,
        availability: 'available' as const,
        last: last(),
        lastObservedAt: NOW,
        certificate: { ...UNKNOWN_CERTIFICATE },
        now: NOW,
    }

    it('is not checked when the switch is off or no target exists', () => {
        expect(statusCheckServiceState({ ...base, enabled: false })).toBe(
            'not-checked'
        )
        expect(
            statusCheckServiceState({ ...base, availability: 'no-route' })
        ).toBe('not-checked')
        expect(statusCheckServiceState({ ...base, last: null })).toBe(
            'not-checked'
        )
    })

    it('does not paint an old green dot as operational', () => {
        expect(
            statusCheckServiceState({
                ...base,
                lastObservedAt: new Date(
                    NOW.getTime() - STATUS_CHECK_STALE_AFTER_MS - 1
                ),
            })
        ).toBe('not-checked')
    })

    it('is degraded by a failed probe or by a certificate at the warning line', () => {
        expect(
            statusCheckServiceState({
                ...base,
                last: last({ outcome: 'down', statusCode: 503 }),
            })
        ).toBe('degraded')
        expect(
            statusCheckServiceState({
                ...base,
                certificate: {
                    state: 'expiring',
                    issuer: null,
                    expiresAt: new Date(NOW.getTime() + DAY).toISOString(),
                    checkedAt: NOW.toISOString(),
                },
            })
        ).toBe('degraded')
    })

    it('is operational only with a fresh successful probe and no certificate warning', () => {
        expect(statusCheckServiceState(base)).toBe('operational')
    })
})

describe('reasons', () => {
    it('names the switch, the missing route, the failed probe and the certificate plainly', () => {
        expect(
            statusCheckReasons({
                enabled: false,
                availability: 'no-route',
                availabilityReason: null,
                last: null,
                lastObservedAt: null,
                certificate: UNKNOWN_CERTIFICATE,
                now: NOW,
            })
        ).toEqual(['Synthetic checks are off for this service.'])

        const reasons = statusCheckReasons({
            enabled: true,
            availability: 'available',
            availabilityReason: null,
            last: last({ outcome: 'down', error: 'Connection refused' }),
            lastObservedAt: NOW,
            certificate: {
                state: 'expired',
                issuer: null,
                expiresAt: new Date(NOW.getTime() - DAY).toISOString(),
                checkedAt: NOW.toISOString(),
            },
            now: NOW,
        })
        expect(reasons).toContain('Connection refused')
        expect(reasons).toContain('The TLS certificate has expired.')
    })
})

describe('retention', () => {
    it('keeps exactly the last 30 days', () => {
        expect(retentionCutoff(NOW).toISOString()).toBe(
            new Date(NOW.getTime() - STATUS_CHECK_RETENTION_MS).toISOString()
        )
    })
})

describe('sweep budget', () => {
    it('covers resolution and two probe timeouts per wave at the configured concurrency', () => {
        const oneWave =
            STATUS_CHECK_RESOLVE_TIMEOUT_MS +
            2 * STATUS_CHECK_PROBE_TIMEOUT_MS +
            1_000
        expect(statusCheckSweepBudgetMs(1)).toBe(oneWave)
        expect(
            statusCheckSweepBudgetMs(STATUS_CHECK_PROBE_CONCURRENCY + 1)
        ).toBe(oneWave * 2)
    })

    it('never returns a zero budget for an empty fleet', () => {
        expect(statusCheckSweepBudgetMs(0)).toBeGreaterThan(0)
    })
})
