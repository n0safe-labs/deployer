import { describe, expect, it } from 'vitest'

import {
    SAFE_FAULT_RUNBOOK_PATH,
    safeFaultDrillCatalogueEntrySchema,
    type SafeFaultDrillPlanItem,
} from '@deployer/fleet-contracts/modules/game-day-drills/schemas'

import {
    SAFE_FAULT_CATALOGUE,
    buildRtoReport,
    computeDrillMetrics,
    evaluateDrillPreconditions,
    validateFaultPlan,
    type SafeFaultPreconditionInput,
} from './game-day-drills.rules'

function goodPreconditions(
    over: Partial<SafeFaultPreconditionInput> = {}
): SafeFaultPreconditionInput {
    return {
        nodes: {
            available: true,
            activeNodes: 3,
            managerNodes: 1,
        },
        backup: {
            available: true,
            latestCompletedAt: '2026-12-16T09:00:00.000Z',
            ageMs: 60_000,
        },
        blast: {
            available: true,
            affectedTargets: 1,
            affectedServices: 1,
        },
        blastCap: 2,
        maxBackupAgeMs: 86_400_000,
        abortAvailable: true,
        ...over,
    }
}

const PLAN: readonly SafeFaultDrillPlanItem[] = [
    {
        kind: 'stop_replica',
        target: { service: 'api', replica: 'api.1' },
    },
]

describe('safe-fault catalogue', () => {
    it('lists four reversible fault kinds with target and dependency metadata', () => {
        expect(SAFE_FAULT_CATALOGUE).toHaveLength(4)
        expect(SAFE_FAULT_CATALOGUE.map((entry) => entry.kind)).toEqual([
            'stop_replica',
            'kill_pg_task',
            'drop_wireguard',
            'block_api_door',
        ])
        for (const entry of SAFE_FAULT_CATALOGUE) {
            expect(entry.reversible).toBe(true)
            expect(entry.label.length).toBeGreaterThan(0)
            expect(entry.description.length).toBeGreaterThan(0)
            expect(entry.targetKind.length).toBeGreaterThan(0)
            expect(entry.requires.length).toBeGreaterThan(0)
            expect(
                safeFaultDrillCatalogueEntrySchema.safeParse(entry).success
            ).toBe(true)
        }
    })
})

describe('validateFaultPlan', () => {
    it('accepts a bounded unique plan and copies targets', () => {
        const decision = validateFaultPlan(PLAN)
        expect(decision.ok).toBe(true)
        if (!decision.ok) return
        expect(decision.plan).toEqual(PLAN)
        expect(decision.plan[0]).not.toBe(PLAN[0])
    })

    it('rejects empty, unknown, oversized, duplicate and empty-target plans', () => {
        expect(validateFaultPlan([])).toMatchObject({
            ok: false,
            code: 'invalid_fault_plan',
        })
        expect(
            validateFaultPlan([
                { kind: 'unknown_fault' as never, target: { id: 'x' } },
            ])
        ).toMatchObject({ ok: false, code: 'invalid_fault_plan' })
        const many: SafeFaultDrillPlanItem[] = Array.from(
            { length: 11 },
            (_, index) => ({
                kind: 'stop_replica',
                target: { replica: `api.${String(index)}` },
            })
        )
        expect(validateFaultPlan(many)).toMatchObject({
            ok: false,
            code: 'invalid_fault_plan',
        })
        const duplicate = validateFaultPlan([
            { kind: 'stop_replica', target: { service: 'api', replica: 'a' } },
            { kind: 'stop_replica', target: { replica: 'a', service: 'api' } },
        ])
        expect(duplicate).toMatchObject({
            ok: false,
            code: 'invalid_fault_plan',
        })
        if (!duplicate.ok) {
            expect(duplicate.reason).toContain('duplicate')
        }
        expect(
            validateFaultPlan([
                { kind: 'stop_replica', target: { replica: 'a' } },
                { kind: 'stop_replica', target: { replica: 'b' } },
            ]).ok
        ).toBe(true)
        expect(
            validateFaultPlan([{ kind: 'stop_replica', target: {} }])
        ).toMatchObject({ ok: false, code: 'invalid_fault_plan' })
    })
})

