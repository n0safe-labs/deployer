import { describe, expect, it } from 'vitest'

import type { DeploymentStatus } from '@deployer/contracts-entities'

import {
    buildDeploymentTimeline,
    compareDeploymentTimelines,
    type TimelineDeployment,
} from './deployment-timeline'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const DEPLOYMENT_ID = '22222222-2222-4222-8222-222222222222'
const ENVIRONMENT_ID = '33333333-3333-4333-8333-333333333333'
const GENERATED_AT = '2026-01-01T00:10:00.000Z'

const at = (seconds: number) =>
    new Date(
        Date.parse('2026-01-01T00:00:00.000Z') + seconds * 1000
    ).toISOString()

function deployment(
    overrides: Partial<TimelineDeployment> = {}
): TimelineDeployment {
    return {
        id: DEPLOYMENT_ID,
        serviceId: SERVICE_ID,
        environment: 'production',
        environmentId: ENVIRONMENT_ID,
        status: 'success' as DeploymentStatus,
        sourceType: 'github',
        sourceConfig: {
            sourceType: 'github',
            repositoryUrl: 'https://github.com/acme/api',
            branch: 'main',
            commitSha: 'abc1234def5678',
        },
        phaseMetadata: null,
        createdAt: at(0),
        buildStartedAt: at(10),
        buildCompletedAt: at(70),
        deployStartedAt: at(80),
        deployCompletedAt: at(200),
        updatedAt: at(200),
        ...overrides,
    }
}

function fixture() {
    return buildDeploymentTimeline({
        deployment: deployment(),
        queueJobs: [
            {
                createdAt: at(0),
                startedAt: at(5),
                completedAt: at(200),
                status: 'succeeded',
                leaseOwner: 'worker-1',
            },
        ],
        buildAttempts: [],
        logs: [
            { step: 'start', timestamp: at(90), metadata: {} },
            {
                step: 'readiness_gate',
                timestamp: at(150),
                metadata: { durationMs: 4_000 },
            },
        ],
        promotion: {
            startedAt: at(300),
            completedAt: at(310),
            status: 'success',
            sourceDeploymentId: '99999999-9999-4999-8999-999999999999',
        },
        generatedAt: GENERATED_AT,
    })
}

