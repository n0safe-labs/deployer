import { describe, expect, it } from 'vitest'

import {
    buildTimeline,
    findGeneration,
    groupIncidents,
    incidentIdOf,
    judgeVerification,
    latestProbeOf,
    parseIncidentId,
    probeTargetOf,
    type IncidentRowView,
    type TimelineDeployment,
} from './incident-read-model'

const KEY = 'service:22222222-2222-4222-8222-222222222222'

const row = (
    overrides: Partial<IncidentRowView> & { state: 'open' | 'resolved' }
): IncidentRowView => ({
    id: `row-${overrides.state}-${overrides.createdAt ?? ''}`,
    channelId: 'channel-1',
    resourceKey: KEY,
    eventType: 'deployment.failed',
    createdAt: '2026-11-17T10:00:00.000Z',
    updatedAt: '2026-11-17T10:00:00.000Z',
    notifyCount: 1,
    ...overrides,
})

const deployment = (
    overrides: Partial<TimelineDeployment> = {}
): TimelineDeployment => ({
    id: 'deployment-1',
    status: 'failed',
    environment: 'production',
    createdAt: '2026-11-17T10:01:00.000Z',
    errorMessage: 'health check failed',
    healthCheckUrl: null,
    healthProbe: null,
    ...overrides,
})

const generationOf = (rows: IncidentRowView[]) => {
    const [generation] = groupIncidents(rows)
    if (generation === undefined) throw new Error('no generation')
    return generation
}

describe('incident generations', () => {
    it('groups a campaign row per channel into one incident', () => {
        const generations = groupIncidents([
            row({ state: 'open', id: 'a', channelId: 'slack' }),
            row({
                state: 'open',
                id: 'b',
                channelId: 'push',
                createdAt: '2026-11-17T10:00:02.000Z',
            }),
        ])
        expect(generations).toHaveLength(1)
        expect(generations[0]).toMatchObject({
            state: 'open',
            openedAt: '2026-11-17T10:00:00.000Z',
            closedAt: null,
            channelCount: 2,
        })
    })

    it('starts a new generation only after the previous one resolved', () => {
        const generations = groupIncidents([
            row({
                state: 'resolved',
                id: '2',
                updatedAt: '2026-11-17T10:05:00.000Z',
            }),
            row({
                state: 'open',
                id: '3',
                createdAt: '2026-11-18T10:00:00.000Z',
            }),
        ])
        expect(generations.map((generation) => generation.state)).toEqual([
            'open',
            'resolved',
        ])
        expect(generations[1]?.closedAt).toBe('2026-11-17T10:05:00.000Z')
    })

    it('round-trips the derived id and resolves it back to its generation', () => {
        const rows = [row({ state: 'open' })]
        const generation = generationOf(rows)
        const id = incidentIdOf(generation.resourceKey, generation.openedAt)
        expect(parseIncidentId(id)).toEqual({
            resourceKey: KEY,
            openedAtMs: Date.parse(generation.openedAt),
        })
        expect(findGeneration(rows, id)).toMatchObject({ resourceKey: KEY })
        expect(findGeneration(rows, `${KEY}@1`)).toBeNull()
    })
})

describe('buildTimeline', () => {
    const generation = generationOf([
        row({
            state: 'resolved',
            updatedAt: '2026-11-17T10:30:00.000Z',
        }),
    ])

    it('orders every entry by its server timestamp', () => {
        const timeline = buildTimeline({
            generation,
            deployments: [
                deployment({
                    id: 'run-2',
                    status: 'success',
                    createdAt: '2026-11-17T10:20:00.000Z',
                    errorMessage: null,
                }),
                deployment({ id: 'run-1' }),
            ],
            rollbacks: [
                {
                    id: 'rollback-1',
                    fromDeploymentId: 'run-1',
                    toDeploymentId: 'run-0',
                    status: 'completed',
                    createdAt: '2026-11-17T10:05:00.000Z',
                    startedAt: '2026-11-17T10:05:00.000Z',
                    completedAt: '2026-11-17T10:06:00.000Z',
                },
            ],
            notes: [
                {
                    id: 1,
                    actorId: 'user-1',
                    body: 'rolling back',
                    createdAt: '2026-11-17T10:04:00.000Z',
                },
            ],
        })
        expect(timeline.map((entry) => entry.kind)).toEqual([
            'alert',
            'deploy',
            'note',
            'rollback',
            'deploy',
            'recovery',
        ])
    })

    it('links a run to the Releases screen', () => {
        const timeline = buildTimeline({
            generation,
            deployments: [deployment()],
            rollbacks: [],
            notes: [],
        })
        expect(timeline.find((entry) => entry.kind === 'deploy')?.to).toBe(
            '/releases?run=deployment-1'
        )
    })

    it('never claims recovery without a passing probe', () => {
        const timeline = buildTimeline({
            generation,
            deployments: [
                deployment({
                    status: 'success',
                    createdAt: '2026-11-17T10:20:00.000Z',
                    errorMessage: null,
                }),
            ],
            rollbacks: [],
            notes: [],
        })
        expect(
            timeline.find((entry) => entry.kind === 'recovery')
        ).toMatchObject({
            tone: 'action',
            title: 'Run succeeded, serving not verified',
        })
    })

    it('says recovered only when the closing run recorded a passing probe', () => {
        const timeline = buildTimeline({
            generation,
            deployments: [
                deployment({
                    status: 'success',
                    createdAt: '2026-11-17T10:20:00.000Z',
                    errorMessage: null,
                    healthProbe: {
                        ok: true,
                        statusCode: 200,
                        checkedAt: '2026-11-17T10:21:00.000Z',
                    },
                }),
            ],
            rollbacks: [],
            notes: [],
        })
        expect(
            timeline.find((entry) => entry.kind === 'recovery')
        ).toMatchObject({ tone: 'recovered', runId: 'deployment-1' })
    })

    it('renders who closed it, when and why', () => {
        const timeline = buildTimeline({
            generation,
            deployments: [],
            rollbacks: [],
            notes: [],
            closes: [
                {
                    actorId: 'user-7',
                    reason: 'upstream provider recovered',
                    createdAt: '2026-11-17T10:35:00.000Z',
                },
            ],
        })

        expect(timeline.find((entry) => entry.kind === 'close')).toEqual({
            at: '2026-11-17T10:35:00.000Z',
            kind: 'close',
            title: 'Closed by user-7',
            detail: 'upstream provider recovered',
            to: null,
            tone: 'muted',
        })
    })
})

