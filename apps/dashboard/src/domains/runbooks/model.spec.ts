import { describe, expect, it } from 'vitest'

import type {
    Runbook,
    RunbookActionRun,
    RunbookApproval,
    RunbookRun,
} from '@deployer/bff-contracts/modules/runbooks/runbooks'

import { copy } from './copy'
import {
    actionKindLabel,
    actionOutcomeView,
    actionRunStatusModel,
    ACTION_KINDS,
    ACTION_RUN_STATUS,
    actorWord,
    addActionDraft,
    approvalExpiryModel,
    approvalIsActionable,
    APPROVAL_STATUS,
    approverIdsOf,
    configEntries,
    defaultActionConfigJson,
    emptyActionDraft,
    emptyRunbookForm,
    formErrors,
    formToCreateInput,
    formToUpdateInput,
    isConflictError,
    isValidRowVersion,
    listQueryOf,
    moveActionDraft,
    REDACTED,
    redactDisplayText,
    removeActionDraft,
    RUN_STATUS,
    runbookState,
    runbookToForm,
    runIsActive,
    runSummaryCounts,
    TRIGGER_KINDS,
    triggerLabel,
    updateFormErrors,
    updateActionDraft,
} from './model'

const NOW = Date.parse('2026-01-01T12:00:00.000Z')

function runbook(overrides: Partial<Runbook> = {}): Runbook {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        organizationId: 'org-1',
        projectId: '44444444-4444-4444-8444-444444444444',
        serviceId: null,
        name: 'Recover API',
        description: 'Restart and notify',
        enabled: true,
        triggerKind: 'manual',
        triggerConfig: {},
        approvalRequired: false,
        approverUserIds: [],
        dryRunDefault: false,
        retryLimit: 1,
        timeoutSeconds: 300,
        rowVersion: 4,
        createdBy: 'user-1',
        actions: [
            {
                id: '33333333-3333-4333-8333-333333333333',
                position: 0,
                kind: 'restart',
                config: { serviceId: 'svc-1' },
                continueOnFailure: false,
                retries: 0,
                timeoutSeconds: null,
                createdAt: '2026-01-01T00:00:00.000Z',
            },
        ],
        warning: null,
        nextRunAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    }
}

function run(overrides: Partial<RunbookRun> = {}): RunbookRun {
    return {
        id: 'run-1',
        runbookId: '11111111-1111-4111-8111-111111111111',
        organizationId: 'org-1',
        status: 'running',
        trigger: 'manual',
        dryRun: false,
        actor: null,
        approvalId: null,
        startedAt: null,
        finishedAt: null,
        error: null,
        summary: {},
        createdAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    }
}

function approval(overrides: Partial<RunbookApproval> = {}): RunbookApproval {
    return {
        id: 'approval-1',
        runbookId: '11111111-1111-4111-8111-111111111111',
        runId: 'run-1',
        actionRunId: null,
        requestedBy: 'user-1',
        approverUserIds: ['approver-1'],
        status: 'pending',
        decidedBy: null,
        decidedAt: null,
        comment: null,
        expiresAt: new Date(NOW + 10 * 60_000).toISOString(),
        createdAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    }
}

describe('status words and tones', () => {
    it('maps every run, action and approval status to a word', () => {
        expect(RUN_STATUS.succeeded.tone).toBe('live')
        expect(RUN_STATUS.failed.tone).toBe('fault')
        expect(RUN_STATUS.partial).toEqual({
            tone: 'fault',
            word: copy.status.run.partial,
        })
        expect(RUN_STATUS.dry_run.tone).toBe('idle')
        expect(APPROVAL_STATUS.pending.word).toBe(copy.status.approval.pending)
    })

    it('never renders partial, failed or unsupported as green success', () => {
        expect(RUN_STATUS.partial.tone).not.toBe('live')
        expect(RUN_STATUS.failed.tone).not.toBe('live')
        expect(ACTION_RUN_STATUS.unsupported.tone).not.toBe('live')
        expect(ACTION_RUN_STATUS.skipped.tone).not.toBe('live')
        expect(ACTION_RUN_STATUS.dry_run.tone).not.toBe('live')
        expect(ACTION_RUN_STATUS.succeeded.tone).toBe('live')
    })

    it('keeps a contradictory unsupported action row honest', () => {
        const model = actionRunStatusModel({
            status: 'succeeded',
            outcome: { status: 'unsupported' },
        })
        expect(model.tone).toBe('fault')
        expect(model.word).toBe(copy.status.action.unsupported)
    })

    it('maps trigger and action kinds', () => {
        expect(TRIGGER_KINDS).toContain('webhook')
        for (const kind of TRIGGER_KINDS) {
            expect(triggerLabel(kind)).toBe(copy.trigger[kind])
        }
        expect(ACTION_KINDS).toEqual(
            expect.arrayContaining(['approval', 'wait'])
        )
        for (const kind of ACTION_KINDS) {
            expect(actionKindLabel(kind)).toBe(copy.actionKind[kind])
        }
        expect(runbookState({ enabled: false }).tone).toBe('idle')
        expect(runbookState({ enabled: true }).tone).toBe('live')
    })
})

