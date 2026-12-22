import { Context, Effect } from 'effect'
import z from 'zod/v4'

import { apiServiceUrl } from '@deployer/env'
import {
    RUNTIME_SUBJECT_HEADER,
    WORKLOAD_ASSERTION_HEADER,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
} from './runtime-domain-gateway.service'

import type { RuntimeQuotaConfig } from './runtime-quota.service'
import type { NodeState } from '../../node/services/node-state/node-state.service'

export type RuntimeGovernanceUnavailableReason =
    | 'network'
    | 'timeout'
    | 'aborted'
    | 'invalid_response'
    | 'assertion_unavailable'
    | 'http_status'

/** The node-signed quota policy lookup could not be completed. */
export class RuntimeGovernanceUnavailableError extends Error {
    constructor(readonly reason: RuntimeGovernanceUnavailableReason) {
        super(`Runtime governance policy source is unavailable (${reason})`)
        this.name = 'RuntimeGovernanceUnavailableError'
    }
}

export type RuntimeQuotaScopeKind =
    'organization' | 'project' | 'environment' | 'service' | 'workload'

export type RuntimeQuotaEffectivePolicy = {
    readonly config: RuntimeQuotaConfig
    readonly source: 'policy' | 'default'
    readonly policyId: string | null
    readonly scopeKind: RuntimeQuotaScopeKind | null
    readonly scopeRef: string | null
    readonly revision: number | null
}

const quotaConfigSchema = z.object({
    requestWindowMs: z.number().int().positive(),
    requestMax: z.number().int().positive(),
    mutationWindowMs: z.number().int().positive(),
    mutationMax: z.number().int().positive(),
    maxConcurrency: z.number().int().positive(),
    maxStreams: z.number().int().positive(),
    leaseRetryAfterMs: z.number().int().nonnegative(),
})

const effectivePolicySchema = z.object({
    config: quotaConfigSchema,
    source: z.enum(['policy', 'default']),
    policyId: z.string().min(1).nullable(),
    scopeKind: z
        .enum(['organization', 'project', 'environment', 'service', 'workload'])
        .nullable(),
    scopeRef: z.string().min(1).nullable(),
    revision: z.number().int().positive().nullable(),
})

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export type RuntimeGovernanceGatewayOptions = {
    readonly origin?: string
    readonly fetchImpl?: FetchLike
    readonly timeoutMs?: number
    readonly mintAssertion?: (
        call: RuntimeDomainCall
    ) => Effect.Effect<string, unknown>
}

export type RuntimeGovernanceGatewayShape = {
    readonly effectiveQuotaPolicy: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeQuotaEffectivePolicy,
        RuntimeGovernanceUnavailableError,
        RuntimeDomainGateway | NodeState
    >
}

const DEFAULT_TIMEOUT_MS = 5_000

export class RuntimeGovernanceGateway extends Context.Service<
    RuntimeGovernanceGateway,
    RuntimeGovernanceGatewayShape
>()('node-agent/RuntimeGovernanceGateway') {
    static readonly live = class RuntimeGovernanceGatewayImpl implements RuntimeGovernanceGatewayShape {
        private readonly fetchImpl: FetchLike
        private readonly timeoutMs: number

        constructor(
            private readonly options: RuntimeGovernanceGatewayOptions = {}
        ) {
            this.fetchImpl =
                options.fetchImpl ??
                ((input, init) => globalThis.fetch(input, init))
            const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
            if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
                throw new RangeError(
                    'RuntimeGovernanceGateway: timeoutMs must be a positive finite number'
                )
            }
            this.timeoutMs = timeoutMs
        }

        private origin(): string {
            const configured = this.options.origin?.trim()
            if (configured !== undefined && configured !== '')
                return configured.replace(/\/+$/u, '')
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- domain origin input
            const fromEnv = process.env.DEPLOYER_APP_ORIGIN_RUNTIME?.trim()
            const raw =
                fromEnv !== undefined && fromEnv !== ''
                    ? fromEnv
                    : apiServiceUrl('runtime')
            return raw.replace(/\/+$/u, '')
        }

        private mint(
            call: RuntimeDomainCall
        ): Effect.Effect<
            string,
            RuntimeGovernanceUnavailableError,
            RuntimeDomainGateway | NodeState
        > {
            if (this.options.mintAssertion !== undefined) {
                return this.options
                    .mintAssertion(call)
                    .pipe(
                        Effect.mapError(
                            () =>
                                new RuntimeGovernanceUnavailableError(
                                    'assertion_unavailable'
                                )
                        )
                    )
            }
            return Effect.gen(function* () {
                const gateway = yield* RuntimeDomainGateway
                return yield* gateway.mintAssertion(call, 'runtime', [])
            }).pipe(
                Effect.mapError(
                    () =>
                        new RuntimeGovernanceUnavailableError(
                            'assertion_unavailable'
                        )
                )
            )
        }

        effectiveQuotaPolicy(
            call: RuntimeDomainCall
        ): ReturnType<RuntimeGovernanceGatewayShape['effectiveQuotaPolicy']> {
            return Effect.gen({ self: this }, function* () {
                const assertion = yield* this.mint(call)
                const timeoutSignal = AbortSignal.timeout(this.timeoutMs)
                const signal =
                    call.signal === undefined
                        ? timeoutSignal
                        : AbortSignal.any([call.signal, timeoutSignal])
                const headers: Record<string, string> = {
                    accept: 'application/json',
                    [WORKLOAD_ASSERTION_HEADER]: assertion,
                    'x-request-id': call.requestId,
                }
                if (
                    typeof call.traceparent === 'string' &&
                    call.traceparent.trim() !== ''
                ) {
                    headers.traceparent = call.traceparent
                }
                if (
                    typeof call.subjectId === 'string' &&
                    call.subjectId.trim() !== ''
                ) {
                    headers[RUNTIME_SUBJECT_HEADER] = call.subjectId
                }
                const response = yield* Effect.tryPromise({
                    try: () =>
                        this.fetchImpl(
                            `${this.origin()}/app/v1/runtime/quota-policy`,
                            {
                                method: 'GET',
                                headers,
                                signal,
                                redirect: 'error',
                            }
                        ),
                    catch: (error) => {
                        if (call.signal?.aborted === true)
                            return new RuntimeGovernanceUnavailableError(
                                'aborted'
                            )
                        if (timeoutSignal.aborted)
                            return new RuntimeGovernanceUnavailableError(
                                'timeout'
                            )
                        const name =
                            typeof error === 'object' &&
                            error !== null &&
                            'name' in error &&
                            typeof error.name === 'string'
                                ? error.name
                                : ''
                        return new RuntimeGovernanceUnavailableError(
                            name === 'TimeoutError' || name === 'AbortError'
                                ? 'timeout'
                                : 'network'
                        )
                    },
                })
                if (!response.ok) {
                    return yield* Effect.fail(
                        new RuntimeGovernanceUnavailableError('http_status')
                    )
                }
                const text = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await response.text()
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () =>
                        new RuntimeGovernanceUnavailableError('network'),
                })
                let parsed: unknown
                try {
                    parsed = JSON.parse(text)
                } catch {
                    return yield* Effect.fail(
                        new RuntimeGovernanceUnavailableError(
                            'invalid_response'
                        )
                    )
                }
                const result = effectivePolicySchema.safeParse(parsed)
                if (!result.success) {
                    return yield* Effect.fail(
                        new RuntimeGovernanceUnavailableError(
                            'invalid_response'
                        )
                    )
                }
                return result.data
            })
        }
    }
}