describe('probeTargetOf', () => {
    it('picks the newest run that recorded a URL, even when it failed', () => {
        const target = probeTargetOf([
            deployment({
                id: 'old-success',
                status: 'success',
                createdAt: '2026-11-17T09:00:00.000Z',
                healthCheckUrl: 'https://app.example.test/health',
            }),
            deployment({
                id: 'new-failure',
                status: 'failed',
                createdAt: '2026-11-17T10:00:00.000Z',
                healthCheckUrl: 'https://app.example.test/health',
            }),
        ])

        expect(target?.id).toBe('new-failure')
    })

    it('ignores runs with no recorded URL and blank strings', () => {
        expect(
            probeTargetOf([
                deployment({ id: 'none', healthCheckUrl: null }),
                deployment({ id: 'blank', healthCheckUrl: '   ' }),
            ])
        ).toBeNull()
    })
})

describe('latestProbeOf', () => {
    it('uses the newest recorded probe, not only a successful run', () => {
        const probed = latestProbeOf([
            deployment({
                id: 'old-success',
                status: 'success',
                createdAt: '2026-11-17T09:00:00.000Z',
                healthProbe: {
                    ok: true,
                    statusCode: 200,
                    checkedAt: '2026-11-17T09:01:00.000Z',
                },
            }),
            deployment({
                id: 'new-failure',
                status: 'failed',
                createdAt: '2026-11-17T10:00:00.000Z',
                healthProbe: {
                    ok: false,
                    statusCode: 503,
                    checkedAt: '2026-11-17T10:01:00.000Z',
                },
            }),
        ])

        expect(probed?.id).toBe('new-failure')
    })
})

describe('judgeVerification', () => {
    const okUrl = {
        url: 'https://app.example.test/health',
        ok: true,
        statusCode: 200,
        error: null,
        refused: false,
    }

    it('verifies only when replicas and the URL both answer', () => {
        expect(
            judgeVerification({
                checkedAt: '2026-11-17T10:30:00.000Z',
                replicas: { running: 2, total: 2 },
                url: okUrl,
            })
        ).toMatchObject({ verified: true, reason: '' })
    })

    it('refuses to verify when only one replica runs', () => {
        const verdict = judgeVerification({
            checkedAt: '2026-11-17T10:30:00.000Z',
            replicas: { running: 1, total: 2 },
            url: okUrl,
        })
        expect(verdict.verified).toBe(false)
        expect(verdict.reason).toContain('1 of 2')
    })

    it('does not treat unread replicas as a pass or as zero', () => {
        const verdict = judgeVerification({
            checkedAt: '2026-11-17T10:30:00.000Z',
            replicas: null,
            url: okUrl,
        })
        expect(verdict.verified).toBe(false)
        expect(verdict.replicas).toBeNull()
    })

    it('refuses to verify when the URL does not answer', () => {
        const verdict = judgeVerification({
            checkedAt: '2026-11-17T10:30:00.000Z',
            replicas: { running: 2, total: 2 },
            url: { ...okUrl, ok: false, statusCode: 503, error: 'HTTP 503' },
        })
        expect(verdict).toMatchObject({ verified: false, reason: 'HTTP 503' })
    })

    it('names a policy refusal instead of blaming the workload', () => {
        expect(
            judgeVerification({
                checkedAt: '2026-11-17T10:30:00.000Z',
                replicas: { running: 2, total: 2 },
                url: {
                    ...okUrl,
                    ok: false,
                    statusCode: null,
                    refused: true,
                    error: 'Target not allowed',
                },
            }).reason
        ).toBe('The recorded URL was refused by the network policy.')
    })
})
