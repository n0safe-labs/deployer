import { describe, expect, it } from 'vitest'

import type {
    NotificationRouteChannelReadiness,
    NotificationRouteDigest,
    NotificationRouteDigestFlushResult,
    NotificationRouteDigestFlusherStatus,
} from '@deployer/bff-contracts/modules/notifications'

import {
    ackWords,
    digestClaimWords,
    digestCopy,
    digestFlushOutcome,
    digestFlusherFreshness,
    digestFlusherFreshnessWords,
    digestRows,
    digestStatusWords,
    flusherBacklogWords,
    flusherCountsWords,
    flusherIntervalWords,
    flusherLeaseWords,
    readinessSummary,
    scopeWords,
    severitiesForFloor,
    severityFloorFrom,
    severityWords,
    windowWords,
} from './model'

const NOW = '2026-12-15T12:00:00.000Z'

const readiness = (
    overrides: Partial<NotificationRouteChannelReadiness> = {}
): NotificationRouteChannelReadiness => ({
    channelId: 'channel-1',
    kind: 'slack',
    configured: true,
    status: 'ready',
    missing: [],
    reason: null,
    ...overrides,
})

const flusher = (
    overrides: Partial<NotificationRouteDigestFlusherStatus> = {}
): NotificationRouteDigestFlusherStatus => ({
    running: false,
    leaseOwner: null,
    leaseExpiresAt: null,
    intervalSeconds: 60,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastSuccessAt: null,
    lastError: null,
    dueCount: 0,
    pendingCount: 0,
    counts: {
        claimed: 0,
        flushed: 0,
        failed: 0,
        notConfigured: 0,
        suppressed: 0,
    },
    generatedAt: NOW,
    ...overrides,
})

const digest = (
    overrides: Partial<NotificationRouteDigest> = {}
): NotificationRouteDigest => ({
    id: 'digest-1',
    routeId: 'route-1',
    routeName: 'Production pages',
    eventId: 'event-1',
    deliveryEventId: 'delivery-1',
    eventType: 'deployment.failed',
    severity: 'critical',
    title: 'Deployment failed',
    body: 'Deployment failed for api',
    resourceKey: 'service:api',
    projectId: null,
    link: null,
    channelIds: ['channel-1'],
    channels: [readiness()],
    occurredAt: '2026-12-15T11:00:00.000Z',
    dueAt: '2026-12-15T11:15:00.000Z',
    status: 'pending',
    attempts: 0,
    lastError: null,
    deliveredAt: null,
    due: false,
    claimOwner: null,
    claimExpiresAt: null,
    ...overrides,
})

const flushEntry = (
    overrides: Partial<
        NotificationRouteDigestFlushResult['results'][number]
    > = {}
): NotificationRouteDigestFlushResult['results'][number] => ({
    digestId: 'digest-1',
    routeId: 'route-1',
    eventId: 'event-1',
    deliveryEventId: 'delivery-1',
    status: 'flushed',
    channels: [],
    ...overrides,
})

const flushResult = (
    overrides: Partial<NotificationRouteDigestFlushResult> = {}
): NotificationRouteDigestFlushResult => ({
    results: [],
    flushedCount: 0,
    failedCount: 0,
    notConfiguredCount: 0,
    suppressedCount: 0,
    generatedAt: NOW,
    ...overrides,
})

