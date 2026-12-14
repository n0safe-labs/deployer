import { describe, expect, it } from 'vitest'

import type {
    DiagnosticBundle,
    DiagnosticHealthSection,
    DiagnosticSectionSummary,
} from '@deployer/bff-contracts/modules/diagnostics'

import {
    DIAGNOSTIC_TRIAGE_DISCLAIMER,
    deriveTriage,
    diagnosticBundleTitle,
    manifestFacts,
    normalizeErrorMessage,
    sectionCollectionLabel,
    sectionStatusLabel,
    summarizeSections,
    supportReferenceLabel,
    uploadResultSentence,
    uploadStateSentence,
    type DiagnosticTriage,
} from './model'

const CREATED_AT = '2026-12-13T10:00:00.000Z'

function sections(
    overrides: Partial<
        Record<
            DiagnosticSectionSummary['id'],
            Partial<DiagnosticSectionSummary>
        >
    > = {}
): DiagnosticSectionSummary[] {
    const ids: DiagnosticSectionSummary['id'][] = [
        'versions',
        'inventory',
        'recent-errors',
        'health',
        'config',
        'deployments',
        'activity',
    ]
    return ids.map((id) => ({
        id,
        status: 'collected' as const,
        reason: null,
        entries: 1,
        byteSize: 100,
        ...overrides[id],
    }))
}

function health(
    services: DiagnosticHealthSection['services']
): DiagnosticHealthSection {
    return {
        state: 'healthy',
        convergedAt: CREATED_AT,
        services,
        ingress: null,
        engine: null,
        mode: 'production',
        artifacts: [],
        generatedAt: CREATED_AT,
    }
}

/** A green bundle: every section collected, nothing down, nothing failed. */
function makeBundle(
    overrides: Partial<DiagnosticBundle> = {}
): DiagnosticBundle {
    const bundleSections = overrides.sections ?? sections()
    return {
        schemaVersion: 1,
        supportReference: 'SUP-TEST-001',
        createdAt: CREATED_AT,
        createdBy: 'user-1',
        createdByLabel: 'Ada',
        sections: bundleSections,
        manifest: {
            schemaVersion: 1,
            supportReference: 'SUP-TEST-001',
            createdAt: CREATED_AT,
            createdBy: 'user-1',
            files: [
                { path: 'manifest.json', byteSize: 120 },
                { path: 'health.json', byteSize: 300 },
            ],
            sections: bundleSections,
            totalBytes: 700,
        },
        versions: {
            service: 'bff',
            contractVersion: '1',
            buildVersion: 'test-build',
            protocolVersion: 1,
            nodeVersion: 'v22.0.0',
            startedAt: '2026-12-13T09:00:00.000Z',
            generatedAt: CREATED_AT,
        },
        inventory: { nodes: [], services: [], nodeCount: 0, serviceCount: 0 },
        recentErrors: { windowMinutes: 60, truncated: false, errors: [] },
        health: health([
            {
                name: 'api',
                healthy: true,
                required: true,
                url: 'https://api.example.test/health',
                latencyMs: 12,
            },
        ]),
        config: {
            entries: [
                {
                    key: 'API_URL',
                    value: 'https://api.example.test',
                    redacted: false,
                    source: 'env',
                },
            ],
            redactedCount: 0,
        },
        deployments: { deployments: [] },
        activity: { events: [] },
        upload: {
            destination: 'none',
            status: 'not_attempted',
            detail: null,
            attemptedAt: null,
        },
        ...overrides,
    }
}

describe('deriveTriage disclaimer', () => {
    it('carries the exact disclaimer constant into every triage', () => {
        const triage: DiagnosticTriage = deriveTriage(makeBundle())

        expect(DIAGNOSTIC_TRIAGE_DISCLAIMER).toBe(
            'Derived from this bundle — a starting point for triage, not a diagnosis.'
        )
        expect(triage.disclaimer).toBe(DIAGNOSTIC_TRIAGE_DISCLAIMER)
        expect(triage.generatedFrom).toEqual({
            supportReference: 'SUP-TEST-001',
            createdAt: CREATED_AT,
        })
    })
})

