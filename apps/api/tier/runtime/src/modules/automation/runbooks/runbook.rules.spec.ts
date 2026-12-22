import { describe, expect, it } from 'vitest'

import {
    aggregateRunStatus,
    approvalGate,
    boundedText,
    buildRunSummary,
    canDecideApproval,
    configuredDedupeKeyMatches,
    effectiveRetries,
    effectiveTimeoutSeconds,
    isRetryable,
    matchesRunbookDedupeKey,
    nextScheduleSlot,
    normalizeActionConfig,
    planDryRun,
    planRunbookScheduleTick,
    redactActionConfig,
    redactHeaders,
    redactText,
    runbookWarning,
    validateScheduleTrigger,
    validateWebhookTrigger,
} from './runbook.rules'

const NOW = new Date('2026-12-09T12:00:00.000Z')

describe('aggregateRunStatus', () => {
    it('is succeeded only when every action succeeded', () => {
        expect(
            aggregateRunStatus({
                dryRun: false,
                actionStatuses: ['succeeded', 'succeeded'],
            })
        ).toBe('succeeded')
    })

    it('is partial when something succeeded and something failed', () => {
        expect(
            aggregateRunStatus({
                dryRun: false,
                actionStatuses: ['succeeded', 'failed', 'skipped'],
            })
        ).toBe('partial')
    })

    it('is failed when nothing succeeded', () => {
        expect(
            aggregateRunStatus({
                dryRun: false,
                actionStatuses: ['failed', 'skipped'],
            })
        ).toBe('failed')
    })

    it('is failed for an empty action list, never a vacuous success', () => {
        expect(aggregateRunStatus({ dryRun: false, actionStatuses: [] })).toBe(
            'failed'
        )
    })

    it('is dry_run when every action was planned', () => {
        expect(
            aggregateRunStatus({
                dryRun: true,
                actionStatuses: ['dry_run', 'dry_run'],
            })
        ).toBe('dry_run')
    })

    it('keeps a cancellation even when actions succeeded before it', () => {
        expect(
            aggregateRunStatus({
                dryRun: false,
                cancelled: true,
                actionStatuses: ['succeeded', 'skipped'],
            })
        ).toBe('cancelled')
    })

    it('never calls an unsupported action a success', () => {
        expect(
            aggregateRunStatus({
                dryRun: false,
                actionStatuses: ['unsupported'],
            })
        ).toBe('failed')
    })
})

describe('retries and timeouts', () => {
    it('caps an action retry count at the runbook limit', () => {
        expect(effectiveRetries(5, 2)).toBe(2)
        expect(effectiveRetries(1, 5)).toBe(1)
        expect(effectiveRetries(-1, 5)).toBe(0)
    })

    it('uses the action timeout inside the runbook range', () => {
        expect(effectiveTimeoutSeconds(10, 300)).toBe(10)
        expect(effectiveTimeoutSeconds(null, 300)).toBe(300)
        expect(effectiveTimeoutSeconds(0, 300)).toBe(300)
    })

    it('retries only a failure', () => {
        expect(isRetryable('failed')).toBe(true)
        expect(isRetryable('unsupported')).toBe(false)
        expect(isRetryable('succeeded')).toBe(false)
        expect(isRetryable('dry_run')).toBe(false)
    })
})

describe('buildRunSummary', () => {
    it('counts every action status and carries the slot', () => {
        expect(
            buildRunSummary({
                actionStatuses: ['succeeded', 'failed', 'skipped'],
                scheduledFor: '2026-12-09T12:00:00.000Z',
            })
        ).toEqual({
            total: 3,
            succeeded: 1,
            failed: 1,
            skipped: 1,
            unsupported: 0,
            dryRun: 0,
            scheduledFor: '2026-12-09T12:00:00.000Z',
        })
    })
})