describe('action kind forms for approval and wait', () => {
    it('seeds starter config JSON for the new real kinds', () => {
        expect(JSON.parse(defaultActionConfigJson('approval'))).toEqual({
            approverUserIds: [],
            ttlSeconds: 3600,
        })
        expect(JSON.parse(defaultActionConfigJson('wait'))).toEqual({
            seconds: 60,
        })
        expect(defaultActionConfigJson('restart')).toBe('{}')
        expect(emptyActionDraft('approval').configJson).toContain(
            'approverUserIds'
        )
    })

    it('serializes approval and wait actions through the runbook form', () => {
        const form = {
            ...emptyRunbookForm(),
            name: 'Approval then wait',
            actions: [
                {
                    kind: 'approval' as const,
                    configJson: JSON.stringify({
                        approverUserIds: ['approver-1'],
                        ttlSeconds: 600,
                    }),
                    continueOnFailure: false,
                    retries: '0',
                    timeoutSeconds: '',
                },
                {
                    kind: 'wait' as const,
                    configJson: JSON.stringify({ seconds: 30 }),
                    continueOnFailure: false,
                    retries: '0',
                    timeoutSeconds: '',
                },
            ],
        }
        const input = formToCreateInput(form)
        expect(input.actions).toEqual([
            {
                kind: 'approval',
                config: { approverUserIds: ['approver-1'], ttlSeconds: 600 },
                continueOnFailure: false,
                retries: 0,
                timeoutSeconds: null,
            },
            {
                kind: 'wait',
                config: { seconds: 30 },
                continueOnFailure: false,
                retries: 0,
                timeoutSeconds: null,
            },
        ])
    })

    it('exposes delete control copy for the detail screen', () => {
        expect(copy.detail.deleteButton.length).toBeGreaterThan(0)
        expect(copy.detail.deleteConfirmTitle('Recover API')).toContain(
            'Recover API'
        )
        expect(copy.detail.deleteConfirmDescription).toContain(
            'cannot be undone'
        )
    })
})

describe('approval gating and expiry', () => {
    it('is actionable while pending and before expiry', () => {
        const pending = approval()
        expect(approvalIsActionable(pending, NOW)).toBe(true)
        const model = approvalExpiryModel(pending, NOW)
        expect(model.actionable).toBe(true)
        expect(model.expired).toBe(false)
        expect(model.word).toContain('10m')
    })

    it('is not actionable after expiry and says how long ago', () => {
        const expired = approval({
            expiresAt: new Date(NOW - 3 * 60_000).toISOString(),
        })
        expect(approvalIsActionable(expired, NOW)).toBe(false)
        const model = approvalExpiryModel(expired, NOW)
        expect(model.actionable).toBe(false)
        expect(model.expired).toBe(true)
        expect(model.word).toContain('3m')
        expect(model.tone).toBe('fault')
    })

    it('refuses decisions on a settled approval and reports its status word', () => {
        for (const status of ['approved', 'rejected', 'expired'] as const) {
            const settled = approval({ status })
            expect(approvalIsActionable(settled, NOW)).toBe(false)
            expect(approvalExpiryModel(settled, NOW).word).toBe(
                copy.status.approval[status]
            )
        }
        expect(approvalIsActionable(null, NOW)).toBe(false)
        expect(approvalExpiryModel(null, NOW).word).toBe(
            copy.approval.noApproval
        )
    })

    it('treats a pending approval with no expiry as actionable', () => {
        const open = approval({ expiresAt: null })
        expect(approvalIsActionable(open, NOW)).toBe(true)
        expect(approvalExpiryModel(open, NOW).word).toBe(copy.approval.noExpiry)
    })

    it('allows cancel only while the run is still active', () => {
        expect(runIsActive(run({ status: 'pending_approval' }))).toBe(true)
        expect(runIsActive(run({ status: 'queued' }))).toBe(true)
        expect(runIsActive(run({ status: 'running' }))).toBe(true)
        expect(runIsActive(run({ status: 'succeeded' }))).toBe(false)
        expect(runIsActive(run({ status: 'failed' }))).toBe(false)
        expect(runIsActive(run({ status: 'cancelled' }))).toBe(false)
        expect(runIsActive(run({ status: 'dry_run' }))).toBe(false)
        expect(runIsActive(null)).toBe(false)
    })
})

