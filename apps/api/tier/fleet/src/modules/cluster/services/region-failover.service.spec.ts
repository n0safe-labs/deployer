import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { RegionFailoverDecisionRow } from '@deployer/nest-schema/global/fleet/region-failover-decision'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { RegionFailoverDecisionRepository } from '../repositories/region-failover-decision.repository'

import {
    REGION_FAILOVER_RUNBOOK,
    RegionFailoverService,
} from './region-failover.service'

function row(
    over: Partial<RegionFailoverDecisionRow> = {}
): RegionFailoverDecisionRow {
    const now = new Date('2026-12-09T10:00:00.000Z')
    return {
        id: 'decision-1',
        environmentId: 'env-1',
        projectId: 'project-1',
        fromRegion: 'eu-1',
        toRegion: null,
        status: 'refused',
        code: null,
        reason: null,
        policy: {},
        decidedAt: now,
        createdAt: now,
        ...over,
    }
}

type FakeRepository = {
    inserted: unknown[]
    listed: { environmentId: string | undefined; limit: number }[]
    insert: (decision: never) => Effect.Effect<RegionFailoverDecisionRow>
    list: (
        environmentId: string | undefined,
        limit: number
    ) => Effect.Effect<RegionFailoverDecisionRow[]>
}

function fakeRepository(
    created: RegionFailoverDecisionRow[] = []
): FakeRepository {
    const fake: FakeRepository = {
        inserted: [],
        listed: [],
        insert: (decision) => {
            fake.inserted.push(decision)
            const next = row({
                ...(decision as Partial<RegionFailoverDecisionRow>),
                id: `decision-${String(fake.inserted.length)}`,
            })
            created.push(next)
            return Effect.succeed(next)
        },
        list: (environmentId, limit) => {
            fake.listed.push({ environmentId, limit })
            return Effect.succeed(created)
        },
    }
    return fake
}

async function run<A, E>(
    effect: Effect.Effect<
        A,
        E,
        RegionFailoverDecisionRepository | DatabasePort
    >,
    repository: FakeRepository
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(
                RegionFailoverDecisionRepository,
                repository as never
            ),
            Effect.provideService(DatabasePort, {} as never)
        ) as Effect.Effect<A, E, never>
    )
}

describe('RegionFailoverService', () => {
    it('records a planned decision without claiming the workload moved', async () => {
        const repository = fakeRepository()
        const service = new RegionFailoverService.live()

        const result = await run(
            service.plan({
                environmentId: 'env-1',
                projectId: 'project-1',
                fromRegion: 'eu-1',
                regions: ['eu-1', 'us-1'],
                allowCrossRegionFailover: true,
                availableRegions: ['eu-1', 'us-1'],
                healthyRegions: ['us-1'],
                replicas: 2,
            }),
            repository
        )

        expect(result.allowed).toBe(true)
        expect(result.executed).toBe(false)
        expect(result.runbook).toBe(REGION_FAILOVER_RUNBOOK)
        expect(result.decision).toMatchObject({
            status: 'planned',
            toRegion: 'us-1',
            code: null,
        })
        expect(repository.inserted).toHaveLength(1)
        expect(repository.inserted[0]).toMatchObject({
            environmentId: 'env-1',
            projectId: 'project-1',
            status: 'planned',
            toRegion: 'us-1',
            policy: {
                fromRegion: 'eu-1',
                regions: ['eu-1', 'us-1'],
                allowCrossRegionFailover: true,
                availableRegions: ['eu-1', 'us-1'],
                healthyRegions: ['us-1'],
                replicas: 2,
            },
        })
    })

    it('records a placement refusal with its sentence', async () => {
        const repository = fakeRepository()
        const service = new RegionFailoverService.live()

        const result = await run(
            service.plan({
                fromRegion: 'eu-1',
                regions: ['eu-1', 'us-1'],
                allowCrossRegionFailover: true,
                availableRegions: ['us-1'],
            }),
            repository
        )

        expect(result.allowed).toBe(false)
        expect(result.decision.status).toBe('refused')
        expect(result.decision.code).toBe('placement-refused')
        expect(result.decision.reason).toContain("'eu-1'")
        expect(result.placement.refusal).toBe(result.decision.reason)
    })

    it('refuses a failover the environment did not opt into', async () => {
        const repository = fakeRepository()
        const service = new RegionFailoverService.live()

        const result = await run(
            service.plan({
                fromRegion: 'eu-1',
                // A single region is a legal placement without failover; the
                // failover planner is what refuses the move.
                regions: ['eu-1'],
                allowCrossRegionFailover: false,
                healthyRegions: ['eu-1'],
            }),
            repository
        )

        expect(result.decision).toMatchObject({
            status: 'refused',
            code: 'policy-disabled',
            toRegion: null,
        })
    })

    it('records no-healthy-target distinctly from no-second-region', async () => {
        const repository = fakeRepository()
        const service = new RegionFailoverService.live()

        const noTarget = await run(
            service.plan({
                fromRegion: 'eu-1',
                regions: ['eu-1', 'us-1'],
                allowCrossRegionFailover: true,
                availableRegions: ['eu-1', 'us-1'],
                healthyRegions: ['eu-1'],
            }),
            repository
        )
        const noSecond = await run(
            service.plan({
                fromRegion: 'eu-1',
                regions: ['eu-1'],
                allowCrossRegionFailover: true,
                availableRegions: ['eu-1'],
                healthyRegions: ['eu-1'],
            }),
            repository
        )

        expect(noTarget.decision.code).toBe('no-healthy-target')
        expect(noSecond.decision.code).toBe('no-second-region')
    })

    it('records an operator-supplied outcome verbatim', async () => {
        const repository = fakeRepository()
        const service = new RegionFailoverService.live()

        const decision = await run(
            service.record({
                environmentId: 'env-1',
                fromRegion: 'eu-1',
                toRegion: 'us-1',
                status: 'failed',
                code: 'manual-run-failed',
                reason: 'The operator stopped the restore.',
                policy: { runbook: REGION_FAILOVER_RUNBOOK },
            }),
            repository
        )

        expect(decision).toMatchObject({
            status: 'failed',
            code: 'manual-run-failed',
            toRegion: 'us-1',
        })
    })

    it('bounds the ledger read and keeps newest-first order from the repository', async () => {
        const repository = fakeRepository([row()])
        const service = new RegionFailoverService.live()

        const decisions = await run(service.list('env-1', 999), repository)

        expect(repository.listed).toEqual([
            { environmentId: 'env-1', limit: 200 },
        ])
        expect(decisions).toHaveLength(1)
        expect(decisions[0]?.decidedAt).toBe('2026-12-09T10:00:00.000Z')
    })
})
