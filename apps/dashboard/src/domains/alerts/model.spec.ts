import { describe, expect, it } from 'vitest'

import {
    availability,
    checkResult,
    countFirings,
    describeCondition,
    evaluateThreshold,
    formatCountdown,
    formatMinutes,
    formatSpan,
    formatStatusRange,
    formatUptime,
    groupIncidents,
    isValidSlug,
    parseHeaders,
    parseStatusRange,
    rollupStatus,
    silenceCovers,
    slugify,
    statusFromIncidents,
    sustainedBreach,
    uptimeCellLabel,
    uptimePercent,
    uptimeTone,
    worstStatus,
    type StatusPost,
} from './model'

describe('describeCondition', () => {
    it('says a level rule in words', () => {
        expect(
            describeCondition({ metric: 'cpu', operator: 'above', threshold: 85, durationMinutes: 5 })
        ).toBe('CPU above 85% for 5 minutes')
        expect(
            describeCondition({
                metric: 'p95_latency',
                operator: 'above',
                threshold: 800,
                durationMinutes: 60,
            })
        ).toBe('p95 latency above 800 ms for 1 hour')
    })

    it('says state and event rules without a number', () => {
        expect(
            describeCondition({
                metric: 'health_check_failing',
                operator: 'above',
                threshold: 0,
                durationMinutes: 3,
            })
        ).toBe('Health check failing for 3 minutes')
        expect(
            describeCondition({
                metric: 'release_failed',
                operator: 'above',
                threshold: 0,
                durationMinutes: 0,
            })
        ).toBe('A release fails')
    })

    it('says a certificate rule in days', () => {
        expect(
            describeCondition({
                metric: 'certificate_expiring',
                operator: 'below',
                threshold: 14,
                durationMinutes: 0,
            })
        ).toBe('A certificate has fewer than 14 days left')
    })
})

describe('formatMinutes', () => {
    it('uses hours only when exact', () => {
        expect(formatMinutes(1)).toBe('1 minute')
        expect(formatMinutes(120)).toBe('2 hours')
        expect(formatMinutes(90)).toBe('90 minutes')
    })
})

describe('thresholds', () => {
    it('compares strictly', () => {
        expect(evaluateThreshold('above', 85, 85)).toBe(false)
        expect(evaluateThreshold('above', 86, 85)).toBe(true)
        expect(evaluateThreshold('below', 13, 14)).toBe(true)
    })

    it('needs the whole window to breach', () => {
        expect(sustainedBreach([10, 90, 91, 92], 'above', 85, 3)).toBe(true)
        expect(sustainedBreach([90, 10, 91, 92], 'above', 85, 3)).toBe(false)
        expect(sustainedBreach([91], 'above', 85, 3)).toBe(false)
    })

    it('counts one firing per sustained breach', () => {
        const values = [90, 91, 92, 93, 10, 90, 91, 92, 10]
        expect(countFirings(values, 'above', 85, 3)).toBe(2)
        expect(countFirings(values, 'above', 85, 5)).toBe(0)
    })
})

describe('uptime', () => {
    it('treats a day without checks as unknown, not 100', () => {
        expect(availability({ checks: 0, failed: 0 })).toBeNull()
        expect(uptimeTone(null)).toBe('none')
    })

    it('maps availability to a tone', () => {
        expect(uptimeTone(100)).toBe('full')
        expect(uptimeTone(99.5)).toBe('minor')
        expect(uptimeTone(97)).toBe('degraded')
        expect(uptimeTone(80)).toBe('down')
    })

    it('weights a window by checks', () => {
        expect(
            uptimePercent([
                { checks: 100, failed: 0 },
                { checks: 300, failed: 4 },
            ])
        ).toBeCloseTo(99, 5)
        expect(uptimePercent([])).toBeNull()
    })

    it('never rounds a failure up to 100%', () => {
        expect(formatUptime(99.996)).toBe('99.99%')
        expect(formatUptime(100)).toBe('100%')
        expect(formatUptime(null)).toBe('—')
    })

    it('writes the cell text', () => {
        expect(uptimeCellLabel({ date: '2026-11-02', checks: 0, failed: 0 })).toBe(
            'Nov 2: no checks ran'
        )
        expect(uptimeCellLabel({ date: '2026-11-02', checks: 1000, failed: 1 })).toBe(
            'Nov 2: 99.90% available, 1 failed check'
        )
    })
})