describe('redacted config and outcome display', () => {
    it('hides sensitive keys and redacts secrets inside text', () => {
        const entries = configEntries({
            url: 'https://user:hunter2@hooks.example.test/run',
            headers: { authorization: 'Bearer super-secret' },
            body: 'payload-secret',
            token: 'raw-token',
            nested: { apiKey: 'raw-api-key', replicas: 3 },
            note: 'password=hunter2',
        })
        const serialized = JSON.stringify(entries)
        expect(serialized).not.toContain('hunter2')
        expect(serialized).not.toContain('super-secret')
        expect(serialized).not.toContain('payload-secret')
        expect(serialized).not.toContain('raw-token')
        expect(serialized).not.toContain('raw-api-key')
        expect(entries.find((entry) => entry.key === 'headers')?.value).toBe(
            copy.model.redacted
        )
        expect(entries.find((entry) => entry.key === 'token')?.value).toBe(
            copy.model.redacted
        )
        expect(
            entries.find((entry) => entry.key === 'nested')?.value
        ).toContain('3')
    })

    it('redacts command config and raw regex matches', () => {
        expect(
            redactDisplayText('psql --password hunter2 --token abc123')
        ).not.toContain('hunter2')
        expect(
            redactDisplayText('Authorization: Bearer abc.def')
        ).not.toContain('abc.def')
        expect(
            configEntries({
                command: 'psql --password hunter2',
                containerId: 'c-1',
            })
        ).toEqual([
            { key: 'command', value: copy.model.redacted },
            { key: 'containerId', value: 'c-1' },
        ])
        expect(REDACTED).toBe(copy.model.redacted)
    })

    it('keeps outcome details safe and surfaces timeout/attempts/summary', () => {
        const view = actionOutcomeView({
            error: null,
            attempts: 2,
            outcome: {
                status: 'failed',
                summary: 'Webhook failed',
                error: 'token=abc123 rejected',
                timedOut: true,
                durationMs: 12_000,
                details: {
                    url: 'https://hooks.example.test/run',
                    headers: { authorization: 'Bearer secret-value' },
                    output: 'secret output',
                    responsePreview: 'secret response',
                    statusCode: 500,
                },
                attempts: [{}, {}],
            },
        })
        expect(view.summary).toBe('Webhook failed')
        expect(view.timedOut).toBe(true)
        expect(view.attemptCount).toBe(2)
        expect(view.durationMs).toBe(12_000)
        expect(view.error).not.toContain('abc123')
        const serialized = JSON.stringify(view)
        expect(serialized).not.toContain('secret-value')
        expect(serialized).not.toContain('secret output')
        expect(serialized).not.toContain('secret response')
        expect(view.details).toContainEqual({ key: 'statusCode', value: '500' })
    })

    it('safely words an actor and counts only known summary numbers', () => {
        expect(actorWord(null)).toBe(copy.model.actorUnknown)
        expect(actorWord({ userId: 'user-1', source: 'api' })).toBe(
            'user-1 (api)'
        )
        expect(actorWord({ systemActor: 'alert-dispatcher' })).toBe(
            'alert-dispatcher'
        )
        expect(
            actorWord({ userId: 'password=hunter2', source: 'x' })
        ).not.toContain('hunter2')
        expect(
            runSummaryCounts({
                total: 3,
                succeeded: 2,
                failed: 1,
                unsupported: 0,
                extra: 'nope',
            })
        ).toEqual([
            { key: 'total', value: 3 },
            { key: 'succeeded', value: 2 },
            { key: 'failed', value: 1 },
            { key: 'unsupported', value: 0 },
        ])
    })
})

