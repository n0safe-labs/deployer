import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import { apiServiceUrl } from '@deployer/env'
import {
    GATEWAY_NODE_ASSERTION_HEADER,
    runtimeGatewayAppInstanceVerifySchema,
    signGatewayNodeAssertion,
    type RuntimeGatewayAppInstanceVerifyInput,
} from '@deployer/runtime-app-contracts'

import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'

import { RuntimeGatewayError } from './runtime-gateway.errors'
import {
    GATEWAY_APP_INSTANCE_VERIFIER_DEPENDENCY,
    GATEWAY_APP_INSTANCE_VERIFIER_MANUAL_PATH,
    GATEWAY_APP_INSTANCE_VERIFIER_UNAVAILABLE_CODE,
} from './runtime-gateway.rules'

export type RuntimeGatewayAppInstanceIdentity = {
    readonly appInstanceId: string
    readonly label: string
    readonly kind: 'managed' | 'external'
    readonly scopes: readonly string[]
    readonly tokenGeneration: number
    readonly expiresAt: string
}

export type RuntimeGatewayAppInstanceVerification =
    | {
          readonly ok: true
          readonly instance: RuntimeGatewayAppInstanceIdentity
      }
    | { readonly ok: false; readonly reason: string }

export type RuntimeGatewayAppInstanceVerifierInput = {
    readonly token: string
    readonly requestId?: string
    readonly signal?: AbortSignal
}