describe('checks', () => {
    it('parses expected status ranges', () => {
        expect(parseStatusRange('200-299')).toEqual({ min: 200, max: 299 })
        expect(parseStatusRange('204')).toEqual({ min: 204, max: 204 })
        expect(parseStatusRange('299-200')).toBeNull()
        expect(parseStatusRange('ok')).toBeNull()
        expect(formatStatusRange({ min: 200, max: 299 })).toBe('200 to 299')
    })

    it('judges a probe', () => {
        const expected = { min: 200, max: 299 }
        expect(checkResult({ statusCode: 200, latencyMs: 80, timeoutMs: 5000, expected })).toBe('pass')
        expect(checkResult({ statusCode: 503, latencyMs: 80, timeoutMs: 5000, expected })).toBe('fail')
        expect(checkResult({ statusCode: null, latencyMs: 5000, timeoutMs: 5000, expected })).toBe(
            'timeout'
        )
        expect(checkResult({ statusCode: null, latencyMs: 20, timeoutMs: 5000, expected })).toBe('fail')
        expect(
            checkResult({ statusCode: null, latencyMs: 20, timeoutMs: 5000, expected, connected: true })
        ).toBe('pass')
    })

    it('parses header lines and names the bad one', () => {
        expect(parseHeaders('Authorization: Bearer x\n\nAccept: text/html').headers).toHaveLength(2)
        expect(parseHeaders('Accept: text/html\nnope').error).toBe(
            'Line 2 should look like Name: value'
        )
    })
})

describe('silences', () => {
    it('words the countdown', () => {
        expect(formatCountdown(0)).toBe('Ended')
        expect(formatCountdown(30_000)).toBe('1 minute left')
        expect(formatCountdown(42 * 60_000)).toBe('42 minutes left')
        expect(formatCountdown((3 * 60 + 12) * 60_000)).toBe('3 h 12 min left')
        expect(formatCountdown(52 * 3_600_000)).toBe('2 d 4 h left')
    })

    it('covers a service or everything', () => {
        const one = { kind: 'service', projectId: 'p', serviceId: 's', label: 'api' } as const
        expect(silenceCovers({ kind: 'all' }, one)).toBe(true)
        expect(silenceCovers(one, one)).toBe(true)
        expect(silenceCovers(one, { kind: 'all' })).toBe(false)
    })

    it('words a span', () => {
        expect(formatSpan('2026-11-01T10:00:00Z', null)).toBe('Ongoing')
        expect(formatSpan('2026-11-01T10:00:00Z', '2026-11-01T11:05:00Z')).toBe('1 h 5 min')
    })
})

describe('status page', () => {
    it('takes the worst status', () => {
        expect(worstStatus([])).toBe('operational')
        expect(worstStatus(['operational', 'degraded', 'partial_outage'])).toBe('partial_outage')
        expect(rollupStatus(['operational']).headline).toBe('All systems operational')
    })

    const post = (
        id: string,
        incidentId: string,
        status: StatusPost['status'],
        at: string,
        serviceIds: string[] = ['a']
    ): StatusPost => ({ id, incidentId, title: 'Slow API', status, message: 'm', serviceIds, at })

    it('groups updates and uses the newest status', () => {
        const incidents = groupIncidents([
            post('1', 'i1', 'investigating', '2026-11-01T10:00:00Z'),
            post('2', 'i1', 'monitoring', '2026-11-01T11:00:00Z'),
        ])
        expect(incidents).toHaveLength(1)
        expect(incidents[0]?.status).toBe('monitoring')
        expect(incidents[0]?.updates[0]?.id).toBe('2')
        expect(statusFromIncidents('a', incidents)).toBe('degraded')
        expect(statusFromIncidents('b', incidents)).toBe('operational')
    })

    it('ignores resolved incidents', () => {
        const incidents = groupIncidents([post('1', 'i1', 'resolved', '2026-11-01T10:00:00Z')])
        expect(statusFromIncidents('a', incidents)).toBe('operational')
    })

    it('makes slugs', () => {
        expect(slugify('  Acme Cloud, Status! ')).toBe('acme-cloud-status')
        expect(isValidSlug('acme-status')).toBe(true)
        expect(isValidSlug('-acme')).toBe(false)
        expect(isValidSlug('')).toBe(false)
    })
})
