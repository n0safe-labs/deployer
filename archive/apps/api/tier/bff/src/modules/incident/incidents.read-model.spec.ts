import { describe, expect, it } from 'vitest'

import {
    buildTimeline,
    findGeneration,
    groupIncidents,
    incidentIdOf,
    judgeVerification,
    parseIncidentId,
    type IncidentRowView,
    type TimelineDeployment,
} from './incidents.read-model'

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
    healthProbe: null,
    ...overrides,
})

const generationOf = (rows: IncidentRowView[]) => {
    const [generation] = groupIncidents(rows)
    if (generation === undefined) throw new Error('no generation')
    return generation
}

describe('incident generations', () => {
    it('groups a campaign row per channel into ONE incident', () => {
        const generations = groupIncidents([
            row({
                state: 'open',
                id: 'a',
                channelId: 'slack',
                createdAt: '2026-11-17T10:00:00.000Z',
            }),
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
                createdAt: '2026-11-17T10:00:00.000Z',
                updatedAt: '2026-11-17T10:05:00.000Z',
            }),
            row({
                state: 'open',
                id: '3',
                createdAt: '2026-11-18T10:00:00.000Z',
            }),
        ])

        expect(generations).toHaveLength(2)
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
            createdAt: '2026-11-17T10:00:00.000Z',
            updatedAt: '2026-11-17T10:30:00.000Z',
        }),
    ])

    it('orders every entry by its server timestamp', () => {
        const timeline = buildTimeline({
            generation,
            serviceId: 'service-1',
            deployments: [
                deployment({
                    id: 'run-2',
                    status: 'success',
                    createdAt: '2026-11-17T10:20:00.000Z',
                    errorMessage: null,
                }),
                deployment({
                    id: 'run-1',
                    createdAt: '2026-11-17T10:01:00.000Z',
                }),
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
        // Every entry carries the timestamp it was built from — nothing is inferred.
        expect(timeline.map((entry) => entry.at)).toEqual([
            '2026-11-17T10:00:00.000Z',
            '2026-11-17T10:01:00.000Z',
            '2026-11-17T10:04:00.000Z',
            '2026-11-17T10:05:00.000Z',
            '2026-11-17T10:20:00.000Z',
            '2026-11-17T10:30:00.000Z',
        ])
    })

    it('keeps a causal order when several entries share a timestamp', () => {
        const timeline = buildTimeline({
            generation,
            serviceId: 'service-1',
            deployments: [deployment({ createdAt: generation.openedAt })],
            rollbacks: [],
            notes: [
                {
                    id: 1,
                    actorId: null,
                    body: 'same second',
                    createdAt: generation.openedAt,
                },
            ],
        })

        expect(timeline.map((entry) => entry.kind)).toEqual([
            'alert',
            'deploy',
            'note',
            'recovery',
        ])
    })

    it('never claims recovery without a passing probe', () => {
        const timeline = buildTimeline({
            generation,
            serviceId: 'service-1',
            deployments: [
                deployment({
                    status: 'success',
                    createdAt: '2026-11-17T10:20:00.000Z',
                    errorMessage: null,
                    healthProbe: null,
                }),
            ],
            rollbacks: [],
            notes: [],
        })

        const recovery = timeline.find((entry) => entry.kind === 'recovery')
        expect(recovery).toMatchObject({
            tone: 'action',
            title: 'Run succeeded — serving not verified',
        })
    })

    it('says recovered only when the closing run recorded a passing probe', () => {
        const timeline = buildTimeline({
            generation,
            serviceId: 'service-1',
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
        ).toMatchObject({
            tone: 'recovered',
            runId: 'deployment-1',
        })
    })
})

describe('judgeVerification', () => {
    const replicas = { running: 2, total: 2 }

    it('refuses to verify when the URL does not answer', () => {
        const verdict = judgeVerification({
            checkedAt: '2026-11-17T10:30:00.000Z',
            replicas,
            url: {
                url: 'https://app.example.test/health',
                ok: false,
                statusCode: 503,
                error: 'HTTP 503',
                refused: false,
            },
        })

        expect(verdict.verified).toBe(false)
        expect(verdict.reason).toBe('HTTP 503')
    })

    it('refuses to verify when only one replica runs', () => {
        const verdict = judgeVerification({
            checkedAt: '2026-11-17T10:30:00.000Z',
            replicas: { running: 1, total: 2 },
            url: {
                url: 'https://app.example.test/health',
                ok: true,
                statusCode: 200,
                error: null,
                refused: false,
            },
        })

        expect(verdict.verified).toBe(false)
        expect(verdict.reason).toContain('1 of 2')
    })

    it('verifies only when replicas AND the URL both answer', () => {
        expect(
            judgeVerification({
                checkedAt: '2026-11-17T10:30:00.000Z',
                replicas,
                url: {
                    url: 'https://app.example.test/health',
                    ok: true,
                    statusCode: 200,
                    error: null,
                    refused: false,
                },
            })
        ).toMatchObject({ verified: true, reason: '' })
    })

    it('names a policy refusal instead of blaming the workload', () => {
        expect(
            judgeVerification({
                checkedAt: '2026-11-17T10:30:00.000Z',
                replicas,
                url: {
                    url: 'http://10.1.2.3/health',
                    ok: false,
                    statusCode: null,
                    error: 'Target not allowed by the network policy',
                    refused: true,
                },
            })
        ).toMatchObject({
            verified: false,
            reason: 'The recorded URL was refused by the network policy.',
        })
    })
})
