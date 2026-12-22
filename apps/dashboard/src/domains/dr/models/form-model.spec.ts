import { describe, expect, it } from 'vitest'

import type {
    FailoverDrill,
    FailoverExecution,
} from '@deployer/bff-contracts/modules/failover-execution/schemas'

import { copy } from '../copy'
import {
    failoverDrillView,
    failoverExecutionView,
} from '../failover-execution-model'
import {
    FAILOVER_LIMITS,
    allowedExecutionActions,
    buildCreateDrillInput,
    buildCreateExecutionInput,
    canRunDrill,
    drillFormErrors,
    drillOutcomeIsClean,
    emptyDrillForm,
    emptyExecutionForm,
    executionActionLabel,
    executionFormErrors,
    executionOutcomeIsClean,
    hasDrillFormErrors,
    hasExecutionFormErrors,
    newIdempotencyKey,
    parseChecklist,
} from './form-model'

const ENV_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'

function execution(over: Partial<FailoverExecution> = {}): FailoverExecution {
    return {
        id: 'exec-1',
        organizationId: 'org-1',
        environmentId: ENV_ID,
        projectId: null,
        fromRegion: 'eu-1',
        toRegion: 'us-1',
        mode: 'live',
        status: 'pending',
        simulation: false,
        idempotencyKey: 'create-1',
        plan: {},
        preflight: null,
        preflightStatus: 'passed',
        refusal: null,
        checkpoint: {},
        rowVersion: 1,
        createdBy: 'actor-1',
        startedAt: null,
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
        status: 'planned',
        checklist: ['Verify target'],
        notes: '',
        results: {},
        executionId: null,
        createdBy: 'actor-1',
        createdAt: '2026-12-16T09:00:00.000Z',
        updatedAt: '2026-12-16T09:00:00.000Z',
        ...over,
    }
}

describe('execution form', () => {
    it('requires both regions, distinct regions and valid optional ids', () => {
        const empty = executionFormErrors(emptyExecutionForm())
        expect(empty.fromRegion).toBe(copy.validation.regionRequired)
        expect(empty.toRegion).toBe(copy.validation.regionRequired)
        expect(hasExecutionFormErrors(empty)).toBe(true)

        const same = executionFormErrors({
            ...emptyExecutionForm(),
            fromRegion: 'eu-1',
            toRegion: ' eu-1 ',
        })
        expect(same.toRegion).toBe(copy.validation.regionsSame)
        expect(same.fromRegion).toBeUndefined()

        const badIds = executionFormErrors({
            ...emptyExecutionForm(),
            fromRegion: 'eu-1',
            toRegion: 'us-1',
            environmentId: 'not-a-uuid',
            projectId: 'also-bad',
        })
        expect(badIds.environmentId).toContain(
            copy.executionForm.environmentIdLabel
        )
        expect(badIds.projectId).toContain(copy.executionForm.projectIdLabel)

        const valid = executionFormErrors({
            ...emptyExecutionForm(),
            fromRegion: 'eu-1',
            toRegion: 'us-1',
            environmentId: ` ${ENV_ID} `,
            projectId: PROJECT_ID,
            maxReplicationLagSeconds: '90',
        })
        expect(hasExecutionFormErrors(valid)).toBe(false)
    })

    it('rejects out-of-range replication lag and long regions', () => {
        for (const lag of ['-1', '86401', 'abc', '1.5']) {
            const errors = executionFormErrors({
                ...emptyExecutionForm(),
                fromRegion: 'eu-1',
                toRegion: 'us-1',
                maxReplicationLagSeconds: lag,
            })
            expect(errors.maxReplicationLagSeconds).toBe(
                copy.validation.maxLagInvalid
            )
        }
        for (const lag of ['', '0', '86400']) {
            const errors = executionFormErrors({
                ...emptyExecutionForm(),
                fromRegion: 'eu-1',
                toRegion: 'us-1',
                maxReplicationLagSeconds: lag,
            })
            expect(errors.maxReplicationLagSeconds).toBeUndefined()
        }
        const long = executionFormErrors({
            ...emptyExecutionForm(),
            fromRegion: 'r'.repeat(FAILOVER_LIMITS.region + 1),
            toRegion: 'us-1',
        })
        expect(long.fromRegion).toBe(copy.validation.regionTooLong)
    })

    it('builds the strict contract input with nullable ids and optional lag', () => {
        const input = buildCreateExecutionInput(
            {
                ...emptyExecutionForm(),
                mode: 'drill',
                fromRegion: ' eu-1 ',
                toRegion: ' us-1 ',
                maxReplicationLagSeconds: '30',
            },
            ' key-1 '
        )
        expect(input).toEqual({
            environmentId: null,
            projectId: null,
            fromRegion: 'eu-1',
            toRegion: 'us-1',
            mode: 'drill',
            maxReplicationLagSeconds: 30,
            idempotencyKey: 'key-1',
        })

        const withoutLag = buildCreateExecutionInput(
            {
                ...emptyExecutionForm(),
                fromRegion: 'eu-1',
                toRegion: 'us-1',
                environmentId: ENV_ID,
                projectId: ` ${PROJECT_ID} `,
            },
            'key-2'
        )
        expect(withoutLag).not.toHaveProperty('maxReplicationLagSeconds')
        expect(withoutLag.environmentId).toBe(ENV_ID)
        expect(withoutLag.projectId).toBe(PROJECT_ID)
    })

    it('generates fresh bounded idempotency keys', () => {
        const keys = Array.from({ length: 50 }, () => newIdempotencyKey())
        for (const key of keys) {
            expect(key.trim()).not.toBe('')
            expect(key.length).toBeLessThanOrEqual(
                FAILOVER_LIMITS.idempotencyKey
            )
        }
        expect(new Set(keys).size).toBe(keys.length)
    })
})