describe('the routing screen model', () => {
    it('names a scope without inventing a target', () => {
        expect(
            scopeWords({
                scope: 'platform',
                projectId: null,
                serviceId: null,
                environmentId: null,
            })
        ).toBe('Platform')
        expect(
            scopeWords({
                scope: 'service',
                projectId: null,
                serviceId: 'service-1',
                environmentId: null,
            })
        ).toBe('Service service-1')
        expect(
            scopeWords({
                scope: 'environment',
                projectId: null,
                serviceId: null,
                environmentId: 'env-1',
            })
        ).toBe('Environment env-1')
    })

    it('names the stored floor and never rounds a custom set up', () => {
        expect(severityWords(['critical'])).toBe('Critical only')
        expect(severityWords(['warning', 'critical'])).toBe('Warning and above')
        expect(severityWords(['info', 'warning', 'critical'])).toBe(
            'Info and above'
        )
        expect(severityWords(['critical', 'resolved'])).toBe(
            'Critical only + recovery'
        )
        expect(severityWords(['info', 'critical'])).toBe(
            'Custom: Critical, Info'
        )
        expect(severityWords(['resolved'])).toBe('Recovery only')
        expect(severityWords([])).toBe('No severity')
    })

    it('maps a stored set to its floor and back', () => {
        expect(severityFloorFrom(['warning', 'critical'])).toBe('warning')
        expect(severityFloorFrom(['info', 'warning', 'critical'])).toBe('info')
        expect(severityFloorFrom(['critical'])).toBe('critical')
        expect(severityFloorFrom(['info', 'critical'])).toBe('info')
        expect(severitiesForFloor('warning')).toEqual(['warning', 'critical'])
        expect(severitiesForFloor('critical')).toEqual(['critical'])
    })

    it('summarizes readiness without claiming a missing channel is ready', () => {
        expect(
            readinessSummary([
                readiness(),
                readiness({
                    channelId: 'channel-2',
                    configured: false,
                    status: 'not_configured',
                    missing: ['an access token'],
                    reason: 'Not configured: add an access token.',
                }),
            ])
        ).toEqual({ ready: 1, needsSetup: 1, words: '1 ready, 1 needs setup' })

        expect(
            readinessSummary([
                readiness({
                    configured: false,
                    status: 'not_configured',
                }),
            ])
        ).toEqual({ ready: 0, needsSetup: 1, words: '0 ready, 1 needs setup' })

        expect(readinessSummary([readiness()])).toEqual({
            ready: 1,
            needsSetup: 0,
            words: '1 ready',
        })
        expect(readinessSummary([])).toEqual({
            ready: 0,
            needsSetup: 0,
            words: 'No channel',
        })
    })

    it('words a deadline from the computed overdue fact', () => {
        expect(ackWords({ overdue: true, overdueByMinutes: 12 })).toBe(
            '12 min late'
        )
        expect(ackWords({ overdue: true, overdueByMinutes: null })).toBe(
            '1 min late'
        )
        expect(ackWords({ overdue: false, overdueByMinutes: null })).toBe(
            'On track'
        )
    })

    it('labels a digest status as a word and a tone', () => {
        expect(digestStatusWords('pending')).toEqual({
            word: 'Waiting',
            tone: 'idle',
        })
        expect(digestStatusWords('flushed')).toEqual({
            word: 'Sent',
            tone: 'live',
        })
        expect(digestStatusWords('failed')).toEqual({
            word: 'Failed',
            tone: 'fault',
        })
        expect(digestStatusWords('not_configured')).toEqual({
            word: 'Needs setup',
            tone: 'idle',
        })
        expect(digestStatusWords('suppressed')).toEqual({
            word: 'Suppressed',
            tone: 'idle',
        })
    })

    it('says immediate for a zero window and hours for a long one', () => {
        expect(windowWords(0)).toBe('Immediate')
        expect(windowWords(15)).toBe('15 min')
        expect(windowWords(60)).toBe('1 h')
    })
})