describe('evaluateDrillPreconditions', () => {
    it('passes when all facts are healthy and within limits', () => {
        expect(evaluateDrillPreconditions(goodPreconditions())).toEqual({
            ok: true,
        })
    })

    it('refuses single-node or unavailable cluster membership with dependency and manual path', () => {
        const single = evaluateDrillPreconditions(
            goodPreconditions({
                nodes: { available: true, activeNodes: 1, managerNodes: 1 },
            })
        )
        expect(single).toMatchObject({
            ok: false,
            refusal: {
                code: 'multi_node_required',
                dependency: 'cluster-membership',
                manualPath: SAFE_FAULT_RUNBOOK_PATH,
            },
        })
        if (!single.ok) {
            expect(single.refusal.reason.length).toBeGreaterThan(0)
        }
        const missing = evaluateDrillPreconditions(
            goodPreconditions({
                nodes: {
                    available: false,
                    dependency: 'cluster-membership',
                    manualPath: SAFE_FAULT_RUNBOOK_PATH,
                    reason: 'Inventory source is not wired.',
                },
            })
        )
        expect(missing).toMatchObject({
            ok: false,
            refusal: {
                code: 'multi_node_required',
                dependency: 'cluster-membership',
                reason: 'Inventory source is not wired.',
                manualPath: SAFE_FAULT_RUNBOOK_PATH,
            },
        })
    })

    it('refuses unavailable or stale backups with platform-backup dependency', () => {
        const unavailable = evaluateDrillPreconditions(
            goodPreconditions({
                backup: {
                    available: false,
                    dependency: 'platform-backup',
                    manualPath: SAFE_FAULT_RUNBOOK_PATH,
                    reason: 'No completed backup found.',
                },
            })
        )
        expect(unavailable).toMatchObject({
            ok: false,
            refusal: {
                code: 'fresh_backup_required',
                dependency: 'platform-backup',
                reason: 'No completed backup found.',
                manualPath: SAFE_FAULT_RUNBOOK_PATH,
            },
        })
        const stale = evaluateDrillPreconditions(
            goodPreconditions({
                backup: {
                    available: true,
                    latestCompletedAt: '2026-12-10T00:00:00.000Z',
                    ageMs: 86_400_001,
                },
            })
        )
        expect(stale).toMatchObject({
            ok: false,
            refusal: {
                code: 'fresh_backup_required',
                dependency: 'platform-backup',
                manualPath: SAFE_FAULT_RUNBOOK_PATH,
            },
        })
        if (!stale.ok) {
            expect(stale.refusal.reason).toContain('older than')
        }
    })

    it('refuses blast radius above the cap or unknown blast facts', () => {
        const targets = evaluateDrillPreconditions(
            goodPreconditions({
                blast: {
                    available: true,
                    affectedTargets: 3,
                    affectedServices: 1,
                },
            })
        )
        expect(targets).toMatchObject({
            ok: false,
            refusal: {
                code: 'blast_cap_exceeded',
                dependency: 'blast-radius',
                manualPath: SAFE_FAULT_RUNBOOK_PATH,
            },
        })
        const services = evaluateDrillPreconditions(
            goodPreconditions({
                blast: {
                    available: true,
                    affectedTargets: 1,
                    affectedServices: 2,
                },
                blastCap: 1,
            })
        )
        expect(services).toMatchObject({
            ok: false,
            refusal: { code: 'blast_cap_exceeded' },
        })
        const unavailable = evaluateDrillPreconditions(
            goodPreconditions({
                blast: {
                    available: false,
                    dependency: 'drill-facts',
                    manualPath: SAFE_FAULT_RUNBOOK_PATH,
                    reason: 'No blast source.',
                },
            })
        )
        expect(unavailable).toMatchObject({
            ok: false,
            refusal: {
                code: 'blast_cap_exceeded',
                dependency: 'drill-facts',
                manualPath: SAFE_FAULT_RUNBOOK_PATH,
            },
        })
    })

    it('refuses when abort control is unavailable', () => {
        const decision = evaluateDrillPreconditions(
            goodPreconditions({ abortAvailable: false })
        )
        expect(decision).toMatchObject({
            ok: false,
            refusal: {
                code: 'abort_unavailable',
                dependency: 'drill-abort',
                manualPath: SAFE_FAULT_RUNBOOK_PATH,
            },
        })
    })
})

