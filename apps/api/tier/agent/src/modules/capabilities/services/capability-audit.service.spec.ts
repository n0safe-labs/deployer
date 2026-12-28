import { Cause, Effect, Exit } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    CapabilityAuditService,
    type CapabilityAuditEntry,
} from './capability-audit.service'

const log = vi.hoisted(() => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
}))
vi.mock('@n0safe-labs/logger', () => ({ logger: { scope: () => log } }))

describe('CapabilityAuditService', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('records redacted, bounded audit entries with unique ids', async () => {
        const audit = new CapabilityAuditService.live({
            maxEntries: 2,
            now: () => Date.UTC(2026, 0, 1),
        })
        const first = await Effect.runPromise(
            audit.record({
                actorId: 'user-1',
                organizationId: 'org-1',
                capabilityId: 'deployments.trigger',
                risk: 'write',
                argsSummary: {
                    serviceId: 'svc-1',
                    token: 'secret-token-value',
                    nested: { password: 'hunter2' },
                },
                outcome: 'plan',
                planHash: 'plan-hash-1',
                correlationId: 'corr-1',
            })
        )
        const second = await Effect.runPromise(
            audit.record({
                actorId: 'user-1',
                organizationId: 'org-1',
                capabilityId: 'deployments.trigger',
                risk: 'write',
                argsSummary: { authorization: 'Bearer abcdef' },
                outcome: 'denied',
                error: 'Authorization failed for Bearer abcdef',
            })
        )
        const third = await Effect.runPromise(
            audit.record({
                actorId: 'user-1',
                organizationId: 'org-1',
                capabilityId: 'projects.list',
                risk: 'read',
                argsSummary: {},
                outcome: 'executed',
            })
        )

        expect(first.auditId).not.toBe(second.auditId)
        expect(second.auditId).not.toBe(third.auditId)

        const entries = audit.list()
        expect(entries).toHaveLength(2)
        expect(entries.map((entry) => entry.capabilityId)).toEqual([
            'deployments.trigger',
            'projects.list',
        ])
        const serialized = JSON.stringify(entries)
        expect(serialized).not.toContain('secret-token-value')
        expect(serialized).not.toContain('hunter2')
        expect(serialized).not.toContain('abcdef')
        expect(entries[0]).toMatchObject({
            outcome: 'denied',
            error: expect.stringContaining('[REDACTED]'),
            recordedAt: new Date(Date.UTC(2026, 0, 1)).toISOString(),
        })
    })

    it('keeps secrets out of the stored args summary', async () => {
        const audit = new CapabilityAuditService.live()
        const recorded = await Effect.runPromise(
            audit.record({
                actorId: 'user-1',
                organizationId: 'org-1',
                capabilityId: 'deployments.trigger',
                risk: 'write',
                argsSummary: {
                    serviceId: 'svc-1',
                    apiKey: 'dk_live_secret',
                },
                outcome: 'plan',
            })
        )
        const entry = audit
            .list()
            .find((item) => item.auditId === recorded.auditId)
        expect(entry?.argsSummary.serviceId).toBe('svc-1')
        expect(entry?.argsSummary.apiKey).toBe('[REDACTED]')
        expect(entry?.target).toEqual({})
    })

    it('sanitizes the target and bounds its values', async () => {
        const audit = new CapabilityAuditService.live({ log: () => undefined })
        const recorded = await Effect.runPromise(
            audit.record({
                actorId: 'user-1',
                organizationId: 'org-1',
                capabilityId: 'deployments.trigger',
                risk: 'write',
                argsSummary: {},
                target: {
                    projectId: 'proj-1',
                    serviceId: 'svc-1',
                    token: 'secret-target-token',
                    note: 'Bearer abcdef',
                    long: 'x'.repeat(5_000),
                },
                outcome: 'plan',
            })
        )
        const entry = audit
            .list()
            .find((item) => item.auditId === recorded.auditId)

        expect(entry?.target).toMatchObject({
            projectId: 'proj-1',
            serviceId: 'svc-1',
            token: '[REDACTED]',
            note: 'Bearer [REDACTED]',
        })
        expect(entry?.target.long).toBe('x'.repeat(4_000))
        const serialized = JSON.stringify(entry?.target)
        expect(serialized).not.toContain('secret-target-token')
        expect(serialized).not.toContain('abcdef')
    })

    it('emits structured sanitized fields to the logger at the outcome level', async () => {
        const audit = new CapabilityAuditService.live({
            now: () => Date.UTC(2026, 0, 1),
        })
        const base = {
            actorId: 'user-1',
            organizationId: 'org-1',
            capabilityId: 'deployments.trigger',
            risk: 'write' as const,
            argsSummary: {
                token: 'secret-token-value',
                nested: { password: 'hunter2' },
            },
            target: { projectId: 'proj-1' },
        }
        const planned = await Effect.runPromise(
            audit.record({
                ...base,
                outcome: 'plan',
                planHash: 'plan-hash-1',
                correlationId: 'corr-1',
            })
        )
        await Effect.runPromise(
            audit.record({
                ...base,
                outcome: 'executed',
                planHash: 'plan-hash-1',
            })
        )
        await Effect.runPromise(
            audit.record({
                ...base,
                outcome: 'denied',
                error: 'Authorization failed for Bearer abcdef',
            })
        )
        await Effect.runPromise(
            audit.record({
                ...base,
                outcome: 'failed',
                error: 'token=supersecret',
            })
        )

        expect(log.info).toHaveBeenCalledTimes(2)
        expect(log.warn).toHaveBeenCalledTimes(1)
        expect(log.error).toHaveBeenCalledTimes(1)

        const [message, fields] = log.info.mock.calls[0] ?? []
        expect(message).toBe('capability audit')
        expect(fields).toMatchObject({
            auditId: planned.auditId,
            recordedAt: new Date(Date.UTC(2026, 0, 1)).toISOString(),
            actorId: 'user-1',
            organizationId: 'org-1',
            capabilityId: 'deployments.trigger',
            risk: 'write',
            outcome: 'plan',
            target: { projectId: 'proj-1' },
            planHash: 'plan-hash-1',
            correlationId: 'corr-1',
        })
        expect(fields).not.toHaveProperty('argsSummary')
        expect(log.warn.mock.calls[0]?.[1]).toMatchObject({
            outcome: 'denied',
            target: { projectId: 'proj-1' },
            error: expect.stringContaining('[REDACTED]'),
        })
        expect(log.error.mock.calls[0]?.[1]).toMatchObject({
            outcome: 'failed',
            target: { projectId: 'proj-1' },
            error: expect.stringContaining('[REDACTED]'),
        })

        const serialized = JSON.stringify([
            log.info.mock.calls,
            log.warn.mock.calls,
            log.error.mock.calls,
        ])
        expect(serialized).not.toContain('secret-token-value')
        expect(serialized).not.toContain('hunter2')
        expect(serialized).not.toContain('abcdef')
        expect(serialized).not.toContain('supersecret')
    })

    it('passes the sanitized stored entry to an injected log sink', async () => {
        const logged: CapabilityAuditEntry[] = []
        const audit = new CapabilityAuditService.live({
            log: (entry) => logged.push(entry),
        })
        await Effect.runPromise(
            audit.record({
                actorId: 'user-1',
                organizationId: 'org-1',
                capabilityId: 'deployments.trigger',
                risk: 'write',
                argsSummary: { token: 'secret-token-value' },
                target: { projectId: 'proj-1', apiKey: 'dk_live_secret' },
                outcome: 'failed',
                error: 'password=hunter2',
            })
        )

        expect(logged).toHaveLength(1)
        expect(logged[0]).toMatchObject({
            target: { projectId: 'proj-1', apiKey: '[REDACTED]' },
            argsSummary: { token: '[REDACTED]' },
        })
        expect(logged[0]?.error).toContain('[REDACTED]')
        const serialized = JSON.stringify(logged)
        expect(serialized).not.toContain('secret-token-value')
        expect(serialized).not.toContain('dk_live_secret')
        expect(serialized).not.toContain('hunter2')
    })

    it('propagates a log sink failure as a defect instead of dropping the audit', async () => {
        const failure = new Error('sink down')
        const audit = new CapabilityAuditService.live({
            log: () => {
                throw failure
            },
        })
        const exit = await Effect.runPromiseExit(
            audit.record({
                actorId: 'user-1',
                organizationId: 'org-1',
                capabilityId: 'deployments.trigger',
                risk: 'write',
                argsSummary: {},
                target: { projectId: 'proj-1' },
                outcome: 'executed',
            })
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect(Cause.hasDies(exit.cause)).toBe(true)
            expect(Cause.squash(exit.cause)).toBe(failure)
        }
        expect(audit.list()).toHaveLength(1)
    })
})