describe('deriveTriage down services', () => {
    it('reports only required unhealthy services, with reason and latency', () => {
        const triage = deriveTriage(
            makeBundle({
                health: health([
                    {
                        name: 'api',
                        healthy: false,
                        required: true,
                        url: 'https://api.example.test/health',
                        reason: 'connection refused',
                    },
                    {
                        name: 'worker',
                        healthy: true,
                        required: true,
                        url: 'https://worker.example.test/health',
                        latencyMs: 4,
                    },
                    {
                        name: 'cache',
                        healthy: false,
                        required: false,
                        url: 'https://cache.example.test/health',
                        reason: 'probe timed out',
                        latencyMs: 900,
                    },
                ]),
            })
        )

        expect(triage.downServices).toEqual([
            {
                name: 'api',
                required: true,
                reason: 'connection refused',
                latencyMs: null,
            },
        ])
        // The optional unhealthy service is a suggestion, never a down entry.
        expect(
            triage.suggestions.some((suggestion) =>
                suggestion.detail.includes('cache')
            )
        ).toBe(true)
        expect(
            triage.suggestions.some((suggestion) => suggestion.href === '/logs')
        ).toBe(true)
    })

    it('claims no down service when health was not collected', () => {
        const triage = deriveTriage(
            makeBundle({
                sections: sections({
                    health: {
                        status: 'unavailable',
                        reason: 'probe timed out',
                        entries: 0,
                        byteSize: 0,
                    },
                }),
                health: null,
            })
        )

        expect(triage.downServices).toEqual([])
        expect(triage.unknowns).toContainEqual({
            section: 'health',
            reason: 'probe timed out',
            message:
                'Health was not collected — which services are down is unknown from this bundle.',
        })
        expect(
            triage.suggestions.some(
                (suggestion) => suggestion.href === '/settings/diagnostics'
            )
        ).toBe(true)
    })
})

describe('deriveTriage repeated errors', () => {
    it('groups messages that differ only by ids, numbers and timestamps', () => {
        const triage = deriveTriage(
            makeBundle({
                recentErrors: {
                    windowMinutes: 60,
                    truncated: false,
                    errors: [
                        {
                            occurredAt: '2026-12-13T09:10:00.000Z',
                            level: 'error',
                            serviceId: 'svc-a',
                            serviceName: 'api',
                            containerName: 'api-1',
                            stream: 'stderr',
                            message:
                                'connect failed for deployment 550e8400-e29b-41d4-a716-446655440000 after 3 retries at 2026-12-13T09:10:00.000Z',
                        },
                        {
                            occurredAt: '2026-12-13T09:20:00.000Z',
                            level: 'error',
                            serviceId: 'svc-a',
                            serviceName: 'api',
                            containerName: 'api-2',
                            stream: 'stderr',
                            message:
                                'Connect failed for deployment 6ba7b810-9dad-11d1-80b4-00c04fd430c8 after 5 retries at 2026-12-13T09:20:00.000Z',
                        },
                        {
                            occurredAt: '2026-12-13T09:30:00.000Z',
                            level: 'error',
                            serviceId: 'svc-a',
                            serviceName: 'api',
                            containerName: 'api-1',
                            stream: 'stderr',
                            message:
                                'connect failed for deployment 123e4567-e89b-12d3-a456-426614174000 after 1 retries at 2026-12-13T09:30:00.000Z',
                        },
                        // Same words on a different service: a different group.
                        {
                            occurredAt: '2026-12-13T09:15:00.000Z',
                            level: 'error',
                            serviceId: 'svc-b',
                            serviceName: 'worker',
                            containerName: 'worker-1',
                            stream: 'stderr',
                            message:
                                'connect failed for deployment 123e4567-e89b-12d3-a456-426614174000 after 9 retries at 2026-12-13T09:15:00.000Z',
                        },
                        // A singleton never becomes a repeated error.
                        {
                            occurredAt: '2026-12-13T09:40:00.000Z',
                            level: 'error',
                            serviceId: 'svc-a',
                            serviceName: 'api',
                            containerName: 'api-1',
                            stream: 'stderr',
                            message: 'disk almost full on volume 7',
                        },
                    ],
                },
            })
        )

        expect(triage.repeatedErrors).toHaveLength(1)
        expect(triage.repeatedErrors[0]).toMatchObject({
            serviceName: 'api',
            count: 3,
            firstAt: '2026-12-13T09:10:00.000Z',
            lastAt: '2026-12-13T09:30:00.000Z',
        })
        // The example is the most recent original message, shown as collected.
        expect(triage.repeatedErrors[0]?.example).toContain('123e4567')
    })

    it('normalizes volatile fragments to #', () => {
        expect(
            normalizeErrorMessage(
                'Upstream 550E8400-E29B-41D4-A716-446655440000 returned 502 in 1234 ms'
            )
        ).toBe('upstream # returned # in # ms')
    })

    it('reports repeated errors as unknown when the section was not collected', () => {
        const triage = deriveTriage(
            makeBundle({
                sections: sections({
                    'recent-errors': {
                        status: 'skipped',
                        reason: 'error window not requested',
                        entries: 0,
                        byteSize: 0,
                    },
                }),
                recentErrors: null,
            })
        )

        expect(triage.repeatedErrors).toEqual([])
        expect(triage.unknowns).toContainEqual({
            section: 'recent-errors',
            reason: 'error window not requested',
            message:
                'Recent errors were not collected — repeated errors are unknown from this bundle.',
        })
    })
})

