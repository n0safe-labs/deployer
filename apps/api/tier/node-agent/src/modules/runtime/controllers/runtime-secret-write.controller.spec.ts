import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    runtimeProcedureForPath,
    runtimeProcedureRegistry,
    type RuntimeSecretBind,
    type RuntimeSecretRevoke,
    type RuntimeSecretWrite,
} from '@deployer/runtime-app-contracts'
import { SECRETS_H03_PROCEDURE_REGISTRY_ADDITIONS } from '@deployer/runtime-app-contracts/modules/secrets/registry'

import { NodeState } from '../../node/services/node-state/node-state.service'
import {
    RuntimeDomainGateway,
    RuntimeDomainPreconditionError,
    type RuntimeDomainCall,
} from '../services/runtime-domain-gateway.service'
import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import {
    RuntimeSecretWriteInvalidArgumentError,
    RuntimeSecretWriteService,
} from '../services/runtime-secret-write.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimeSecretWriteController } from './runtime-secret-write.controller'

const NOW = '2026-12-16T00:00:00.000Z'
const UUID = '00000000-0000-4000-8000-000000000001'

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000011',
    environmentId: '00000000-0000-4000-8000-000000000012',
    node: 'node-a',
    scopes: ['identity', 'secrets.write'],
    expiresAt: 4_102_444_800_000,
}

const WRITE_RESPONSE: RuntimeSecretWrite = {
    ref: 'app-secret:API_KEY',
    name: 'API_KEY',
    version: 1,
    sizeBytes: 5,
    status: 'active',
    createdAt: NOW,
    rotatedAt: null,
}

const BIND_RESPONSE: RuntimeSecretBind = {
    binding: {
        bindingId: UUID,
        ref: 'app-secret:API_KEY',
        name: 'API_KEY',
        bindingName: 'API_KEY',
        secretVersion: 1,
        status: 'active',
        expiresAt: NOW,
        lease: {
            id: UUID,
            action: 'read',
            status: 'active',
            issuedAt: NOW,
            expiresAt: NOW,
            revokedAt: null,
            usedAt: null,
        },
    },
}

const REVOKE_RESPONSE: RuntimeSecretRevoke = {
    revoked: true,
    ref: 'app-secret:API_KEY',
    revokedBindingIds: [UUID],
    revokedLeaseIds: [],
}

function fakeRuntime(
    features: readonly string[] = ['identity', 'secrets']
): RuntimeServiceShape {
    return {
        info: () =>
            Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: features as never,
            }),
        whoami: () => Effect.succeed({} as never),
        resolve: () => Effect.succeed({} as never),
        list: () => Effect.succeed({ services: [] }),
        wait: () => Effect.succeed({} as never),
        logs: () => Effect.succeed({ lines: [], truncated: false }),
        stream: () =>
            Effect.succeed({
                [Symbol.asyncIterator]: () => ({
                    next: () =>
                        Promise.resolve({
                            done: true as const,
                            value: undefined,
                        }),
                }),
            }),
    }
}

function makeWorld(
    options: {
        readonly scopes?: readonly string[]
        readonly features?: readonly string[]
        readonly writeError?: unknown
    } = {}
) {
    const calls: {
        readonly call: RuntimeDomainCall
        readonly input: unknown
    }[] = []
    const idempotencyCalls: {
        readonly procedure: string
        readonly key: string | undefined
        readonly body: unknown
        readonly persistResponse: boolean | undefined
    }[] = []
    const secretWrite = {
        write: vi.fn((call: RuntimeDomainCall, input: unknown) => {
            calls.push({ call, input })
            if (options.writeError !== undefined) {
                return Effect.fail(options.writeError as never)
            }
            return Effect.succeed(WRITE_RESPONSE)
        }),
        bind: vi.fn((call: RuntimeDomainCall, input: unknown) => {
            calls.push({ call, input })
            return Effect.succeed(BIND_RESPONSE)
        }),
        revoke: vi.fn((call: RuntimeDomainCall, input: unknown) => {
            calls.push({ call, input })
            return Effect.succeed(REVOKE_RESPONSE)
        }),
    }
    const idempotency = {
        run: vi.fn(
            (
                input: {
                    readonly procedure: string
                    readonly key: string | undefined
                    readonly body: unknown
                    readonly requestId: string
                    readonly persistResponse?: boolean
                },
                execute: () => Effect.Effect<unknown, unknown>
            ) => {
                idempotencyCalls.push({
                    procedure: input.procedure,
                    key: input.key,
                    body: input.body,
                    persistResponse: input.persistResponse,
                })
                return Effect.gen(function* () {
                    const value = yield* execute()
                    return {
                        value,
                        status: 200,
                        replayed: false,
                        originalRequestId: input.requestId,
                    }
                })
            }
        ),
        prune: vi.fn(() => Effect.succeed(0)),
    }
    const context = {
        'effect/context': Context.empty().pipe(
            Context.add(RuntimeService, fakeRuntime(options.features)),
            Context.add(RuntimeSecretWriteService, secretWrite as never),
            Context.add(RuntimeIdempotencyService, idempotency as never)
        ),
        workload: {
            ...PRINCIPAL,
            scopes: options.scopes ?? PRINCIPAL.scopes,
        },
        request: { headers: { 'idempotency-key': 'idem-1' } },
        requestId: 'req-1',
    }
    return { context, calls, idempotencyCalls, secretWrite, idempotency }
}

