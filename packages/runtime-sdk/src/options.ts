import { readFileSync } from 'node:fs'

import type { FetchLike } from './fetch'

/** The socket the node agent mounts into the workload. */
export const DEFAULT_SOCKET_PATH = '/run/deployer-runtime/runtime.sock'

/** The file alternative to the injected `DEPLOYER_RUNTIME_TOKEN`. */
export const DEFAULT_TOKEN_FILE = '/run/deployer-runtime/token'

/**
 * The deadline for a response's headers; `0` disables it. A streaming body
 * (SSE) that outlives the deadline is not cut.
 */
export const DEFAULT_TIMEOUT_MS = 30_000

/** The protocol major this SDK speaks. */
export const RUNTIME_PROTOCOL_VERSION = 1

export type RuntimeClientOptions = {
    /** Overrides `DEPLOYER_RUNTIME_SOCKET`. */
    readonly socketPath?: string
    /** Overrides `DEPLOYER_RUNTIME_TOKEN`; wins over `tokenFile`. */
    readonly token?: string
    /** File to read the token from when no explicit token is given. */
    readonly tokenFile?: string
    /**
     * Deadline for response headers in milliseconds; `0` disables it. A
     * streaming body (SSE) that outlives the deadline is not cut.
     */
    readonly timeoutMs?: number
    /** A custom fetch for tests or instrumentation; the client defaults it. */
    readonly fetch?: FetchLike
}

export type RuntimeEnvironment = {
    readonly platform: string | undefined
    readonly socketPath: string | undefined
    readonly token: string | undefined
    readonly protocol: string | undefined
    readonly serviceId: string | undefined
    readonly projectId: string | undefined
    readonly environment: string | undefined
}

const defined = (value: string | undefined): string | undefined => {
    if (value === undefined) return undefined
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
}

/**
 * Read the platform-injected environment. Presence of the socket is the
 * contract: absent means the app is not running on Deployer, and callers
 * decide that; this reader never throws.
 */
export function readRuntimeEnvironment(
    env: NodeJS.ProcessEnv = process.env
): RuntimeEnvironment {
    return {
        platform: defined(env.DEPLOYER_PLATFORM),
        socketPath: defined(env.DEPLOYER_RUNTIME_SOCKET),
        token: defined(env.DEPLOYER_RUNTIME_TOKEN),
        protocol: defined(env.DEPLOYER_RUNTIME_PROTOCOL),
        serviceId: defined(env.DEPLOYER_SERVICE_ID),
        projectId: defined(env.DEPLOYER_PROJECT_ID),
        environment: defined(env.DEPLOYER_ENVIRONMENT),
    }
}

export type ResolvedRuntimeOptions = {
    /** The configured socket, or `DEFAULT_SOCKET_PATH`. */
    readonly socketPath: string
    /** True only when an option or `DEPLOYER_RUNTIME_SOCKET` supplied it. */
    readonly socketConfigured: boolean
    /**
     * The explicit option or environment token. Never read from `tokenFile`
     * here: the file is per-call, so rotation is picked up.
     */
    readonly token: string | undefined
    readonly tokenFile: string
    readonly timeoutMs: number
    /** The raw declared protocol, kept for the mismatch error. */
    readonly protocolDeclared: string | undefined
    readonly protocolVersion: number
    readonly platform: string | undefined
    readonly serviceId: string | undefined
    readonly projectId: string | undefined
    readonly environment: string | undefined
}

/**
 * Merge options over the environment. Protocol validation is deliberately
 * left to the client so `isAvailable()` stays a safe synchronous predicate.
 */
export function resolveRuntimeOptions(
    options: RuntimeClientOptions = {},
    env?: NodeJS.ProcessEnv
): ResolvedRuntimeOptions {
    const environment = readRuntimeEnvironment(env)

    if (
        options.timeoutMs !== undefined &&
        (!Number.isFinite(options.timeoutMs) || options.timeoutMs < 0)
    ) {
        throw new TypeError(
            'RuntimeClient: timeoutMs must be a non-negative number.'
        )
    }

    if (
        options.socketPath !== undefined &&
        defined(options.socketPath) === undefined
    ) {
        throw new TypeError('RuntimeClient: socketPath must not be empty.')
    }
    if (
        options.tokenFile !== undefined &&
        defined(options.tokenFile) === undefined
    ) {
        throw new TypeError('RuntimeClient: tokenFile must not be empty.')
    }

    const optionSocketPath = defined(options.socketPath)
    const socketPath =
        optionSocketPath ?? environment.socketPath ?? DEFAULT_SOCKET_PATH
    // A default path is not a declaration: only an option or the injected env
    // value proves the app is on Deployer.
    const socketConfigured =
        optionSocketPath !== undefined || environment.socketPath !== undefined

    // An explicit empty token means "no token" rather than an error: a caller
    // can pass an optional env lookup through without branching first.
    const token = defined(options.token) ?? environment.token
    const tokenFile = defined(options.tokenFile) ?? DEFAULT_TOKEN_FILE
    const protocolDeclared = environment.protocol
    // An absent declaration means "speaks this SDK's version"; a malformed or
    // different one stays as parsed so the client can reject it.
    const protocolVersion =
        protocolDeclared === undefined
            ? RUNTIME_PROTOCOL_VERSION
            : Number.parseInt(protocolDeclared, 10)

    return {
        socketPath,
        socketConfigured,
        token,
        tokenFile,
        timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        protocolDeclared,
        protocolVersion,
        platform: environment.platform,
        serviceId: environment.serviceId,
        projectId: environment.projectId,
        environment: environment.environment,
    }
}

/**
 * Read a token file synchronously because `isAvailable()` is a synchronous
 * predicate. A missing, unreadable or empty file simply means "no token from
 * this source"; the content is never part of an error.
 */
export function readTokenFile(path: string): string | undefined {
    try {
        const token = readFileSync(path, 'utf8').trim()
        return token === '' ? undefined : token
    } catch {
        return undefined
    }
}