describe('approvalGate', () => {
    it('executes when approval is not required', () => {
        expect(
            approvalGate({
                approvalRequired: false,
                approvers: [],
                dryRun: false,
                now: NOW,
            })
        ).toEqual({ kind: 'execute' })
    })

    it('does not gate a dry run', () => {
        expect(
            approvalGate({
                approvalRequired: true,
                approvers: ['user-1'],
                dryRun: true,
                now: NOW,
            })
        ).toEqual({ kind: 'execute' })
    })

    it('persists an unsatisfiable gate instead of parking forever', () => {
        const gate = approvalGate({
            approvalRequired: true,
            approvers: [],
            dryRun: false,
            now: NOW,
        })
        expect(gate.kind).toBe('unavailable')
        if (gate.kind === 'unavailable') {
            expect(gate.reason).toContain('approver_user_ids is empty')
        }
    })

    it('sets an expiry on a real approval request', () => {
        const gate = approvalGate({
            approvalRequired: true,
            approvers: ['user-1'],
            dryRun: false,
            now: NOW,
            ttlSeconds: 60,
        })
        expect(gate).toEqual({
            kind: 'request_approval',
            expiresAt: new Date('2026-12-09T12:01:00.000Z'),
        })
    })
})

describe('canDecideApproval', () => {
    it('lets a listed approver decide a pending approval', () => {
        expect(
            canDecideApproval({
                status: 'pending',
                approvers: ['user-1'],
                expiresAt: new Date('2026-12-09T13:00:00.000Z'),
                userId: 'user-1',
                now: NOW,
            })
        ).toEqual({ ok: true })
    })

    it('refuses an unlisted user', () => {
        const decision = canDecideApproval({
            status: 'pending',
            approvers: ['user-1'],
            expiresAt: null,
            userId: 'user-2',
            now: NOW,
        })
        expect(decision.ok).toBe(false)
        if (!decision.ok) expect(decision.code).toBe('not_approver')
    })

    it('refuses an expired approval', () => {
        const decision = canDecideApproval({
            status: 'pending',
            approvers: ['user-1'],
            expiresAt: new Date('2026-12-09T11:59:59.000Z'),
            userId: 'user-1',
            now: NOW,
        })
        expect(decision.ok).toBe(false)
        if (!decision.ok) expect(decision.code).toBe('expired')
    })

    it('refuses a decided approval', () => {
        const decision = canDecideApproval({
            status: 'approved',
            approvers: ['user-1'],
            expiresAt: null,
            userId: 'user-1',
            now: NOW,
        })
        expect(decision.ok).toBe(false)
        if (!decision.ok) expect(decision.code).toBe('not_pending')
    })
})

describe('schedule validation and planning', () => {
    it('accepts a five-field cron and an IANA zone', () => {
        expect(
            validateScheduleTrigger({
                expression: '*/15 * * * *',
                timezone: 'Europe/Paris',
            })
        ).toMatchObject({ ok: true, expression: '*/15 * * * *' })
    })

    it('refuses a missing expression and an invalid one', () => {
        expect(validateScheduleTrigger({}).ok).toBe(false)
        expect(validateScheduleTrigger({ expression: 'every minute' }).ok).toBe(
            false
        )
        expect(
            validateScheduleTrigger({
                expression: '0 0 * * *',
                timezone: 'Mars/Olympus',
            }).ok
        ).toBe(false)
    })

    it('computes the next slot after the anchor', () => {
        expect(
            nextScheduleSlot(
                { expression: '0 * * * *', timezone: 'UTC' },
                NOW
            )?.toISOString()
        ).toBe('2026-12-09T13:00:00.000Z')
    })

    it('fires one due slot and wakes at the following one', () => {
        const tick = planRunbookScheduleTick({
            now: new Date('2026-12-09T12:00:30.000Z'),
            inputs: [
                {
                    runbook: {
                        id: 'runbook-1',
                        enabled: true,
                        triggerKind: 'schedule',
                        triggerConfig: {
                            expression: '0 * * * *',
                            timezone: 'UTC',
                        },
                        createdAt: new Date('2026-12-09T10:00:00.000Z'),
                    },
                    lastRunAt: null,
                },
            ],
        })
        expect(tick.decisions).toEqual([
            {
                runbookId: 'runbook-1',
                scheduledFor: new Date('2026-12-09T11:00:00.000Z'),
            },
        ])
        expect(tick.nextWakeAt?.toISOString()).toBe('2026-12-09T12:00:00.000Z')
    })

    it('does not fire early and ignores disabled/invalid books', () => {
        const tick = planRunbookScheduleTick({
            now: new Date('2026-12-09T12:00:00.000Z'),
            inputs: [
                {
                    runbook: {
                        id: 'runbook-1',
                        enabled: true,
                        triggerKind: 'schedule',
                        triggerConfig: { expression: '0 13 * * *' },
                        createdAt: new Date('2026-12-09T00:00:00.000Z'),
                    },
                    lastRunAt: null,
                },
                {
                    runbook: {
                        id: 'runbook-2',
                        enabled: false,
                        triggerKind: 'schedule',
                        triggerConfig: { expression: '* * * * *' },
                        createdAt: new Date('2026-12-09T00:00:00.000Z'),
                    },
                    lastRunAt: null,
                },
                {
                    runbook: {
                        id: 'runbook-3',
                        enabled: true,
                        triggerKind: 'schedule',
                        triggerConfig: { expression: 'nope' },
                        createdAt: new Date('2026-12-09T00:00:00.000Z'),
                    },
                    lastRunAt: null,
                },
            ],
        })
        expect(tick.decisions).toEqual([])
        expect(tick.nextWakeAt?.toISOString()).toBe('2026-12-09T13:00:00.000Z')
    })
})

