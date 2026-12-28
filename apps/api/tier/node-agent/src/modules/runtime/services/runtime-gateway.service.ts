import { Cause, Context, Effect } from 'effect'

import { ORPCError } from '@orpc/client'
import { agentLink, serviceLink } from '@deployer/mesh-client'
import { projectServiceContract } from '@deployer/project-contracts'
import { runtimeContract } from '@deployer/runtime-contracts'
import {
    ServiceClientRegistry,
    ServiceTimeout,
    ServiceUnreachable,
} from '@deployer/service-client'

import type {
    RuntimeAppJob,
    RuntimeConfigSnapshot,
    RuntimeFlagsEvaluations,
    RuntimeJobEnqueueBody,
    RuntimeJobRun,
    RuntimeJobSchedule,
} from '@deployer/runtime-app-contracts'
import type { ClientContext } from '@orpc/client'

/** The only service names this gateway may call. */
export const RUNTIME_GATEWAY_SERVICES = {
    project: 'project',
    runtime: 'runtime',
} as const

export type RuntimeGatewayErrorKind =
    | 'unavailable'
    | 'unauthorized'
    | 'forbidden'
    | 'not_found'
    | 'bad_request'
    | 'conflict'

const SAFE_MESSAGES: Record<RuntimeGatewayErrorKind, string> = {
    unavailable: 'The runtime dependency is unavailable.',
    unauthorized: 'The workload is not authorized for this runtime request.',
    forbidden: 'The workload is forbidden from this runtime request.',
    not_found: 'The requested runtime resource was not found.',
    bad_request: 'The runtime request was invalid.',
    conflict: 'The runtime request conflicted with the current state.',
}

const ORPC_KIND_BY_CODE: Record<string, RuntimeGatewayErrorKind> = {
    UNAUTHORIZED: 'unauthorized',
    FORBIDDEN: 'forbidden',
    NOT_FOUND: 'not_found',
    BAD_REQUEST: 'bad_request',
    CONFLICT: 'conflict',
}

/** A safe gateway failure: a stable kind plus a message that never echoes credentials. */
export class RuntimeGatewayError extends Error {
    readonly kind: RuntimeGatewayErrorKind

    constructor(kind: RuntimeGatewayErrorKind, message?: string) {
        super(message ?? SAFE_MESSAGES[kind])
        this.name = 'RuntimeGatewayError'
        this.kind = kind
    }
}

const orpcCodeOf = (error: unknown): string | undefined => {
    if (error instanceof ORPCError) {
        const code: unknown = error.code
        return typeof code === 'string' ? code : undefined
    }
    if (typeof error !== 'object' || error === null) return undefined
    const code = (error as { readonly code?: unknown }).code
    return typeof code === 'string' ? code : undefined
}

/**
 * Map an owner-call failure to the gateway's small, safe error vocabulary.
 *
 * Owner ORPC codes keep their category; timeouts, transport failures and
 * unknown errors all collapse to `unavailable`. Messages are fixed here so a
 * token or header value carried by an underlying error can never leak.
 */
export const toRuntimeGatewayError = (error: unknown): RuntimeGatewayError => {
    if (error instanceof RuntimeGatewayError) return error
    if (
        error instanceof ServiceTimeout ||
        error instanceof ServiceUnreachable
    ) {
        return new RuntimeGatewayError('unavailable')
    }

    const code = orpcCodeOf(error)
    const kind = code === undefined ? undefined : ORPC_KIND_BY_CODE[code]
    if (kind !== undefined) {
        return new RuntimeGatewayError(kind)
    }

    return new RuntimeGatewayError('unavailable')
}

export type RuntimeGatewayFlagsInput = {
    readonly keys?: string
    readonly subjectId?: string
}

export type RuntimeGatewayJobRunsInput = {
    readonly id: string
    readonly limit: number
}

export type RuntimeGatewayShape = {
    readonly config: (
        token: string
    ) => Effect.Effect<RuntimeConfigSnapshot, RuntimeGatewayError>
    readonly flags: (
        token: string,
        input: RuntimeGatewayFlagsInput
    ) => Effect.Effect<RuntimeFlagsEvaluations, RuntimeGatewayError>
    readonly jobs: (
        token: string
    ) => Effect.Effect<{ jobs: RuntimeJobSchedule[] }, RuntimeGatewayError>
    readonly jobRuns: (
        token: string,
        input: RuntimeGatewayJobRunsInput
    ) => Effect.Effect<{ runs: RuntimeJobRun[] }, RuntimeGatewayError>
    readonly jobEnqueue: (
        token: string,
        input: RuntimeJobEnqueueBody
    ) => Effect.Effect<RuntimeAppJob, RuntimeGatewayError>
    readonly jobGet: (
        token: string,
        id: string
    ) => Effect.Effect<RuntimeAppJob, RuntimeGatewayError>
}