const controller = new RuntimeSecretWriteController()

beforeAll(() => {
    const registry = runtimeProcedureRegistry as unknown as unknown[]
    for (const addition of SECRETS_H03_PROCEDURE_REGISTRY_ADDITIONS) {
        if (
            runtimeProcedureForPath(addition.path, addition.method) ===
            undefined
        ) {
            registry.push(addition)
        }
    }
})

describe('RuntimeSecretWriteController scope gate', () => {
    it('denies write/bind/revoke without secrets.write scope', async () => {
        const world = makeWorld({ scopes: ['secrets.read', 'identity'] })
        for (const [procedure, input] of [
            [controller.secretWrite(), { name: 'API_KEY', value: 'value' }],
            [controller.secretBind(), { name: 'API_KEY' }],
            [controller.secretRevoke(), { name: 'API_KEY' }],
        ] as const) {
            const error = await callProcedure(
                procedure,
                input,
                world.context
            ).catch((cause: unknown) => cause)
            expect(error).toMatchObject({
                code: 'PERMISSION_DENIED',
                data: {
                    statusCode: 403,
                    code: 'PERMISSION_DENIED',
                    message: expect.stringContaining('secrets.write'),
                },
            })
        }
        expect(world.secretWrite.write).not.toHaveBeenCalled()
        expect(world.secretWrite.bind).not.toHaveBeenCalled()
        expect(world.secretWrite.revoke).not.toHaveBeenCalled()
    })

    it('denies with FAILED_PRECONDITION when feature is not advertised', async () => {
        const world = makeWorld({ features: ['identity'] })
        const error = await callProcedure(
            controller.secretWrite(),
            { name: 'API_KEY', value: 'value' },
            world.context
        ).catch((cause: unknown) => cause)
        expect(error).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, details: { feature: 'secrets' } },
        })
        expect(world.secretWrite.write).not.toHaveBeenCalled()
    })

    it('allows with secrets.write, records idempotency metadata and returns no value', async () => {
        const world = makeWorld()
        const written = await callProcedure<RuntimeSecretWrite>(
            controller.secretWrite(),
            { name: 'API_KEY', value: 'super-secret-value' },
            world.context
        )
        expect(written).toEqual(WRITE_RESPONSE)
        expect(world.secretWrite.write).toHaveBeenCalledWith(
            expect.objectContaining({
                workload: expect.objectContaining({
                    workloadId: 'api:production',
                }),
            }),
            { name: 'API_KEY', value: 'super-secret-value' }
        )
        expect(world.idempotencyCalls[0]).toEqual({
            procedure: 'secrets.write',
            key: 'idem-1',
            body: { name: 'API_KEY', value: 'super-secret-value' },
            persistResponse: true,
        })
        expect(JSON.stringify(written)).not.toContain('super-secret-value')

        const bound = await callProcedure<RuntimeSecretBind>(
            controller.secretBind(),
            { name: 'API_KEY', expiresSeconds: 3600 },
            world.context
        )
        expect(bound).toEqual(BIND_RESPONSE)
        expect(world.idempotencyCalls[1]).toMatchObject({
            procedure: 'secrets.bind',
            persistResponse: true,
        })

        const revoked = await callProcedure<RuntimeSecretRevoke>(
            controller.secretRevoke(),
            { name: 'API_KEY', reason: 'cleanup' },
            world.context
        )
        expect(revoked).toEqual(REVOKE_RESPONSE)
        expect(world.idempotencyCalls[2]).toMatchObject({
            procedure: 'secrets.revoke',
            persistResponse: true,
        })
    })

    it('maps invalid input and domain precondition errors', async () => {
        const invalidWorld = makeWorld({
            writeError: new RuntimeSecretWriteInvalidArgumentError(
                'invalid_secret_write_input',
                'Secret write request is invalid'
            ),
        })
        const invalid = await callProcedure(
            controller.secretWrite(),
            { name: 'API_KEY', value: 'value' },
            invalidWorld.context
        ).catch((cause: unknown) => cause)
        expect(invalid).toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: {
                statusCode: 400,
                reason: 'invalid_secret_write_input',
            },
        })

        const preconditionWorld = makeWorld({
            writeError: new RuntimeDomainPreconditionError(
                'runtime',
                'step_up_required',
                { dependency: 'workload-step-up' }
            ),
        })
        const precondition = await callProcedure(
            controller.secretWrite(),
            { name: 'API_KEY', value: 'value' },
            preconditionWorld.context
        ).catch((cause: unknown) => cause)
        expect(precondition).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'step_up_required',
            },
        })
    })
})