export type RuntimeGatewayAppInstanceVerifierShape = {
    readonly verify: (
        input: RuntimeGatewayAppInstanceVerifierInput
    ) => Effect.Effect<
        RuntimeGatewayAppInstanceVerification,
        RuntimeGatewayError,
        NodeState | NodeIdentity
    >
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

type NodeStateLike = {
    readonly state: () => Effect.Effect<
        {
            readonly config: {
                readonly platformSecret: string | null
                readonly nodeId: string | null
            } | null
        },
        unknown
    >
}

const DEFAULT_TIMEOUT_MS = 5_000

export type RuntimeGatewayAppInstanceVerifierOptions = {
    readonly origin?: string
    readonly fetchImpl?: FetchLike
    readonly timeoutMs?: number
    /** Test seam: replace the network call while keeping schema validation. */
    readonly post?: (input: {
        readonly url: string
        readonly assertion: string
        readonly requestId: string
        readonly token: string
        readonly signal: AbortSignal
    }) => Promise<Response>
    /** Test seam: replace the whole verification with a fixed outcome. */
    readonly fake?: (
        input: RuntimeGatewayAppInstanceVerifierInput
    ) => RuntimeGatewayAppInstanceVerification
}

const unavailable = (detail: string): RuntimeGatewayError =>
    new RuntimeGatewayError({
        status: 503,
        code: 'UNAVAILABLE',
        reason: GATEWAY_APP_INSTANCE_VERIFIER_UNAVAILABLE_CODE,
        message:
            'The runtime domain app-instance token verifier is unavailable.',
        dependency: GATEWAY_APP_INSTANCE_VERIFIER_DEPENDENCY,
        manualPath: GATEWAY_APP_INSTANCE_VERIFIER_MANUAL_PATH,
        details: { cause: detail },
    })

const errorDetail = (error: unknown): string => {
    if (error instanceof Error) return error.name
    return 'unknown'
}

export class RuntimeGatewayAppInstanceVerifierLive implements RuntimeGatewayAppInstanceVerifierShape {
    private readonly fetchImpl: FetchLike
    private readonly timeoutMs: number

    constructor(
        private readonly options: RuntimeGatewayAppInstanceVerifierOptions = {}
    ) {
        this.fetchImpl =
            options.fetchImpl ??
            ((input, init) => globalThis.fetch(input, init))
        const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
            throw new RangeError(
                'RuntimeGatewayAppInstanceVerifier: timeoutMs must be a positive finite number'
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

    verify(
        input: RuntimeGatewayAppInstanceVerifierInput
    ): ReturnType<RuntimeGatewayAppInstanceVerifierShape['verify']> {
        if (this.options.fake !== undefined) {
            const fake = this.options.fake
            return Effect.sync(() => fake(input))
        }
        return Effect.gen({ self: this }, function* () {
            const nodeState = yield* NodeState
            const state = yield* (nodeState as unknown as NodeStateLike)
                .state()
                .pipe(Effect.mapError(() => unavailable('node_state')))
            const config = state.config
            const secret = config?.platformSecret
            if (typeof secret !== 'string' || secret.length === 0) {
                return yield* Effect.fail(
                    unavailable('platform_secret_missing')
                )
            }
            let nodeId = config?.nodeId
            if (typeof nodeId !== 'string' || nodeId.length === 0) {
                const identity = yield* NodeIdentity
                nodeId = identity.nodeId
            }
            if (typeof nodeId !== 'string' || nodeId.length === 0) {
                return yield* Effect.fail(unavailable('node_id_missing'))
            }

            const requestId = input.requestId ?? randomUUID()
            const assertion = signGatewayNodeAssertion(secret, {
                nodeId,
                requestId,
                jti: randomUUID(),
            })
            const url = `${this.origin()}/app/v1/runtime/gateway/app-instance/verify`
            const timeoutSignal = AbortSignal.timeout(this.timeoutMs)
            const signal =
                input.signal === undefined
                    ? timeoutSignal
                    : AbortSignal.any([input.signal, timeoutSignal])

            const response = yield* Effect.tryPromise({
                try: async () => {
                    if (this.options.post !== undefined) {
                        return await this.options.post({
                            url,
                            assertion,
                            requestId,
                            token: input.token,
                            signal,
                        })
                    }
                    return await this.fetchImpl(url, {
                        method: 'POST',
                        headers: {
                            accept: 'application/json',
                            'content-type': 'application/json',
                            [GATEWAY_NODE_ASSERTION_HEADER]: assertion,
                            'x-request-id': requestId,
                        },
                        body: JSON.stringify({ token: input.token }),
                        signal,
                        redirect: 'error',
                    })
                },
                catch: (error) => unavailable(`fetch_${errorDetail(error)}`),
            })

            if (!response.ok) {
                return yield* Effect.fail(
                    unavailable(`http_${String(response.status)}`)
                )
            }

            const body = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await response.json()
                    signal.throwIfAborted()
                    return result
                },
                catch: () => unavailable('invalid_response'),
            })
            const parsed = runtimeGatewayAppInstanceVerifySchema.safeParse(body)
            if (!parsed.success) {
                return yield* Effect.fail(
                    unavailable('invalid_response_schema')
                )
            }
            if (!parsed.data.ok) {
                return { ok: false as const, reason: parsed.data.reason }
            }
            return {
                ok: true as const,
                instance: {
                    appInstanceId: parsed.data.appInstanceId,
                    label: parsed.data.label,
                    kind: parsed.data.kind,
                    scopes: parsed.data.scopes,
                    tokenGeneration: parsed.data.tokenGeneration,
                    expiresAt: parsed.data.expiresAt,
                },
            }
        })
    }
}

/** Injectable fake for service tests. */
export function createRuntimeGatewayAppInstanceVerifierFake(
    result:
        | RuntimeGatewayAppInstanceVerification
        | ((
              input: RuntimeGatewayAppInstanceVerifierInput
          ) => RuntimeGatewayAppInstanceVerification)
): RuntimeGatewayAppInstanceVerifierShape {
    return {
        verify: (input) =>
            Effect.sync(() =>
                typeof result === 'function' ? result(input) : result
            ),
    }
}

export class RuntimeGatewayAppInstanceVerifier extends Context.Service<
    RuntimeGatewayAppInstanceVerifier,
    RuntimeGatewayAppInstanceVerifierShape
>()('node-agent/RuntimeGatewayAppInstanceVerifier') {
    static readonly live = RuntimeGatewayAppInstanceVerifierLive
}

export type { RuntimeGatewayAppInstanceVerifyInput }