describe('the digest flusher model', () => {
    it('derives freshness from last success, never from the lease alone', () => {
        expect(digestFlusherFreshness(flusher())).toBe('never_ran')
        expect(
            digestFlusherFreshness(
                flusher({
                    running: true,
                    leaseOwner: 'worker:1',
                    leaseExpiresAt: '2026-12-15T12:02:00.000Z',
                    lastStartedAt: '2026-12-15T11:59:00.000Z',
                })
            )
        ).toBe('never_succeeded')
        expect(
            digestFlusherFreshness(
                flusher({
                    running: true,
                    leaseOwner: 'worker:1',
                    leaseExpiresAt: '2026-12-15T12:02:00.000Z',
                    lastSuccessAt: '2026-12-15T11:59:30.000Z',
                    lastFinishedAt: '2026-12-15T11:59:31.000Z',
                })
            )
        ).toBe('healthy')
        expect(
            digestFlusherFreshness(
                flusher({
                    lastSuccessAt: '2026-12-15T11:57:00.000Z',
                    lastFinishedAt: '2026-12-15T11:59:00.000Z',
                })
            )
        ).toBe('stale')
        expect(
            digestFlusherFreshness(
                flusher({
                    lastSuccessAt: '2026-12-15T11:59:30.000Z',
                    lastError: 'store is down',
                })
            )
        ).toBe('error')
    })

    it('words freshness honestly and never paints a fault green', () => {
        expect(digestFlusherFreshnessWords('healthy')).toMatchObject({
            word: 'Healthy',
            tone: 'live',
        })
        expect(digestFlusherFreshnessWords('stale')).toMatchObject({
            word: 'Stale',
            tone: 'fault',
        })
        expect(digestFlusherFreshnessWords('error')).toMatchObject({
            word: 'Error',
            tone: 'fault',
        })
        expect(digestFlusherFreshnessWords('never_ran')).toMatchObject({
            word: 'Never ran',
            tone: 'idle',
        })
        expect(digestFlusherFreshnessWords('never_succeeded')).toMatchObject({
            word: 'Never succeeded',
            tone: 'idle',
        })
    })

    it('words lease, interval, backlog and counts', () => {
        expect(flusherLeaseWords({ running: true })).toEqual({
            word: 'Running',
            tone: 'motion',
        })
        expect(flusherLeaseWords({ running: false })).toEqual({
            word: 'Not running',
            tone: 'idle',
        })
        expect(flusherIntervalWords(60)).toBe('60 s')
        expect(flusherBacklogWords(3, 5)).toBe('3 due · 5 pending')
        expect(
            flusherCountsWords({
                claimed: 5,
                flushed: 3,
                failed: 1,
                notConfigured: 2,
                suppressed: 4,
            })
        ).toBe(
            '5 claimed · 3 flushed · 1 failed · 2 not configured · 4 suppressed'
        )
    })

    it('describes background flushing and manual parity without timer copy', () => {
        expect(digestCopy.panel.description).toContain('background worker')
        expect(digestCopy.panel.description).toContain('claim leases')
        expect(digestCopy.panel.description).toContain('ledger')
        expect(digestCopy.panel.description).toContain('Flush due')
        expect(digestCopy.flusher.note).toContain('not success')
    })
})

describe('the digest table model', () => {
    it('shows in-flight, expired and absent claim states', () => {
        expect(digestClaimWords(digest(), NOW)).toEqual({
            word: 'No claim',
            tone: 'idle',
        })
        expect(
            digestClaimWords(
                digest({
                    claimOwner: 'manual:user:1',
                    claimExpiresAt: '2026-12-15T12:05:00.000Z',
                }),
                NOW
            )
        ).toEqual({ word: 'In flight', tone: 'motion' })
        expect(
            digestClaimWords(
                digest({
                    claimOwner: 'worker:1',
                    claimExpiresAt: '2026-12-15T11:55:00.000Z',
                }),
                NOW
            )
        ).toEqual({ word: 'Lease expired', tone: 'fault' })
        expect(
            digestClaimWords(digest({ claimOwner: 'worker:1' }), NOW)
        ).toEqual({ word: 'Claimed', tone: 'idle' })
    })

    it('merges recent terminal rows and retryable queued rows without duplicates', () => {
        const recent = digest({ id: 'recent-flushed', status: 'flushed' })
        const queued = digest({ id: 'queued', status: 'pending' })
        const extra = digest({ id: 'extra-queued', status: 'failed' })
        expect(
            digestRows({
                recentDigests: [recent, queued],
                digests: [queued, extra],
            }).map((row) => row.id)
        ).toEqual(['recent-flushed', 'queued', 'extra-queued'])
    })

    it('reports typed manual flush outcomes without calling needs-setup a success', () => {
        expect(digestFlushOutcome(flushResult())).toEqual({ kind: 'none' })
        expect(
            digestFlushOutcome(
                flushResult({
                    results: [
                        flushEntry(),
                        flushEntry({ digestId: 'digest-2' }),
                    ],
                    flushedCount: 2,
                })
            )
        ).toEqual({ kind: 'success', detail: '2 sent' })
        expect(
            digestFlushOutcome(
                flushResult({
                    results: [flushEntry({ status: 'suppressed' })],
                    suppressedCount: 1,
                })
            )
        ).toEqual({ kind: 'success', detail: '1 suppressed' })
        expect(
            digestFlushOutcome(
                flushResult({
                    results: [
                        flushEntry(),
                        flushEntry({ digestId: 'digest-2', status: 'failed' }),
                        flushEntry({
                            digestId: 'digest-3',
                            status: 'not_configured',
                        }),
                    ],
                    flushedCount: 1,
                    failedCount: 1,
                    notConfiguredCount: 1,
                })
            )
        ).toEqual({
            kind: 'failure',
            detail: '1 sent, 1 failed, 1 needs setup',
        })
    })
})