describe('action config normalisation', () => {
    it('requires a replica count for scale', () => {
        expect(normalizeActionConfig('scale', {}).ok).toBe(false)
        expect(normalizeActionConfig('scale', { replicas: 3 })).toEqual({
            ok: true,
            config: { replicas: 3 },
        })
    })

    it('requires a command and bounds its timeout', () => {
        expect(normalizeActionConfig('run_command', {}).ok).toBe(false)
        expect(
            normalizeActionConfig('run_command', {
                command: 'curl -fsS localhost:3000/health',
            })
        ).toEqual({
            ok: true,
            config: { command: 'curl -fsS localhost:3000/health' },
        })
    })

    it('refuses a webhook with credentials in the URL', () => {
        expect(
            normalizeActionConfig('webhook', {
                url: 'https://user:pass@example.com/hook',
            }).ok
        ).toBe(false)
    })

    it('normalises a webhook method, headers and body', () => {
        expect(
            normalizeActionConfig('webhook', {
                url: 'https://example.com/hook',
                method: 'post',
                headers: { authorization: 'Bearer secret' },
                body: { ok: true },
            })
        ).toEqual({
            ok: true,
            config: {
                url: 'https://example.com/hook',
                method: 'POST',
                headers: { authorization: 'Bearer secret' },
                body: '{"ok":true}',
            },
        })
    })
})

describe('redaction', () => {
    it('masks secret-bearing header values', () => {
        expect(
            redactHeaders({
                authorization: 'Bearer abc',
                'x-trace': 'trace-1',
            })
        ).toEqual({
            authorization: '[redacted]',
            'x-trace': 'trace-1',
        })
    })

    it('masks assignments and URL credentials in command/output text', () => {
        expect(redactText('TOKEN=abc deploy --password hunter2')).toBe(
            'TOKEN=[redacted] deploy --password [redacted]'
        )
        expect(redactText('https://u:p@example.com/x')).toBe(
            'https://[redacted]@example.com/x'
        )
        const header = redactText(
            'curl -H "Authorization: Bearer abc123" https://example.com'
        )
        expect(header).not.toContain('abc123')
        expect(header).toContain('[redacted]')
    })

    it('bounds long output with an explicit truncation marker', () => {
        expect(boundedText('a'.repeat(20), 10)).toContain(
            '[truncated 10 chars]'
        )
    })

    it('redacts a run_command config for API reads', () => {
        expect(
            redactActionConfig('run_command', {
                command: 'psql --password hunter2',
            }).command
        ).toBe('psql --password [redacted]')
    })

    it('never returns webhook header values raw', () => {
        const view = redactActionConfig('webhook', {
            url: 'https://example.com',
            headers: { authorization: 'Bearer abc' },
        })
        expect(view.headers).toEqual({ authorization: '[redacted]' })
    })
})

