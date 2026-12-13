import { describe, expect, it } from 'vitest'

import {
    deploymentDepthRouter,
    deploymentRedeployBlockedSchema,
    deploymentRedeployPlanSchema,
    deploymentTimelineComparisonSchema,
    deploymentTimelineSchema,
    deploymentTimelineStageKeySchema,
} from './depth'

const DEPLOYMENT_ID = '2b6f0f9e-6b6a-4b1e-9f3a-1d2c3b4a5e6f'
const OTHER_DEPLOYMENT_ID = '8a0c1d2e-3f4a-4b5c-8d9e-0f1a2b3c4d5e'
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const ENVIRONMENT_ID = '33333333-3333-4333-8333-333333333333'

describe('deployment depth contracts (E04)', () => {
    it('exposes the four depth procedures on the router', () => {
        expect(Object.keys(deploymentDepthRouter)).toEqual(
            expect.arrayContaining([
                'timeline',
                'compare',
                'redeployPlan',
                'redeploy',
            ])
        )
    })

    it('parses a timeline with recorded and not-recorded stages', () => {
        const parsed = deploymentTimelineSchema.parse({
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            environmentId: ENVIRONMENT_ID,
            status: 'success',
            commit: 'abc1234',
            createdAt: '2026-01-01T00:00:00.000Z',
            completedAt: '2026-01-01T00:03:00.000Z',
            wallClockMs: 180_000,
            stages: [
                {
                    key: 'queued',
                    label: 'Queued',
                    state: 'recorded',
                    startedAt: '2026-01-01T00:00:00.000Z',
                    endedAt: '2026-01-01T00:00:05.000Z',
                    durationMs: 5_000,
                    evidence: ['deployments.created_at'],
                    detail: null,
                },
                {
                    key: 'source_pulled',
                    label: 'Source pulled',
                    state: 'not_recorded',
                    startedAt: null,
                    endedAt: null,
                    durationMs: null,
                    evidence: [],
                    detail: 'The runtime records the build attempt, not the checkout.',
                },
            ],
            recordedStages: 1,
            unrecordedStages: 1,
            generatedAt: '2026-01-01T00:03:00.000Z',
        })

        expect(parsed.stages).toHaveLength(2)
        expect(deploymentTimelineStageKeySchema.options).toContain('promoted')
        expect(() =>
            deploymentTimelineStageKeySchema.parse('teleported')
        ).toThrow()
    })

    it('parses a comparison with a null delta when only one side recorded a stage', () => {
        const timeline = (deploymentId: string, durationMs: number | null) =>
            deploymentTimelineSchema.parse({
                deploymentId,
                serviceId: SERVICE_ID,
                environment: 'production',
                environmentId: ENVIRONMENT_ID,
                status: 'success',
                commit: null,
                createdAt: '2026-01-01T00:00:00.000Z',
                completedAt: null,
                wallClockMs: null,
                stages: [
                    {
                        key: 'built',
                        label: 'Built',
                        state:
                            durationMs === null ? 'not_recorded' : 'recorded',
                        startedAt: null,
                        endedAt: null,
                        durationMs,
                        evidence: [],
                        detail: null,
                    },
                ],
                recordedStages: durationMs === null ? 0 : 1,
                unrecordedStages: durationMs === null ? 1 : 0,
                generatedAt: '2026-01-01T00:03:00.000Z',
            })

        const parsed = deploymentTimelineComparisonSchema.parse({
            serviceId: SERVICE_ID,
            left: timeline(DEPLOYMENT_ID, 60_000),
            right: timeline(OTHER_DEPLOYMENT_ID, null),
            stages: [
                {
                    key: 'built',
                    label: 'Built',
                    leftDurationMs: 60_000,
                    rightDurationMs: null,
                    deltaMs: null,
                    state: 'one_recorded',
                },
            ],
            wallClockDeltaMs: null,
            generatedAt: '2026-01-01T00:03:00.000Z',
        })

        expect(parsed.stages[0]?.state).toBe('one_recorded')
        expect(parsed.stages[0]?.deltaMs).toBeNull()
    })

    it('parses a redeploy plan and its refusal codes', () => {
        expect(
            deploymentRedeployBlockedSchema.parse({
                code: 'environment_paused',
                reason: 'Environment is paused',
            }).code
        ).toBe('environment_paused')

        const parsed = deploymentRedeployPlanSchema.parse({
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            environmentId: ENVIRONMENT_ID,
            commit: {
                sha: 'abc1234',
                url: 'https://github.com/acme/api/commit/abc1234',
                authorName: null,
                authorKnown: false,
                authorReason:
                    "The provider event stored the commit ref and repository, not the commit author; open the commit link for the provider's metadata.",
            },
            blocked: null,
            reused: ['Source commit abc1234'],
            rebuilt: ['Container image built from commit abc1234'],
            generatedAt: '2026-01-01T00:03:00.000Z',
        })

        expect(parsed.commit?.authorKnown).toBe(false)
        expect(parsed.reused).toContain('Source commit abc1234')
    })
})