describe('buildDeploymentTimeline', () => {
    it('records the stages the rows prove, in order, with durations and wall clock', () => {
        const timeline = fixture()

        expect(timeline.deploymentId).toBe(DEPLOYMENT_ID)
        expect(timeline.serviceId).toBe(SERVICE_ID)
        expect(timeline.commit).toBe('abc1234def5678')
        expect(timeline.completedAt).toBe(at(200))
        expect(timeline.wallClockMs).toBe(200_000)
        expect(timeline.stages.map((entry) => entry.key)).toEqual([
            'queued',
            'source_pulled',
            'built',
            'scheduled',
            'started',
            'health_checked',
            'promoted',
        ])

        const byKey = new Map(
            timeline.stages.map((entry) => [entry.key, entry])
        )
        expect(byKey.get('queued')).toMatchObject({
            state: 'recorded',
            startedAt: at(0),
            endedAt: at(5),
            durationMs: 5_000,
        })
        expect(byKey.get('queued')?.evidence).toContain(
            'deployment_jobs.started_at'
        )
        expect(byKey.get('built')).toMatchObject({
            state: 'recorded',
            startedAt: at(10),
            endedAt: at(70),
            durationMs: 60_000,
        })
        expect(byKey.get('started')).toMatchObject({
            state: 'recorded',
            startedAt: at(80),
            endedAt: at(90),
            durationMs: 10_000,
        })
        expect(byKey.get('started')?.evidence).toEqual([
            'deployments.deploy_started_at',
            'deployment_logs.step=start',
        ])
        expect(byKey.get('health_checked')).toMatchObject({
            state: 'recorded',
            startedAt: null,
            endedAt: at(150),
            durationMs: 4_000,
        })
        expect(byKey.get('promoted')).toMatchObject({
            state: 'recorded',
            startedAt: at(300),
            endedAt: at(310),
            durationMs: 10_000,
            detail: 'success',
        })
    })

    it('marks source_pulled and scheduled not_recorded with the honest reasons', () => {
        const timeline = fixture()
        const byKey = new Map(
            timeline.stages.map((entry) => [entry.key, entry])
        )

        expect(byKey.get('source_pulled')).toMatchObject({
            state: 'not_recorded',
            startedAt: null,
            endedAt: null,
            durationMs: null,
            evidence: [],
        })
        expect(byKey.get('source_pulled')?.detail).toBe(
            'The runtime records the build attempt, not the checkout; the pull happens inside the build.'
        )
        expect(byKey.get('scheduled')).toMatchObject({
            state: 'not_recorded',
            detail: 'The scheduler persists no placement stamp; `deploy_started_at` is when the deploy phase began.',
        })
        expect(timeline.recordedStages).toBe(5)
        expect(timeline.unrecordedStages).toBe(2)
    })

    it('falls back to the newest build attempt when the deployment row has no build stamps', () => {
        const timeline = buildDeploymentTimeline({
            deployment: deployment({
                buildStartedAt: null,
                buildCompletedAt: null,
                status: 'failed' as DeploymentStatus,
                deployStartedAt: null,
                deployCompletedAt: null,
            }),
            queueJobs: [],
            buildAttempts: [
                {
                    startedAt: at(12),
                    completedAt: at(42),
                    durationMs: 30_000,
                    state: 'succeeded',
                    sourceRef: 'abc1234def5678',
                    builder: 'dockerfile',
                },
            ],
            logs: [],
            promotion: null,
            generatedAt: GENERATED_AT,
        })

        const built = timeline.stages.find((entry) => entry.key === 'built')
        expect(built).toMatchObject({
            state: 'recorded',
            startedAt: at(12),
            endedAt: at(42),
            durationMs: 30_000,
        })
        expect(built?.evidence).toContain('build_attempts.started_at')
        // No start log: not a recorded start.
        expect(
            timeline.stages.find((entry) => entry.key === 'started')?.state
        ).toBe('not_recorded')
        expect(
            timeline.stages.find((entry) => entry.key === 'health_checked')
                ?.state
        ).toBe('not_recorded')
        expect(
            timeline.stages.find((entry) => entry.key === 'promoted')?.detail
        ).toBe('No promotion ledger row links this deployment.')
    })

    it('leaves the wall clock null while the attempt is not terminal', () => {
        const timeline = buildDeploymentTimeline({
            deployment: deployment({
                status: 'building' as DeploymentStatus,
                buildCompletedAt: null,
                deployStartedAt: null,
                deployCompletedAt: null,
            }),
            queueJobs: [],
            buildAttempts: [],
            logs: [],
            promotion: null,
            generatedAt: GENERATED_AT,
        })

        expect(timeline.wallClockMs).toBeNull()
        expect(timeline.completedAt).toBeNull()
        const built = timeline.stages.find((entry) => entry.key === 'built')
        expect(built).toMatchObject({
            state: 'recorded',
            startedAt: at(10),
            endedAt: null,
            durationMs: null,
        })
    })
})

describe('compareDeploymentTimelines', () => {
    it('reports right-minus-left deltas only where both sides recorded a duration', () => {
        const left = fixture()
        const right = buildDeploymentTimeline({
            deployment: deployment({
                id: '44444444-4444-4444-8444-444444444444',
                buildStartedAt: at(10),
                buildCompletedAt: at(40),
                deployStartedAt: at(50),
                deployCompletedAt: at(180),
                updatedAt: at(180),
            }),
            queueJobs: [],
            buildAttempts: [],
            logs: [{ step: 'start', timestamp: at(60), metadata: {} }],
            promotion: null,
            generatedAt: GENERATED_AT,
        })

        const comparison = compareDeploymentTimelines(left, right, GENERATED_AT)
        const byKey = new Map(
            comparison.stages.map((entry) => [entry.key, entry])
        )

        expect(comparison.serviceId).toBe(SERVICE_ID)
        expect(byKey.get('built')).toMatchObject({
            leftDurationMs: 60_000,
            rightDurationMs: 30_000,
            deltaMs: -30_000,
            state: 'both_recorded',
        })
        expect(byKey.get('health_checked')).toMatchObject({
            leftDurationMs: 4_000,
            rightDurationMs: null,
            deltaMs: null,
            state: 'one_recorded',
        })
        expect(byKey.get('source_pulled')).toMatchObject({
            leftDurationMs: null,
            rightDurationMs: null,
            deltaMs: null,
            state: 'not_recorded',
        })
        expect(comparison.wallClockDeltaMs).toBe(-20_000)
    })
})