describe('RuntimeSecretWriteService', () => {
    it('parses inputs and calls domain routes with secrets.write scope', async () => {
        const requests: {
            readonly target: unknown
            readonly options: {
                readonly path: string
                readonly method: string
                readonly scopes: readonly string[]
                readonly body: unknown
            }
        }[] = []
        const gateway = {
            requestDomainJson: vi.fn(
                (_call: unknown, target: unknown, options: never) => {
                    requests.push({ target, options })
                    const path = (options as { readonly path: string }).path
                    if (path.endsWith('/write')) {
                        return Effect.succeed(WRITE_RESPONSE)
                    }
                    if (path.endsWith('/bind')) {
                        return Effect.succeed(BIND_RESPONSE)
                    }
                    return Effect.succeed(REVOKE_RESPONSE)
                }
            ),
        }
        const call: RuntimeDomainCall = {
            workload: PRINCIPAL,
            requestId: 'req-1',
        }
        const svc = new RuntimeSecretWriteService.live()
        const run = <A, E>(
            effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>
        ) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(
                        RuntimeDomainGateway,
                        gateway as never
                    ),
                    Effect.provideService(NodeState, {} as never)
                )
            )
        await expect(
            run(svc.write(call, { name: 'API_KEY', value: 'secret-value' }))
        ).resolves.toEqual(WRITE_RESPONSE)
        await expect(
            run(svc.bind(call, { name: 'API_KEY', expiresSeconds: 60 }))
        ).resolves.toEqual(BIND_RESPONSE)
        await expect(
            run(svc.revoke(call, { name: 'API_KEY', reason: 'cleanup' }))
        ).resolves.toEqual(REVOKE_RESPONSE)
        expect(requests.map((request) => request.target)).toEqual([
            'runtime',
            'runtime',
            'runtime',
        ])
        expect(requests[0]?.options).toMatchObject({
            path: '/app/v1/runtime/secrets/write',
            method: 'POST',
            scopes: ['secrets.write'],
            body: { name: 'API_KEY', value: 'secret-value' },
        })
        expect(requests[1]?.options).toMatchObject({
            path: '/app/v1/runtime/secrets/bind',
            method: 'POST',
            scopes: ['secrets.write'],
            body: { name: 'API_KEY', expiresSeconds: 60 },
        })
        expect(requests[2]?.options).toMatchObject({
            path: '/app/v1/runtime/secrets/revoke',
            method: 'POST',
            scopes: ['secrets.write'],
            body: { name: 'API_KEY', reason: 'cleanup' },
        })

        const invalid = await run(
            svc.write(call, { name: '1bad', value: '' })
        ).catch((error: unknown) => error)
        expect(invalid).toBeInstanceOf(RuntimeSecretWriteInvalidArgumentError)
    })
})