describe('computeDrillMetrics and buildRtoReport', () => {
    const t0 = Date.parse('2026-12-16T10:00:00.000Z')
    const at = (offsetMs: number) => new Date(t0 + offsetMs).toISOString()

    const timeline = [
        { kind: 'injection_started', at: at(0) },
        { kind: 'fault_injected', at: at(100) },
        { kind: 'fault_injected', at: at(200) },
        { kind: 'observation_started', at: at(300) },
        { kind: 'observation_completed', at: at(5_300) },
        { kind: 'reclaim_started', at: at(5_400) },
        { kind: 'fault_reverted', at: at(5_600) },
        { kind: 'fault_reverted', at: at(5_800) },
        { kind: 'completed', at: at(5_900) },
    ]
    const injections = [
        {
            status: 'reverted' as const,
            injectedAt: at(100),
            revertedAt: at(5_800),
        },
        {
            status: 'reverted' as const,
            injectedAt: at(200),
            revertedAt: at(5_600),
        },
    ]

    it('computes injection, observation, recovery and RTO durations', () => {
        expect(computeDrillMetrics(timeline, injections)).toEqual({
            injectionMs: 200,
            observationMs: 5_000,
            recoveryMs: 400,
            rtoMs: 5_800,
        })
        expect(computeDrillMetrics([], [])).toEqual({
            injectionMs: 0,
            observationMs: 0,
            recoveryMs: 0,
            rtoMs: 0,
        })
    })

    it('builds an RTO report with per-fault recovery checks', () => {
        const report = buildRtoReport({
            drill: { id: 'drill-1', scenario: 'Kill one replica' },
            injections: [
                {
                    ...injections[0]!,
                    id: 'fault-1',
                    sequence: 0,
                    faultKind: 'stop_replica',
                    target: { replica: 'api.1' },
                    detail: { detail: 'stopped api.1' },
                },
                {
                    ...injections[1]!,
                    id: 'fault-2',
                    sequence: 1,
                    faultKind: 'kill_pg_task',
                    target: { pid: 42 },
                    detail: null,
                },
            ],
            timeline: [
                ...timeline.map((event, index) => ({
                    id: `event-${String(index)}`,
                    sequence: index,
                    at: event.at,
                    kind: event.kind,
                    faultId: null,
                    detail: null,
                })),
            ],
            outcome: 'completed',
            generatedAt: at(5_900),
        })
        expect(report).toMatchObject({
            drillId: 'drill-1',
            scenario: 'Kill one replica',
            outcome: 'completed',
            generatedAt: at(5_900),
            injectionMs: 200,
            observationMs: 5_000,
            recoveryMs: 400,
            rtoMs: 5_800,
        })
        expect(report.faults).toHaveLength(2)
        expect(report.faults[0]).toMatchObject({
            id: 'fault-1',
            kind: 'stop_replica',
            status: 'reverted',
        })
        expect(report.timelineEvents).toHaveLength(timeline.length)
        expect(report.recoveryChecks).toEqual([
            {
                faultId: 'fault-1',
                sequence: 0,
                kind: 'stop_replica',
                target: { replica: 'api.1' },
                status: 'reverted',
                injectedAt: at(100),
                revertedAt: at(5_800),
                recovered: true,
                detail: 'stopped api.1',
            },
            {
                faultId: 'fault-2',
                sequence: 1,
                kind: 'kill_pg_task',
                target: { pid: 42 },
                status: 'reverted',
                injectedAt: at(200),
                revertedAt: at(5_600),
                recovered: true,
                detail: null,
            },
        ])
    })

    it('marks non-reverted faults as not recovered in aborted or failed reports', () => {
        const report = buildRtoReport({
            drill: { id: 'drill-2', scenario: 'Block door' },
            injections: [
                {
                    id: 'fault-1',
                    sequence: 0,
                    faultKind: 'block_api_door',
                    target: { door: 'api' },
                    status: 'planned',
                    injectedAt: null,
                    revertedAt: null,
                    detail: null,
                },
                {
                    id: 'fault-2',
                    sequence: 1,
                    faultKind: 'stop_replica',
                    target: { replica: 'api.1' },
                    status: 'revert_failed',
                    injectedAt: at(100),
                    revertedAt: null,
                    detail: { error: 'restore timed out' },
                },
            ],
            timeline: [],
            outcome: 'revert_failed',
            generatedAt: at(500),
        })
        expect(report.outcome).toBe('revert_failed')
        expect(report.recoveryChecks.map((check) => check.recovered)).toEqual([
            false,
            false,
        ])
    })
})