describe('drill form', () => {
    it('parses one checklist item per line, trimming blanks', () => {
        expect(
            parseChecklist(' Verify target \n\nSimulate switch\n  \n')
        ).toEqual(['Verify target', 'Simulate switch'])
        expect(parseChecklist('')).toEqual([])
    })

    it('validates scenario, regions, checklist bounds and notes', () => {
        const errors = drillFormErrors(emptyDrillForm())
        expect(errors.scenario).toBe(copy.validation.scenarioRequired)
        expect(errors.fromRegion).toBe(copy.validation.regionRequired)
        expect(errors.toRegion).toBe(copy.validation.regionRequired)
        expect(hasDrillFormErrors(errors)).toBe(true)

        const tooManyItems = drillFormErrors({
            ...emptyDrillForm(),
            scenario: 'Region loss',
            fromRegion: 'eu-1',
            toRegion: 'us-1',
            checklistText: Array.from(
                { length: FAILOVER_LIMITS.checklistItems + 1 },
                (_, index) => `Item ${String(index)}`
            ).join('\n'),
        })
        expect(tooManyItems.checklistText).toBe(
            copy.validation.checklistTooMany
        )

        const longItem = drillFormErrors({
            ...emptyDrillForm(),
            scenario: 'Region loss',
            fromRegion: 'eu-1',
            toRegion: 'us-1',
            checklistText: 'x'.repeat(FAILOVER_LIMITS.checklistItem + 1),
        })
        expect(longItem.checklistText).toBe(
            copy.validation.checklistItemTooLong
        )

        const longNotes = drillFormErrors({
            ...emptyDrillForm(),
            scenario: 'Region loss',
            fromRegion: 'eu-1',
            toRegion: 'us-1',
            notes: 'n'.repeat(FAILOVER_LIMITS.notes + 1),
        })
        expect(longNotes.notes).toBe(copy.validation.notesTooLong)
    })

    it('builds the drill input, omitting empty optional fields', () => {
        const minimal = buildCreateDrillInput(
            {
                ...emptyDrillForm(),
                scenario: ' Region loss game day ',
                fromRegion: 'eu-1',
                toRegion: 'us-1',
            },
            'drill-key'
        )
        expect(minimal).toEqual({
            environmentId: null,
            projectId: null,
            scenario: 'Region loss game day',
            fromRegion: 'eu-1',
            toRegion: 'us-1',
            idempotencyKey: 'drill-key',
        })

        const full = buildCreateDrillInput(
            {
                ...emptyDrillForm(),
                scenario: 'Region loss',
                environmentId: ENV_ID,
                projectId: PROJECT_ID,
                fromRegion: 'eu-1',
                toRegion: 'us-1',
                checklistText: 'One\nTwo',
                notes: ' Quarterly drill ',
            },
            ' key-2 '
        )
        expect(full).toEqual({
            environmentId: ENV_ID,
            projectId: PROJECT_ID,
            scenario: 'Region loss',
            fromRegion: 'eu-1',
            toRegion: 'us-1',
            checklist: ['One', 'Two'],
            notes: 'Quarterly drill',
            idempotencyKey: 'key-2',
        })
    })
})

