import { Effect, Logger } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { PlatformSecretShape } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { verifySystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import type { ServiceClientShape } from '@deployer/shared/server'

import { ProjectActivityClient } from './project-activity.client'

import type { ProjectActivityClientShape } from './project-activity.client'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const INPUT = {
    projectId: PROJECT_ID,
    actorKind: 'system' as const,
    kind: 'deployment_started',
    resourceKind: 'deployment' as const,
    resourceId: '22222222-2222-4222-8222-222222222222',
    href: '/releases/22222222-2222-4222-8222-222222222222',
}

function secretsOf(secret: string | null): PlatformSecretShape {
    return {
        get: () => Effect.succeed(secret),
        accepted: () => Effect.succeed(secret === null ? [] : [secret]),
    }
}

function setup(options?: {
    readonly secret?: string | null
    readonly record?: ReturnType<typeof vi.fn>
}) {
    const record =
        options?.record ??
        vi.fn(() =>
            Promise.resolve({ id: '33333333-3333-4333-8333-333333333333' })
        )
    const systemActorClientFor = vi.fn(
        (_name: string, _contract: unknown, _token: string) => ({ record })
    )
    const services = { systemActorClientFor } as unknown as ServiceClientShape
    const client: ProjectActivityClientShape = new ProjectActivityClient.live(
        services,
        secretsOf(
            options?.secret === undefined ? 'test-secret' : options.secret
        )
    )
    return { client, record, systemActorClientFor }
}

/** Run a record effect while capturing its warnings (the swallow proof). */
async function runCapturingWarnings(
    effect: Effect.Effect<void>
): Promise<string[]> {
    const logged: string[] = []
    const capture = Logger.make<unknown, unknown>((entry) => {
        logged.push(String((entry as { readonly message: unknown }).message))
    })
    await Effect.runPromise(
        effect.pipe(Effect.provide(Logger.layer([capture])))
    )
    return logged
}

describe('ProjectActivityClient — the project tier activity door (D05 §g)', () => {
    it('records as the system through the signed-claim client addressed to project, with no actorId', async () => {
        const { client, record, systemActorClientFor } = setup()

        await Effect.runPromise(client.record(INPUT))

        expect(systemActorClientFor).toHaveBeenCalledTimes(1)
        const [service, , token] = systemActorClientFor.mock.calls[0] ?? []
        expect(service).toBe('project')
        const claim = verifySystemActorClaim(
            String(token),
            'test-secret',
            'project'
        )
        expect(claim).toMatchObject({
            kind: 'system',
            source: 'runtime-deployment',
            aud: 'project',
        })

        expect(record).toHaveBeenCalledTimes(1)
        const call = record.mock.calls[0]?.[0] as Record<string, unknown>
        expect(call).toEqual(INPUT)
        expect(call.actorKind).toBe('system')
        expect(call).not.toHaveProperty('actorId')
    })

    it('swallows a refusing peer with a warning naming kind and project, and still resolves', async () => {
        const record = vi.fn(() =>
            Promise.reject(new Error('project tier is down'))
        )
        const { client } = setup({ record })

        const logged = await runCapturingWarnings(client.record(INPUT))

        expect(record).toHaveBeenCalledTimes(1)
        expect(logged.join('\n')).toContain('deployment_started')
        expect(logged.join('\n')).toContain(PROJECT_ID)
        expect(logged.join('\n')).toContain('project tier is down')
    })

    it('records nothing when no platform secret can sign the claim, and still resolves', async () => {
        const { client, record, systemActorClientFor } = setup({
            secret: null,
        })

        const logged = await runCapturingWarnings(client.record(INPUT))

        expect(systemActorClientFor).not.toHaveBeenCalled()
        expect(record).not.toHaveBeenCalled()
        expect(logged.join('\n')).toContain('deployment_started')
        expect(logged.join('\n')).toContain(PROJECT_ID)
    })
})