describe('dry-run plans', () => {
    it('plans a restart and warns when nothing runs', () => {
        const plan = planDryRun(
            'restart',
            {},
            {
                deploymentId: 'dep-1',
                containers: [
                    { id: 'c1', name: 'web-1', status: 'running' },
                    { id: 'c2', name: 'web-2', status: 'exited' },
                ],
            }
        )
        expect(plan.status).toBe('dry_run')
        expect(plan.summary).toContain('1 running container')
        expect(plan.warning).toBeNull()

        const empty = planDryRun('restart', {}, { containers: [] })
        expect(empty.warning).toContain('no running containers')
    })

    it('plans a scale with before/after and redacts a webhook', () => {
        expect(
            planDryRun(
                'scale',
                { replicas: 2 },
                {
                    swarmServiceName: 'app_web',
                    currentReplicas: 1,
                }
            ).details
        ).toEqual({ swarmServiceName: 'app_web', from: 1, to: 2 })

        expect(
            planDryRun(
                'webhook',
                { url: 'https://example.com' },
                {
                    webhook: {
                        url: 'https://example.com',
                        method: 'POST',
                        headers: { authorization: 'Bearer abc' },
                    },
                }
            ).details
        ).toEqual({
            url: 'https://example.com',
            method: 'POST',
            headers: { authorization: '[redacted]' },
        })
    })
})

describe('dedupe key matching', () => {
    it('matches exact keys and wildcard globs safely', () => {
        expect(
            matchesRunbookDedupeKey('service:prod:api', 'service:prod:api')
        ).toBe(true)
        expect(
            matchesRunbookDedupeKey('service:prod:api', 'service:prod:web')
        ).toBe(false)
        expect(
            matchesRunbookDedupeKey('service:prod:*', 'service:prod:api')
        ).toBe(true)
        expect(matchesRunbookDedupeKey('alert:*', 'alert:cpu-high')).toBe(true)
        expect(matchesRunbookDedupeKey('*:critical', 'db:critical')).toBe(true)
        expect(
            matchesRunbookDedupeKey('service:*:api', 'service:prod:api')
        ).toBe(true)
        expect(
            matchesRunbookDedupeKey('service:*:api', 'service:prod:web')
        ).toBe(false)
        expect(matchesRunbookDedupeKey('*', 'anything:at:all')).toBe(true)
        expect(matchesRunbookDedupeKey('a*b*c', 'aXbYc')).toBe(true)
        expect(matchesRunbookDedupeKey('a*b*c', 'aXbYd')).toBe(false)
    })

    it('treats an empty or missing configured key as no match, never a catch-all', () => {
        expect(matchesRunbookDedupeKey(undefined, 'cpu-high')).toBe(false)
        expect(matchesRunbookDedupeKey(null, 'cpu-high')).toBe(false)
        expect(matchesRunbookDedupeKey('', 'cpu-high')).toBe(false)
        expect(configuredDedupeKeyMatches({}, 'cpu-high')).toBe(false)
        expect(
            configuredDedupeKeyMatches({ dedupeKey: 'alert:*' }, 'alert:x')
        ).toBe(true)
    })

    it('handles pathological star patterns without regex runaway', () => {
        const pattern = '*a*a*a*a*a*a*a*a*a*a*b'
        const incoming = `${'a'.repeat(200)}c`
        expect(matchesRunbookDedupeKey(pattern, incoming)).toBe(false)
    })
})

