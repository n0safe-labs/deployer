import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it } from 'vitest'

import type {
    RunbookActionRow,
    RunbookRow,
} from '@deployer/schema/global/runtime/runbook'

import {
    getRunbookActionHandler,
    RUNBOOK_ACTION_HANDLER_LIST,
    RUNBOOK_ACTION_HANDLERS,
} from './runbook.handlers'

const AT = new Date('2026-12-09T12:00:00.000Z')

const runbook = (): RunbookRow => ({
    id: 'runbook-1',
    organizationId: '00000000-0000-0000-0000-000000000001',
    projectId: null,
    serviceId: null,
    name: 'recover',
    description: '',
    enabled: true,
    triggerKind: 'manual',
    triggerConfig: {},
    approvalRequired: false,
    approverUserIds: [],
    dryRunDefault: false,
    retryLimit: 0,
    timeoutSeconds: 300,
    rowVersion: 1,
    createdBy: 'user-1',
    createdAt: AT,
    updatedAt: AT,
})

const action = (kind: RunbookActionRow['kind']): RunbookActionRow => ({
    id: `action-${kind}`,
    runbookId: 'runbook-1',
    position: 0,
    kind,
    config: {},
    continueOnFailure: false,
    retries: 0,
    timeoutSeconds: null,
    createdAt: AT,
})

const runtime = {
    restart: () =>
        Effect.succeed({
            status: 'succeeded' as const,
            summary: 'restarted',
            details: {},
            error: null,
            timedOut: false,
        }),
    redeploy: () =>
        Effect.succeed({
            status: 'succeeded' as const,
            summary: 'redeployed',
            details: {},
            error: null,
            timedOut: false,
        }),
    scale: () =>
        Effect.succeed({
            status: 'succeeded' as const,
            summary: 'scaled',
            details: {},
            error: null,
            timedOut: false,
        }),
    rollback: () =>
        Effect.succeed({
            status: 'succeeded' as const,
            summary: 'rolled back',
            details: {},
            error: null,
            timedOut: false,
        }),
    runCommand: () =>
        Effect.succeed({
            status: 'succeeded' as const,
            summary: 'ran command',
            details: {},
            error: null,
            timedOut: false,
        }),
    webhook: () =>
        Effect.succeed({
            status: 'succeeded' as const,
            summary: 'called webhook',
            details: {},
            error: null,
            timedOut: false,
        }),
}

describe('runbook action handler registry', () => {
    it('registers every widened action kind exactly once', () => {
        expect(RUNBOOK_ACTION_HANDLER_LIST.map((entry) => entry.kind)).toEqual([
            'restart',
            'redeploy',
            'scale',
            'rollback',
            'run_command',
            'webhook',
            'approval',
            'wait',
        ])
        expect(Object.keys(RUNBOOK_ACTION_HANDLERS).sort()).toEqual(
            [
                'restart',
                'redeploy',
                'scale',
                'rollback',
                'run_command',
                'webhook',
                'approval',
                'wait',
            ].sort()
        )
        expect(getRunbookActionHandler('approval')?.kind).toBe('approval')
        expect(getRunbookActionHandler('wait')?.kind).toBe('wait')
        expect(getRunbookActionHandler('unknown')).toBeNull()
    })

    it('delegates legacy kinds through the registry with their configs', async () => {
        const handler = getRunbookActionHandler('redeploy')
        expect(handler).not.toBeNull()
        const result = await Effect.runPromise(
            handler!.execute({
                runbook: runbook(),
                action: action('redeploy'),
                config: {},
                runtime,
            })
        )
        expect(result.summary).toBe('redeployed')
    })

    it('executes wait as a real sleeper, not a fabricated success', async () => {
        const handler = getRunbookActionHandler('wait')!
        const result = await Effect.runPromise(
            Effect.gen(function* () {
                const fiber = yield* Effect.forkChild(
                    handler.execute({
                        runbook: runbook(),
                        action: action('wait'),
                        config: { seconds: 5 },
                        runtime,
                    })
                )
                yield* TestClock.adjust('5 seconds')
                return yield* Fiber.join(fiber)
            }).pipe(Effect.provide(TestClock.layer()))
        )
        expect(result).toMatchObject({
            status: 'succeeded',
            details: { seconds: 5 },
            error: null,
        })
    })

    it('never lets a direct approval handler call pretend the gate was passed', async () => {
        const handler = getRunbookActionHandler('approval')!
        const result = await Effect.runPromise(
            handler.execute({
                runbook: runbook(),
                action: action('approval'),
                config: { approverUserIds: ['user-1'] },
                runtime,
            })
        )
        expect(result.status).toBe('failed')
        expect(result.error).toContain('approval gate')
    })
})
