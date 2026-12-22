import { describe, expect, it } from 'vitest'

import type {
    FailoverDrill,
    FailoverExecution,
} from '@deployer/bff-contracts/modules/failover-execution/schemas'

import {
    DEFAULT_LIST_LIMIT,
    drillListQuery,
    drillRows,
    executionListQuery,
    executionRows,
    formatJsonRecord,
    MAX_LIST_LIMIT,
} from './screen-model'

const ENV_ID = '11111111-1111-4111-8111-111111111111'
const NOW = Date.parse('2026-12-16T10:00:00.000Z')

function execution(over: Partial<FailoverExecution> = {}): FailoverExecution {
    return {
        id: 'exec-1',
        organizationId: 'org-1',
        environmentId: ENV_ID,
        projectId: null,
        fromRegion: 'eu-1',
        toRegion: 'us-1',
        mode: 'live',
        status: 'running',
        simulation: false,
        idempotencyKey: 'create-1',
        plan: {},
        preflight: null,
        preflightStatus: 'passed',
        refusal: null,
        checkpoint: {},
        rowVersion: 2,
        createdBy: 'actor-1',
        startedAt: '2026-12-16T09:00:00.000Z',
        finishedAt: null,
        createdAt: '2026-12-16T09:00:00.000Z',
        updatedAt: '2026-12-16T09:00:00.000Z',
        steps: [],
        ...over,
    }
}

function drill(over: Partial<FailoverDrill> = {}): FailoverDrill {
    return {
        id: 'drill-1',
        organizationId: 'org-1',
        environmentId: ENV_ID,
        projectId: null,
        scenario: 'Region loss game day',
        simulation: true,
        fromRegion: 'eu-1',
        toRegion: 'us-1',
        status: 'completed',
        checklist: ['Verify target'],
        notes: '',
        results: {},
        executionId: 'exec-1',
        createdBy: 'actor-1',
        createdAt: '2026-12-16T09:00:00.000Z',
        updatedAt: '2026-12-16T09:00:00.000Z',
        ...over,
    }
}

describe('list query wiring', () => {
    it('omits default execution filters and carries the bounded limit', () => {
        expect(
            executionListQuery({
                environmentId: '  ',
                mode: 'all',
                status: 'all',
            })
        ).toEqual({ limit: DEFAULT_LIST_LIMIT })
        expect(
            executionListQuery({
                environmentId: ` ${ENV_ID} `,
                mode: 'drill',
                status: 'refused',
                limit: 25,
            })
        ).toEqual({
            environmentId: ENV_ID,
            mode: 'drill',
            status: 'refused',
            limit: 25,
        })
        expect(
            executionListQuery({
                environmentId: '',
                mode: 'live',
                status: 'succeeded',
                limit: 999,
            }).limit
        ).toBe(MAX_LIST_LIMIT)
        expect(
            executionListQuery({
                environmentId: '',
                mode: 'live',
                status: 'failed',
                limit: 0,
            }).limit
        ).toBe(1)
    })

    it('omits default drill filters and carries the bounded limit', () => {
        expect(drillListQuery({ environmentId: '', status: 'all' })).toEqual({
            limit: DEFAULT_LIST_LIMIT,
        })
        expect(
            drillListQuery({
                environmentId: ` ${ENV_ID} `,
                status: 'blocked',
                limit: 10,
            })
        ).toEqual({
            environmentId: ENV_ID,
            status: 'blocked',
            limit: 10,
        })
    })
})

describe('row view wiring', () => {
    it('wraps executions with the model view and stale checkpoint state', () => {
        const rows = executionRows(
            [
                execution({
                    updatedAt: '2026-12-16T08:00:00.000Z',
                }),
            ],
            { now: NOW }
        )
        expect(rows).toHaveLength(1)
        expect(rows[0]?.execution.id).toBe('exec-1')
        expect(rows[0]?.view).toMatchObject({
            title: 'eu-1 → us-1',
            statusLabel: 'Running',
            tone: 'motion',
            canStart: false,
            canResume: true,
            canRollback: false,
            stale: true,
        })
        expect(rows[0]?.view.staleLabel).toContain('Stale')
    })

    it('wraps drills with the simulation view and refusal state', () => {
        const rows = drillRows(
            [
                drill({
                    status: 'blocked',
                    results: {
                        simulation: true,
                        refusal: {
                            code: 'target_region_unavailable',
                            dependency: 'region:us-1',
                            reason: 'No node in us-1.',
                            manualPath: 'runbook',
                        },
                    },
                }),
            ],
            { now: NOW }
        )
        expect(rows).toHaveLength(1)
        expect(rows[0]?.drill.id).toBe('drill-1')
        expect(rows[0]?.view).toMatchObject({
            title: 'eu-1 → us-1',
            scenario: 'Region loss game day',
            simulation: true,
            statusLabel: 'Simulation blocked — preflight refused',
            tone: 'fault',
        })
        expect(rows[0]?.view.refusal?.code).toBe('target_region_unavailable')
    })
})

describe('json record formatting', () => {
    it('returns pretty JSON for non-empty records and null otherwise', () => {
        expect(formatJsonRecord({})).toBeNull()
        expect(formatJsonRecord({ phase: 'drill', simulation: true })).toBe(
            '{\n  "phase": "drill",\n  "simulation": true\n}'
        )
    })

    it('returns null instead of throwing for an unserializable record', () => {
        const record: Record<string, unknown> = { ok: true }
        record.self = record
        expect(formatJsonRecord(record)).toBeNull()
    })
})