describe('deriveTriage recent changes', () => {
    it('merges deployments and activity newest-first, capped at ten', () => {
        const deployments = Array.from({ length: 8 }, (_entry, index) => ({
            id: `dep-${String(index)}`,
            serviceId: 'svc-a',
            environment: 'production',
            status: index === 7 ? 'failed' : 'succeeded',
            createdAt: `2026-12-13T0${String(index)}:00:00.000Z`,
            finishedAt: null,
        }))
        const events = Array.from({ length: 6 }, (_entry, index) => ({
            id: `evt-${String(index)}`,
            occurredAt: `2026-12-13T0${String(index + 2)}:30:00.000Z`,
            actorId: 'user-1',
            action: `service.${String(index)}`,
            resourceType: 'service',
            resourceId: 'svc-a',
        }))
        const triage = deriveTriage(
            makeBundle({
                deployments: { deployments },
                activity: { events },
            })
        )

        expect(triage.recentChanges).toHaveLength(10)
        const ats = triage.recentChanges.map((change) => change.at)
        expect(ats).toEqual([...ats].sort().reverse())
        expect(
            triage.recentChanges.some(
                (change) =>
                    change.kind === 'deployment' &&
                    change.label === 'Deployment failed' &&
                    change.detail === 'production · svc-a'
            )
        ).toBe(true)
        expect(
            triage.recentChanges.some(
                (change) =>
                    change.kind === 'activity' && change.label === 'service.5'
            )
        ).toBe(true)
    })
})