describe('list filters', () => {
    it('maps the trigger filter and bounds the limit', () => {
        expect(listQueryOf('all', 50)).toEqual({ limit: 50 })
        expect(listQueryOf('schedule', 25)).toEqual({
            triggerKind: 'schedule',
            limit: 25,
        })
        expect(listQueryOf('all', 0)).toEqual({ limit: 50 })
    })
})

describe('editor form serialization and validation', () => {
    it('reads a runbook back into the form and keeps scope out of update on unchanged actions', () => {
        const form = runbookToForm(
            runbook({
                triggerKind: 'schedule',
                triggerConfig: { expression: '0 3 * * *', timezone: 'UTC' },
                approvalRequired: true,
                approverUserIds: ['approver-1', 'approver-2'],
                rowVersion: 7,
            })
        )
        expect(form.scheduleExpression).toBe('0 3 * * *')
        expect(form.approverUserIds).toBe('approver-1, approver-2')
        expect(form.actionsDirty).toBe(false)

        const update = formToUpdateInput({ ...form, name: 'Recover API v2' }, 7)
        expect(update).toMatchObject({
            name: 'Recover API v2',
            triggerKind: 'schedule',
            triggerConfig: { expression: '0 3 * * *', timezone: 'UTC' },
            approverUserIds: ['approver-1', 'approver-2'],
            expectedRowVersion: 7,
        })
        expect(update).not.toHaveProperty('actions')
        expect(update).not.toHaveProperty('projectId')
    })

    it('sends ordered actions and expectedRowVersion when actions changed', () => {
        const base = emptyRunbookForm()
        let form = {
            ...base,
            name: 'Recover API',
            actions: [emptyActionDraft('restart')],
        }
        form = {
            ...form,
            actions: [
                {
                    kind: 'restart',
                    configJson: '{"serviceId":"svc-1"}',
                    continueOnFailure: false,
                    retries: '0',
                    timeoutSeconds: '',
                },
                {
                    kind: 'webhook',
                    configJson: '{"url":"https://hooks.example.test"}',
                    continueOnFailure: true,
                    retries: '2',
                    timeoutSeconds: '30',
                },
            ],
            actionsDirty: true,
        }
        const moved = moveActionDraft(form.actions, 0, 1)
        expect(moved.map((action) => action.kind)).toEqual([
            'webhook',
            'restart',
        ])
        const update = formToUpdateInput({ ...form, actions: moved }, 3)
        expect(update.expectedRowVersion).toBe(3)
        expect(update.actions?.map((action) => action.kind)).toEqual([
            'webhook',
            'restart',
        ])
        expect(update.actions?.[0]).toMatchObject({
            kind: 'webhook',
            continueOnFailure: true,
            retries: 2,
            timeoutSeconds: 30,
        })
        expect(update.actions?.[1]?.timeoutSeconds).toBeNull()
    })

    it('creates with scope, trigger config and actions in order', () => {
        const form = {
            ...emptyRunbookForm(),
            name: 'Recover API',
            description: 'Restart and notify',
            projectId: 'project-1',
            serviceId: '55555555-5555-4555-8555-555555555555',
            triggerKind: 'alert' as const,
            dedupeKey: 'api-recovery',
            approvalTtlSeconds: '1800',
            approvalRequired: true,
            approverUserIds: 'approver-1, approver-2',
            retryLimit: '2',
            timeoutSeconds: '600',
            actions: [
                {
                    kind: 'restart' as const,
                    configJson: '{"serviceId":"svc-1"}',
                    continueOnFailure: false,
                    retries: '1',
                    timeoutSeconds: '45',
                },
            ],
        }
        expect(formToCreateInput(form)).toMatchObject({
            name: 'Recover API',
            projectId: 'project-1',
            serviceId: '55555555-5555-4555-8555-555555555555',
            triggerKind: 'alert',
            triggerConfig: {
                dedupeKey: 'api-recovery',
                approvalTtlSeconds: 1800,
            },
            approverUserIds: ['approver-1', 'approver-2'],
            retryLimit: 2,
            timeoutSeconds: 600,
            actions: [
                {
                    kind: 'restart',
                    config: { serviceId: 'svc-1' },
                    retries: 1,
                    timeoutSeconds: 45,
                },
            ],
        })
    })

    it('serializes and validates webhook trigger config', () => {
        const form = {
            ...emptyRunbookForm(),
            name: 'Webhook recovery',
            triggerKind: 'webhook' as const,
            dedupeKey: 'deploy:*',
            approvalTtlSeconds: '1200',
        }
        expect(formErrors(form)).toEqual([])
        expect(formToCreateInput(form)).toMatchObject({
            triggerKind: 'webhook',
            triggerConfig: { dedupeKey: 'deploy:*', approvalTtlSeconds: 1200 },
        })
        expect(
            formErrors({
                ...form,
                dedupeKey: 'x'.repeat(201),
                approvalTtlSeconds: '0',
            })
        ).toEqual(
            expect.arrayContaining([
                copy.editor.errors.dedupeKey,
                copy.editor.errors.approvalTtlSeconds,
            ])
        )
        const read = runbookToForm(
            runbook({
                triggerKind: 'webhook',
                triggerConfig: {
                    dedupeKey: 'deploy:*',
                    approvalTtlSeconds: 60,
                },
            })
        )
        expect(read.triggerKind).toBe('webhook')
        expect(read.dedupeKey).toBe('deploy:*')
        expect(read.approvalTtlSeconds).toBe('60')
        expect(copy.editor.triggerSummary.webhook).toContain('Webhook')
    })

    it('validates fields, action JSON and the row version', () => {
        const valid = {
            ...emptyRunbookForm(),
            name: 'Recover API',
        }
        expect(formErrors(valid)).toEqual([])
        expect(formErrors({ ...valid, name: '-bad!' })).toContain(
            copy.editor.errors.name
        )
        expect(
            formErrors({
                ...valid,
                triggerKind: 'schedule',
                scheduleExpression: '',
                scheduleTimezone: '',
            })
        ).toEqual(
            expect.arrayContaining([
                copy.editor.errors.scheduleExpression,
                copy.editor.errors.scheduleTimezone,
            ])
        )
        expect(
            formErrors({
                ...valid,
                actions: [
                    {
                        kind: 'webhook',
                        configJson: '[1,2]',
                        continueOnFailure: false,
                        retries: '99',
                        timeoutSeconds: '0',
                    },
                ],
            })
        ).toEqual(
            expect.arrayContaining([
                copy.editor.errors.actionConfig(0),
                copy.editor.errors.actionRetries(0),
                copy.editor.errors.actionTimeout(0),
            ])
        )
        expect(isValidRowVersion(0)).toBe(false)
        expect(isValidRowVersion(2)).toBe(true)
        expect(updateFormErrors(valid, 0)).toContain(
            copy.editor.errors.rowVersion
        )
        expect(() => formToUpdateInput(valid, 0)).toThrow(
            copy.editor.errors.rowVersion
        )
        expect(isConflictError({ status: 409 })).toBe(true)
        expect(isConflictError({ _tag: 'RuntimeConflict' })).toBe(true)
        expect(isConflictError(new Error('nope'))).toBe(false)
    })

    it('adds, removes and reorders drafts without mutating input', () => {
        const first = addActionDraft([])
        expect(first).toHaveLength(1)
        const two = addActionDraft(
            updateActionDraft(first, 0, {
                kind: 'webhook',
                configJson: '{"url":"https://hooks.example.test"}',
            })
        )
        expect(two.map((action) => action.kind)).toEqual(['webhook', 'restart'])
        expect(removeActionDraft(two, 0).map((action) => action.kind)).toEqual([
            'restart',
        ])
        expect(moveActionDraft(two, 0, -1)).toBe(two)
        expect(approverIdsOf(' a, b\nc , ')).toEqual(['a', 'b', 'c'])
    })
})