describe('approval and wait action configs', () => {
    it('normalizes a valid approval gate and refuses an empty approver list', () => {
        expect(
            normalizeActionConfig('approval', {
                approverUserIds: [' user-1 ', 'user-2'],
                ttlSeconds: 600,
                message: 'check before restart',
                ignored: true,
            })
        ).toEqual({
            ok: true,
            config: {
                approverUserIds: ['user-1', 'user-2'],
                ttlSeconds: 600,
                message: 'check before restart',
            },
        })
        const empty = normalizeActionConfig('approval', {
            approverUserIds: [],
        })
        expect(empty.ok).toBe(false)
        if (!empty.ok) expect(empty.reason).toContain('approval_unavailable')
        const missing = normalizeActionConfig('approval', {})
        expect(missing.ok).toBe(false)
        if (!missing.ok) expect(missing.reason).toContain('approverUserIds')
        const badTtl = normalizeActionConfig('approval', {
            approverUserIds: ['user-1'],
            ttlSeconds: 0,
        })
        expect(badTtl.ok).toBe(false)
    })

    it('normalizes wait and refuses missing/invalid durations', () => {
        expect(normalizeActionConfig('wait', { seconds: 30 })).toEqual({
            ok: true,
            config: { seconds: 30 },
        })
        expect(normalizeActionConfig('wait', {}).ok).toBe(false)
        expect(normalizeActionConfig('wait', { seconds: 0 }).ok).toBe(false)
        expect(normalizeActionConfig('wait', { seconds: 3601 }).ok).toBe(false)
    })

    it('plans dry runs for approval and wait without side effects', () => {
        const approval = planDryRun(
            'approval',
            { approverUserIds: ['a', 'b'], ttlSeconds: 60 },
            {}
        )
        expect(approval.status).toBe('dry_run')
        expect(approval.summary).toContain('2 approver')
        expect(approval.details).toEqual({
            approverUserIds: ['a', 'b'],
            ttlSeconds: 60,
        })
        expect(approval.warning).toBeNull()

        const emptyApproval = planDryRun('approval', {}, {})
        expect(emptyApproval.warning).toContain('no approvers')

        const wait = planDryRun('wait', { seconds: 15 }, {})
        expect(wait.status).toBe('dry_run')
        expect(wait.summary).toContain('15 second')
        expect(wait.details).toEqual({ seconds: 15 })
        expect(wait.warning).toBeNull()
    })
})

describe('runbookWarning', () => {
    it('names an unsatisfiable approval configuration', () => {
        expect(
            runbookWarning({
                approvalRequired: true,
                approverUserIds: [],
                triggerKind: 'manual',
                triggerConfig: {},
            })
        ).toContain('approval_unavailable')
    })

    it('names an unparseable schedule', () => {
        expect(
            runbookWarning({
                approvalRequired: false,
                approverUserIds: [],
                triggerKind: 'schedule',
                triggerConfig: { expression: 'nope' },
            })
        ).toContain('expression')
    })

    it('is null for a runnable book', () => {
        expect(
            runbookWarning({
                approvalRequired: false,
                approverUserIds: [],
                triggerKind: 'manual',
                triggerConfig: {},
            })
        ).toBeNull()
    })

    it('validates webhook trigger dedupe keys and names invalid ones in warnings', () => {
        expect(validateWebhookTrigger({})).toEqual({
            ok: true,
            dedupeKey: null,
        })
        expect(validateWebhookTrigger({ dedupeKey: ' deploy:* ' })).toEqual({
            ok: true,
            dedupeKey: 'deploy:*',
        })
        expect(validateWebhookTrigger({ dedupeKey: '   ' }).ok).toBe(false)
        expect(validateWebhookTrigger({ dedupeKey: 'x'.repeat(201) }).ok).toBe(
            false
        )
        expect(
            validateWebhookTrigger({ dedupeKey: 42 as unknown as string }).ok
        ).toBe(false)
        expect(
            runbookWarning({
                approvalRequired: false,
                approverUserIds: [],
                triggerKind: 'webhook',
                triggerConfig: { dedupeKey: '' },
            })
        ).toContain('dedupeKey')
        expect(
            runbookWarning({
                approvalRequired: false,
                approverUserIds: [],
                triggerKind: 'webhook',
                triggerConfig: { dedupeKey: 'deploy:*' },
            })
        ).toBeNull()
    })
})