describe('action eligibility and outcomes', () => {
    it('gates execution actions on the model flags and cluster:operate', () => {
        const pending = failoverExecutionView(execution({ status: 'pending' }))
        expect(allowedExecutionActions(pending, true)).toEqual([
            'start',
            'resume',
        ])
        expect(allowedExecutionActions(pending, false)).toEqual([])

        const succeeded = failoverExecutionView(
            execution({ status: 'succeeded' })
        )
        expect(allowedExecutionActions(succeeded, true)).toEqual(['rollback'])

        const refused = failoverExecutionView(
            execution({
                status: 'refused',
                preflightStatus: 'refused',
                refusal: {
                    code: 'dns_switch_unavailable',
                    dependency: 'global-dns-switch',
                    reason: 'No switch.',
                    manualPath: 'runbook',
                },
            })
        )
        expect(allowedExecutionActions(refused, true)).toEqual([])
    })

    it('labels actions for live and simulated executions', () => {
        expect(executionActionLabel('start', false)).toBe(
            copy.executionDetail.actions.start
        )
        expect(executionActionLabel('start', true)).toBe(
            copy.executionDetail.actions.startDrill
        )
        expect(executionActionLabel('resume', false)).toBe(
            copy.executionDetail.actions.resume
        )
        expect(executionActionLabel('rollback', true)).toBe(
            copy.executionDetail.actions.rollbackDrill
        )
    })

    it('only allows running a planned drill when cluster:operate is held', () => {
        expect(canRunDrill(drill({ status: 'planned' }), true)).toBe(true)
        expect(canRunDrill(drill({ status: 'planned' }), false)).toBe(false)
        expect(canRunDrill(drill({ status: 'running' }), true)).toBe(false)
        expect(canRunDrill(drill({ status: 'completed' }), true)).toBe(false)
        expect(failoverDrillView(drill()).simulation).toBe(true)
    })

    it('treats only persisted clean outcomes as success', () => {
        expect(executionOutcomeIsClean({ status: 'succeeded' }, 'start')).toBe(
            true
        )
        expect(executionOutcomeIsClean({ status: 'partial' }, 'start')).toBe(
            false
        )
        expect(executionOutcomeIsClean({ status: 'failed' }, 'resume')).toBe(
            false
        )
        expect(
            executionOutcomeIsClean({ status: 'rolled_back' }, 'rollback')
        ).toBe(true)
        expect(
            executionOutcomeIsClean({ status: 'rollback_failed' }, 'rollback')
        ).toBe(false)
        expect(drillOutcomeIsClean({ status: 'completed' })).toBe(true)
        expect(drillOutcomeIsClean({ status: 'blocked' })).toBe(false)
        expect(drillOutcomeIsClean({ status: 'failed' })).toBe(false)
    })
})
