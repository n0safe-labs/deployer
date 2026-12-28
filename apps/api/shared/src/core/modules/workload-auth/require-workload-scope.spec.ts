import { createHmac } from 'node:crypto'

import { oc } from '@orpc/contract'
import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import z from 'zod/v4'

import { procedure } from '@deployer/nest-effect'

import {
    PurposeSecrets,
    type PurposeSecretsShape,
} from '../node-state/purpose-secrets'

import { requireWorkloadScope } from './require-workload-scope'

import type { PurposeName } from '../node-state/purpose-keys'

const WORKLOAD_KEY = 'derived-workload-purpose-key'
const CLAIM_KEY = 'derived-claim-purpose-key'
const NOW = Math.floor(Date.now() / 1000)
const TTL_SECONDS = 3600

const HEADER = { alg: 'HS256', typ: 'DEPLOYER-WORKLOAD' } as const

const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')

const mint = (
    options: {
        readonly secret?: string
        readonly scopes?: readonly string[]
        readonly exp?: number
    } = {}
): string => {
    const now = NOW
    const payload = {
        aud: 'deployer-runtime',
        sub: 'service-1',
        deployment: 'deployment-1',
        project: 'project-1',
        environment: 'production',
        scopes: options.scopes ?? ['identity', 'config.read'],
        iat: now,
        exp: options.exp ?? now + TTL_SECONDS,
    }
    const signingInput = `${encode(HEADER)}.${encode(payload)}`
    const signature = createHmac(
        'sha256',
        Buffer.from(options.secret ?? WORKLOAD_KEY, 'utf8')
    )
        .update(signingInput)
        .digest('base64url')
    return `${signingInput}.${signature}`
}

const fakeSecrets = (
    options: {
        readonly workload?: readonly string[]
        readonly claim?: readonly string[]
        readonly consulted?: PurposeName[]
    } = {}
): PurposeSecretsShape => ({
    get: () => Effect.succeed(null),
    accepted: (purpose) => {
        options.consulted?.push(purpose)
        if (purpose === 'workload') {
            return Effect.succeed([...(options.workload ?? [WORKLOAD_KEY])])
        }
        if (purpose === 'claim') {
            return Effect.succeed([...(options.claim ?? [CLAIM_KEY])])
        }
        return Effect.succeed(['other-purpose-key'])
    },
    ring: () => Effect.succeed(null),
})

const contract = oc.input(z.object({}))

const guarded = () =>
    procedure(contract)
        .use(requireWorkloadScope('config.read'))
        .effect(function* ({ context }) {
            yield* Effect.void
            return context.workload
        })

const contextWith = (options: {
    readonly headers?: unknown
    readonly requestHeaders?: unknown
    readonly secrets?: PurposeSecretsShape
}) =>
    ({
        ...(options.headers !== undefined ? { headers: options.headers } : {}),
        ...(options.requestHeaders !== undefined
            ? { request: { headers: options.requestHeaders } }
            : {}),
        'effect/context': Context.make(
            PurposeSecrets,
            options.secrets ?? fakeSecrets()
        ),
    }) as never

describe('requireWorkloadScope', () => {
    it('provides the verified workload principal for an allowed scope', async () => {
        const token = mint()
        await expect(
            call(
                guarded(),
                {},
                {
                    context: contextWith({
                        requestHeaders: { authorization: `Bearer ${token}` },
                    }),
                }
            )
        ).resolves.toEqual({
            workloadId: 'service-1:deployment-1',
            serviceId: 'service-1',
            deploymentId: 'deployment-1',
            projectId: 'project-1',
            environment: 'production',
            scopes: ['identity', 'config.read'],
            expiresAt: (NOW + TTL_SECONDS) * 1000,
        })
    })

    it('accepts web Headers on request.headers and a node headers record on context.headers', async () => {
        const token = mint({ secret: CLAIM_KEY })
        await expect(
            call(
                guarded(),
                {},
                {
                    context: contextWith({
                        requestHeaders: new Headers({
                            Authorization: `Bearer ${token}`,
                        }),
                    }),
                }
            )
        ).resolves.toMatchObject({ serviceId: 'service-1' })

        await expect(
            call(
                guarded(),
                {},
                {
                    context: contextWith({
                        headers: {
                            Authorization: `BEARER   ${token}`,
                        },
                    }),
                }
            )
        ).resolves.toMatchObject({ serviceId: 'service-1' })
    })

    it.each([
        ['missing header', undefined],
        ['empty header', ''],
        ['basic scheme', 'Basic abc'],
        ['empty bearer token', 'Bearer '],
        ['trailing junk', 'Bearer abc def'],
    ] as const)(
        'rejects %s with UNAUTHORIZED before consulting secrets',
        async (_name, authorization) => {
            const consulted: PurposeName[] = []
            await expect(
                call(
                    guarded(),
                    {},
                    {
                        context: contextWith({
                            requestHeaders:
                                authorization === undefined
                                    ? {}
                                    : { authorization },
                            secrets: fakeSecrets({ consulted }),
                        }),
                    }
                )
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
            expect(consulted).toEqual([])
        }
    )

    it('rejects an invalid or expired token with UNAUTHORIZED', async () => {
        for (const token of [
            'not-a-token',
            mint({ exp: NOW - 60 }),
            mint({ secret: 'unknown-secret' }),
        ]) {
            await expect(
                call(
                    guarded(),
                    {},
                    {
                        context: contextWith({
                            requestHeaders: {
                                authorization: `Bearer ${token}`,
                            },
                        }),
                    }
                )
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        }
    })

    it('fails Forbidden naming the missing scope', async () => {
        const token = mint({ scopes: ['identity', 'jobs.read'] })
        await expect(
            call(
                guarded(),
                {},
                {
                    context: contextWith({
                        requestHeaders: { authorization: `Bearer ${token}` },
                    }),
                }
            )
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: expect.stringContaining('config.read'),
        })
    })
})
