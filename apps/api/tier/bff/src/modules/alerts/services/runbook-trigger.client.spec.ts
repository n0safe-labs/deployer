import { Effect, Logger } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { runbookSystemDispatchContract } from '@deployer/runtime-contracts/modules/automation'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { PlatformSecretShape } from '@deployer/shared/core/modules/auth/orpc/secrets'
import {
    SYSTEM_ACTOR_HEADER,
    verifySystemActorClaim,
} from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import type { RunbookIncidentTrigger } from '@deployer/shared/core/modules/notifications/index'
import type { ServiceClientShape } from '@deployer/shared/server'

import { RunbookTriggerClient } from './runbook-trigger.client'

const SECRET = 'test-platform-secret'
const RUNBOOK_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const INPUT: Parameters<RunbookIncidentTrigger>[0] = {
    trigger: 'alert',
    dedupeKey: 'metric-rule:rule-1',
    reason: 'CPU high: cpu.percent is 95',
    eventType: 'platform.health.down',
    eventId: '33333333-3333-4333-8333-333333333333',
    projectId: 'project-1',
    serviceId: SERVICE_ID,
}

type DispatchResult = {
    readonly matched: number
    readonly runs: readonly unknown[]
    readonly failures: readonly {
        readonly runbookId: string
        readonly reason: string
    }[]
}

function secretsOf(secret: string | null): PlatformSecretShape {
    return {
        get: () => Effect.succeed(secret),
        accepted: () => Effect.succeed(secret === null ? [] : [secret]),
    }
}

function setup(options?: {
    readonly dispatch?: (input: unknown) => Promise<DispatchResult>
}) {
    const dispatchSystem = vi.fn(
        options?.dispatch ??
            (() => Promise.resolve({ matched: 0, runs: [], failures: [] }))
    )
    const headersFns: (() => Readonly<Record<string, string>>)[] = []
    const clientForWithHeaders = vi.fn(
        (
            _name: string,
            _contract: unknown,
            headers: () => Readonly<Record<string, string>>
        ) => {
            headersFns.push(headers)
            return dispatchSystem
        }
    )
    const services = { clientForWithHeaders } as unknown as ServiceClientShape
    const client = new RunbookTriggerClient.live(services)
    return { client, dispatchSystem, clientForWithHeaders, headersFns }
}

async function runClient(
    effect: Effect.Effect<void, never, PlatformSecret>,
    secret: string | null = SECRET
): Promise<string[]> {
    const logged: string[] = []
    const capture = Logger.make<unknown, unknown>((entry) => {
        logged.push(String((entry as { readonly message: unknown }).message))
    })
    await Effect.runPromise(
        effect.pipe(
            Effect.provideService(PlatformSecret, secretsOf(secret)),
            Effect.provide(Logger.layer([capture]))
        )
    )
    return logged
}

describe('RunbookTriggerClient', () => {
    it('signs a runtime system-actor claim and posts the alert dispatch body', async () => {
        const { client, dispatchSystem, clientForWithHeaders, headersFns } =
            setup()

        await runClient(client.trigger(INPUT))

        expect(clientForWithHeaders).toHaveBeenCalledTimes(1)
        const [service, contract, headers] =
            clientForWithHeaders.mock.calls[0] ?? []
        expect(service).toBe('runtime')
        expect(contract).toBe(runbookSystemDispatchContract)
        expect(typeof headers).toBe('function')
        const token = headersFns[0]?.()[SYSTEM_ACTOR_HEADER]
        expect(token).toBeTruthy()
        expect(token).not.toContain(SECRET)
        expect(
            verifySystemActorClaim(String(token), SECRET, 'runtime')
        ).toMatchObject({
            kind: 'system',
            source: 'bff-alert-dispatcher',
            deliveryId: INPUT.eventId,
            aud: 'runtime',
        })

        expect(dispatchSystem).toHaveBeenCalledTimes(1)
        expect(dispatchSystem).toHaveBeenCalledWith({
            trigger: 'alert',
            dedupeKey: INPUT.dedupeKey,
            reason: INPUT.reason,
            eventType: INPUT.eventType,
            projectId: 'project-1',
            serviceId: SERVICE_ID,
        })
    })

    it('omits nullable scope fields from the body', async () => {
        const { client, dispatchSystem } = setup()

        await runClient(
            client.trigger({ ...INPUT, projectId: null, serviceId: null })
        )

        expect(dispatchSystem).toHaveBeenCalledWith({
            trigger: 'alert',
            dedupeKey: INPUT.dedupeKey,
            reason: INPUT.reason,
            eventType: INPUT.eventType,
        })
    })

    it('skips without calling runtime when the platform secret is unavailable', async () => {
        const { client, dispatchSystem, clientForWithHeaders } = setup()

        const logged = await runClient(client.trigger(INPUT), null)

        expect(clientForWithHeaders).not.toHaveBeenCalled()
        expect(dispatchSystem).not.toHaveBeenCalled()
        expect(logged.join('\n')).toContain('skipped')
        expect(logged.join('\n')).toContain(INPUT.eventType)
        expect(logged.join('\n')).toContain(INPUT.dedupeKey)
    })

    it('swallows a runtime refusal with a warning and resolves', async () => {
        const { client, dispatchSystem } = setup({
            dispatch: () =>
                Promise.reject(new Error('runtime refused the claim')),
        })

        const logged = await runClient(client.trigger(INPUT))

        expect(dispatchSystem).toHaveBeenCalledTimes(1)
        expect(logged.join('\n')).toContain('failed')
        expect(logged.join('\n')).toContain(INPUT.eventType)
        expect(logged.join('\n')).toContain(INPUT.dedupeKey)
        expect(logged.join('\n')).toContain('runtime refused the claim')
        expect(logged.join('\n')).not.toContain(SECRET)
    })

    it('logs per-runbook failures from a real runtime answer', async () => {
        const { client, dispatchSystem } = setup({
            dispatch: () =>
                Promise.resolve({
                    matched: 2,
                    runs: [],
                    failures: [
                        {
                            runbookId: RUNBOOK_ID,
                            reason: 'Runbook is disabled',
                        },
                    ],
                }),
        })

        const logged = await runClient(client.trigger(INPUT))

        expect(dispatchSystem).toHaveBeenCalledTimes(1)
        const warnings = logged.join('\n')
        expect(warnings).toContain('matched 2')
        expect(warnings).toContain('runs 0')
        expect(warnings).toContain('failures 1')
        expect(warnings).toContain(RUNBOOK_ID)
        expect(warnings).toContain('Runbook is disabled')
        expect(warnings).not.toContain(SECRET)
    })

    it('treats a zero-match runtime answer as an honest no-op', async () => {
        const { client, dispatchSystem } = setup({
            dispatch: () =>
                Promise.resolve({ matched: 0, runs: [], failures: [] }),
        })

        const logged = await runClient(client.trigger(INPUT))

        expect(dispatchSystem).toHaveBeenCalledTimes(1)
        expect(logged).toEqual([])
    })
})