describe('deriveTriage suggestions', () => {
    it('links every suggestion to a real screen and labels it as derived', () => {
        const triage = deriveTriage(
            makeBundle({
                health: health([
                    {
                        name: 'api',
                        healthy: false,
                        required: true,
                        url: 'https://api.example.test/health',
                        reason: 'connection refused',
                    },
                ]),
                deployments: {
                    deployments: [
                        {
                            id: 'dep-1',
                            serviceId: 'svc-a',
                            environment: 'production',
                            status: 'failed',
                            createdAt: '2026-12-13T09:00:00.000Z',
                            finishedAt: '2026-12-13T09:05:00.000Z',
                        },
                    ],
                },
                recentErrors: {
                    windowMinutes: 60,
                    truncated: false,
                    errors: [
                        {
                            occurredAt: '2026-12-13T09:10:00.000Z',
                            level: 'error',
                            serviceId: 'svc-a',
                            serviceName: 'api',
                            containerName: 'api-1',
                            stream: 'stderr',
                            message: 'upstream timed out after 100 ms',
                        },
                        {
                            occurredAt: '2026-12-13T09:20:00.000Z',
                            level: 'error',
                            serviceId: 'svc-a',
                            serviceName: 'api',
                            containerName: 'api-1',
                            stream: 'stderr',
                            message: 'upstream timed out after 250 ms',
                        },
                    ],
                },
            })
        )

        const hrefs = triage.suggestions.map((suggestion) => suggestion.href)
        expect(hrefs).toContain('/logs')
        expect(hrefs).toContain('/releases')
        for (const suggestion of triage.suggestions) {
            expect(suggestion.detail).toContain('Derived from this bundle')
        }
    })

    it('passes a skipped section through as an unknown with its reason', () => {
        const triage = deriveTriage(
            makeBundle({
                sections: sections({
                    config: {
                        status: 'skipped',
                        reason: 'redaction unavailable',
                        entries: 0,
                        byteSize: 0,
                    },
                }),
                config: null,
            })
        )

        expect(triage.unknowns).toContainEqual({
            section: 'config',
            reason: 'redaction unavailable',
            message:
                'Config was not collected — its part of the picture is unknown from this bundle.',
        })
    })

    it('makes one re-check suggestion for a green bundle', () => {
        const triage = deriveTriage(makeBundle())

        expect(triage.downServices).toEqual([])
        expect(triage.repeatedErrors).toEqual([])
        expect(triage.unknowns).toEqual([])
        expect(triage.suggestions).toHaveLength(1)
        expect(triage.suggestions[0]).toMatchObject({
            title: 'Nothing in this bundle needs action — re-check live health',
            href: '/settings/diagnostics',
        })
        expect(triage.suggestions[0]?.detail).toContain(
            'Derived from this bundle'
        )
    })
})

describe('bundle formatting helpers', () => {
    it('summarizes section outcomes and names them', () => {
        const bundleSections = sections({
            config: { status: 'skipped', reason: 'not requested' },
            health: { status: 'unavailable', reason: 'probe timed out' },
        })

        expect(summarizeSections(bundleSections)).toMatchObject({
            total: 7,
            collected: 5,
            skipped: 1,
            unavailable: 1,
            entries: 7,
            byteSize: 700,
        })
        expect(sectionCollectionLabel(bundleSections)).toBe('5/7')
        expect(sectionStatusLabel('collected')).toBe('Collected')
        expect(sectionStatusLabel('skipped')).toBe('Skipped')
        expect(sectionStatusLabel('unavailable')).toBe('Unavailable')
    })

    it('reads the manifest facts the bundle states', () => {
        expect(manifestFacts(makeBundle())).toEqual({
            schemaVersion: 1,
            totalBytes: 700,
            fileCount: 2,
        })
    })

    it('labels a support reference and a bundle title', () => {
        expect(supportReferenceLabel('SUP-1')).toBe('Support reference SUP-1')
        expect(diagnosticBundleTitle({ supportReference: 'SUP-1' })).toBe(
            'Diagnostics bundle SUP-1'
        )
    })

    it('never dresses up a not-configured upload as sent', () => {
        expect(
            uploadStateSentence({
                destination: 'none',
                status: 'not_configured',
                detail: null,
            })
        ).toBe(
            'Not configured: no destination is configured for diagnostics uploads, so nothing was sent.'
        )
        expect(
            uploadResultSentence({
                destination: 's3',
                status: 'not_configured',
                detail: 'S3 destination is not configured.',
            })
        ).toBe('Not configured: S3 destination is not configured.')
        expect(
            uploadResultSentence({
                destination: 'webhook',
                status: 'uploaded',
                detail: null,
            })
        ).toBe('Uploaded to Webhook.')
    })
})
