import { Context, Duration, Effect } from 'effect'

const ALLOWED_PROTOCOLS = new Set(['ws:', 'wss:', 'http:', 'https:'])
const FORBIDDEN_ADDRESS_PATTERN = /[\s\0]/

const DEFAULT_PROBE_TIMEOUT_MS = 1_500

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export function healthUrlForReplicaAddress(address: string): string | null {
    if (typeof address !== 'string' || address.length === 0) return null
    if (FORBIDDEN_ADDRESS_PATTERN.test(address)) return null
    let parsed: URL
    try {
        parsed = new URL(address)
    } catch {
        return null
    }
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) return null
    if (parsed.username !== '' || parsed.password !== '') return null
    if (parsed.hostname === '') return null

    const protocol =
        parsed.protocol === 'ws:'
            ? 'http:'
            : parsed.protocol === 'wss:'
              ? 'https:'
              : parsed.protocol
    return `${protocol}//${parsed.host}/health/ready`
}

export type RuntimeDiscoveryHealthShape = {
    readonly probe: (address: string) => Effect.Effect<boolean>
}

export class RuntimeDiscoveryHealthImpl implements RuntimeDiscoveryHealthShape {
    private readonly fetchImpl: FetchLike
    private readonly timeoutMs: number

    constructor(
        options: {
            readonly fetchImpl?: FetchLike
            readonly timeoutMs?: number
        } = {}
    ) {
        this.fetchImpl =
            options.fetchImpl ??
            ((input, init) => globalThis.fetch(input, init))
        this.timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS
        if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0) {
            throw new RangeError(
                'RuntimeDiscoveryHealth: timeoutMs must be a positive finite number.'
            )
        }
    }

    probe(address: string): Effect.Effect<boolean> {
        const url = healthUrlForReplicaAddress(address)
        if (url === null) return Effect.succeed(false)

        return Effect.promise(async () => {
            try {
                const response = await this.fetchImpl(url, {
                    method: 'GET',
                    headers: { accept: 'application/json' },
                    redirect: 'error',
                    signal: AbortSignal.timeout(this.timeoutMs),
                })
                return response.ok
            } catch {
                return false
            }
        })
    }
}

export class RuntimeDiscoveryHealth extends Context.Service<
    RuntimeDiscoveryHealth,
    RuntimeDiscoveryHealthShape
>()('node-agent/RuntimeDiscoveryHealth') {
    static readonly live = RuntimeDiscoveryHealthImpl
}

export class RuntimeDiscoveryWaitTimeoutError extends Error {
    readonly code = 'DISCOVERY_WAIT_TIMEOUT' as const
    readonly service: string
    readonly timeoutMs: number

    constructor(service: string, timeoutMs: number) {
        super(
            `Discovery service "${service}" did not become ready within ${String(timeoutMs)}ms.`
        )
        this.name = 'RuntimeDiscoveryWaitTimeoutError'
        this.service = service
        this.timeoutMs = timeoutMs
    }
}

export type RuntimeDiscoveryWaitAttempt<R = never> = () => Effect.Effect<
    { readonly healthy: boolean } | null,
    unknown,
    R
>

export type WaitForDiscoveryInput<R = never> = {
    readonly service: string
    readonly timeoutMs: number
    readonly pollIntervalMs: number
    readonly attempt: RuntimeDiscoveryWaitAttempt<R>
    readonly now?: () => number
}

export function waitForDiscoveryService<
    T extends { readonly healthy: boolean },
    R = never,
>(
    input: Omit<WaitForDiscoveryInput<R>, 'attempt'> & {
        attempt: () => Effect.Effect<T | null, unknown, R>
    }
): Effect.Effect<T, RuntimeDiscoveryWaitTimeoutError, R> {
    if (
        typeof input.timeoutMs !== 'number' ||
        !Number.isFinite(input.timeoutMs) ||
        input.timeoutMs <= 0
    ) {
        throw new RangeError(
            'waitForDiscoveryService: timeoutMs must be a positive finite number.'
        )
    }
    if (
        typeof input.pollIntervalMs !== 'number' ||
        !Number.isFinite(input.pollIntervalMs) ||
        input.pollIntervalMs <= 0
    ) {
        throw new RangeError(
            'waitForDiscoveryService: pollIntervalMs must be a positive finite number.'
        )
    }

    const now = input.now ?? (() => Date.now())
    const attempt = input.attempt

    return Effect.gen(function* () {
        const startedAt = now()
        for (;;) {
            const result = yield* attempt().pipe(
                Effect.catch(() => Effect.succeed(null))
            )
            if (result !== null) {
                if (result.healthy) return result
            }

            const elapsed = now() - startedAt
            if (elapsed >= input.timeoutMs) {
                return yield* Effect.fail(
                    new RuntimeDiscoveryWaitTimeoutError(
                        input.service,
                        input.timeoutMs
                    )
                )
            }
            const remaining = input.timeoutMs - elapsed
            yield* Effect.sleep(
                Duration.millis(Math.min(input.pollIntervalMs, remaining))
            )
        }
    })
}