export class RuntimeGateway extends Context.Service<
    RuntimeGateway,
    RuntimeGatewayShape
>()('node-agent/RuntimeGateway') {
    static readonly live = class RuntimeGatewayImpl implements RuntimeGatewayShape {
        private readonly agent: ReturnType<typeof agentLink>

        constructor(
            socketPath: string,
            private readonly timeoutMs = 10_000
        ) {
            this.agent = agentLink(socketPath)
        }

        private registry(token: string): ServiceClientRegistry {
            return new ServiceClientRegistry({
                resolveOrigin: () => 'http://deployer.invalid',
                headers: () => ({ authorization: `Bearer ${token}` }),
                link: (service, contract, headers) =>
                    serviceLink<ClientContext>({
                        agent: this.agent,
                        service,
                        contract,
                        headers,
                    }),
                timeoutMs: this.timeoutMs,
            })
        }

        private invoke<A, E>(
            token: string,
            run: (registry: ServiceClientRegistry) => Effect.Effect<A, E>
        ): Effect.Effect<A, RuntimeGatewayError> {
            return Effect.suspend(() => run(this.registry(token))).pipe(
                Effect.catchCause((cause) =>
                    Cause.hasInterrupts(cause)
                        ? Effect.failCause(cause as Cause.Cause<never>)
                        : Effect.fail(toRuntimeGatewayError(Cause.squash(cause)))
                )
            )
        }

        config(token: string): ReturnType<RuntimeGatewayShape['config']> {
            return this.invoke(token, (registry) =>
                Effect.gen(function* () {
                    const project = registry.bindEffect(
                        RUNTIME_GATEWAY_SERVICES.project,
                        projectServiceContract
                    )
                    return yield* project.workloadConfig({})
                })
            )
        }

        flags(
            token: string,
            input: RuntimeGatewayFlagsInput
        ): ReturnType<RuntimeGatewayShape['flags']> {
            return this.invoke(token, (registry) =>
                Effect.gen(function* () {
                    const runtime = registry.bindEffect(
                        RUNTIME_GATEWAY_SERVICES.runtime,
                        runtimeContract
                    )
                    return yield* runtime.workload.flags({
                        query: {
                            ...(input.keys === undefined
                                ? {}
                                : { keys: input.keys }),
                            ...(input.subjectId === undefined
                                ? {}
                                : { subjectId: input.subjectId }),
                        },
                    })
                })
            )
        }

        jobs(token: string): ReturnType<RuntimeGatewayShape['jobs']> {
            return this.invoke(token, (registry) =>
                Effect.gen(function* () {
                    const runtime = registry.bindEffect(
                        RUNTIME_GATEWAY_SERVICES.runtime,
                        runtimeContract
                    )
                    return yield* runtime.workload.jobs({})
                })
            )
        }

        jobRuns(
            token: string,
            input: RuntimeGatewayJobRunsInput
        ): ReturnType<RuntimeGatewayShape['jobRuns']> {
            return this.invoke(token, (registry) =>
                Effect.gen(function* () {
                    const runtime = registry.bindEffect(
                        RUNTIME_GATEWAY_SERVICES.runtime,
                        runtimeContract
                    )
                    return yield* runtime.workload.jobRuns({
                        params: { id: input.id },
                        query: { limit: input.limit },
                    })
                })
            )
        }

        jobEnqueue(
            token: string,
            input: RuntimeJobEnqueueBody
        ): ReturnType<RuntimeGatewayShape['jobEnqueue']> {
            return this.invoke(token, (registry) =>
                Effect.gen(function* () {
                    const runtime = registry.bindEffect(
                        RUNTIME_GATEWAY_SERVICES.runtime,
                        runtimeContract
                    )
                    return yield* runtime.workload.jobEnqueue(input)
                })
            )
        }

        jobGet(
            token: string,
            id: string
        ): ReturnType<RuntimeGatewayShape['jobGet']> {
            return this.invoke(token, (registry) =>
                Effect.gen(function* () {
                    const runtime = registry.bindEffect(
                        RUNTIME_GATEWAY_SERVICES.runtime,
                        runtimeContract
                    )
                    return yield* runtime.workload.jobGet({ params: { id } })
                })
            )
        }
    }
}
