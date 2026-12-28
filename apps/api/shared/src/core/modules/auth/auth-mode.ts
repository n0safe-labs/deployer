import type { ApiEnv } from '@deployer/env'
import type { EnvironmentShape } from '@deployer/environment'

import type { PurposeKeyRing } from '../node-state/purpose-keys'

/**
 * Who owns the Better Auth SERVER in this process.
 *
 * ── WHY A MODE, NOT A GUESS ─────────────────────────────────────────────────
 * Better Auth is built from a database, and the auth tables (`user`, `session`,
 * `apikey`, `passkey`, …) are identity-owned. Every service has its own
 * database (database-per-service is mandatory), so a non-identity process
 * cannot build one: the rows are not there. The mode is therefore explicit
 * config, never inferred from "does a secret exist" or "did the constructor
 * work": a missing setting must fail the boot with an actionable message, not
 * serve anonymous requests.
 *
 * `remote` means this process NEVER builds a Better Auth instance. It asks
 * identity through `identityInternalContract.introspect`, forwarding the
 * caller's own credential.
 */
export type AuthMode =
    | { readonly kind: 'local' }
    | { readonly kind: 'remote'; readonly url: string }

const IDENTITY_SERVICE = 'identity'

/**
 * The three validated settings this decision reads, taken as plain values.
 *
 * Values rather than `EnvService`: the typed reader's generic `get` is invariant over its
 * key union, so a structural `{ get(key) }` cannot accept it — and the boot rule must stay
 * a pure function a spec can call.
 */
export type AuthModeEnv = {
    readonly AUTH_PROVIDER?: unknown
    readonly AUTH_SERVICE_URL?: unknown
    readonly DB_SERVICE?: unknown
}

/** The three settings, read out of the validated app environment once at the composition root. */
export function authModeEnvOf(
    env: EnvironmentShape<ApiEnv>
): AuthModeEnv {
    return {
        AUTH_PROVIDER: env.get('AUTH_PROVIDER'),
        AUTH_SERVICE_URL: env.get('AUTH_SERVICE_URL'),
        DB_SERVICE: env.get('DB_SERVICE'),
    }
}

const isHttpUrl = (value: string): boolean =>
    value.startsWith('http://') || value.startsWith('https://')

/**
 * The mode this process must run, from its validated environment.
 *
 * Every branch that cannot work throws at boot:
 * - `remote` without `AUTH_SERVICE_URL`: there is nothing to ask.
 * - `remote` on identity: identity IS the authority; it keeps the local server.
 * - `local` on any defined non-identity `DB_SERVICE`: this process has no auth tables.
 * - any other `AUTH_PROVIDER` value: a typo must not silently pick one.
 *
 * A process with no `DB_SERVICE` and local auth stays allowed (tests/orchestrator);
 * remote modules still require `remote` at composition time.
 */
export function authModeFromEnv(env: AuthModeEnv): AuthMode {
    const provider = env.AUTH_PROVIDER

    if (provider === 'remote') {
        const url = env.AUTH_SERVICE_URL
        if (typeof url !== 'string' || url === '') {
            throw new Error(
                'AUTH_PROVIDER=remote requires AUTH_SERVICE_URL (identity’s base URL, e.g. http://svc-identity:3102)'
            )
        }
        if (!isHttpUrl(url)) {
            throw new Error(
                'AUTH_SERVICE_URL must start with http:// or https://'
            )
        }
        if (env.DB_SERVICE === IDENTITY_SERVICE) {
            throw new Error(
                'DB_SERVICE=identity keeps local auth: identity is the auth authority. Set AUTH_PROVIDER=local (or unset it) for identity.'
            )
        }
        return { kind: 'remote', url: url.replace(/\/+$/u, '') }
    }

    if (provider !== undefined && provider !== 'local') {
        throw new Error(
            'AUTH_PROVIDER must be "local" or "remote" (an unsupported value was set)'
        )
    }

    const dbService = env.DB_SERVICE
    if (dbService !== undefined && dbService !== IDENTITY_SERVICE) {
        throw new Error(
            `DB_SERVICE=${String(dbService)}: this process's own database has no auth tables. Set AUTH_PROVIDER=remote and AUTH_SERVICE_URL.`
        )
    }

    return { kind: 'local' }
}

/**
 * Audit label for the claim identity verifies: which process asked.
 *
 * Prefers the deployed service name; a compose install names it in
 * `SERVICE_NAME`/`OTEL_SERVICE_NAME`. Never a secret.
 */
export function authClientSource(env: AuthModeEnv): string {
    // An empty value is "not set" here: compose renders an unset `${VAR:-}` as `''`.
    const serviceName = process.env.SERVICE_NAME
    const otelName = process.env.OTEL_SERVICE_NAME
    const deployed =
        serviceName !== undefined && serviceName !== ''
            ? serviceName
            : otelName
    if (typeof deployed === 'string' && deployed !== '') return deployed

    const dbService = env.DB_SERVICE
    return typeof dbService === 'string' && dbService !== ''
        ? `svc-${dbService}`
        : 'svc-api'
}

/**
 * Fail boot when remote mode has no usable session key ring to verify session tokens.
 *
 * Remote mode verifies explicit EdDSA session tokens locally; a missing ring or
 * empty current key would make every request unverifiable, so it is refused at
 * composition time rather than discovered per request.
 */
export function assertRemoteSessionKeyRing(
    ring: {
        readonly current?: unknown
        readonly generation?: unknown
        readonly previous?: unknown
    } | null
): asserts ring is PurposeKeyRing {
    if (ring === null) {
        throw new Error(
            'Cannot enable AUTH_PROVIDER=remote: node has no session purpose key to verify session tokens'
        )
    }
    if (
        typeof ring.generation !== 'number' ||
        !Number.isSafeInteger(ring.generation) ||
        ring.generation < 1
    ) {
        throw new Error(
            'Cannot enable AUTH_PROVIDER=remote: the session purpose key ring has an invalid generation; generation must be a positive integer'
        )
    }
    if (typeof ring.current !== 'string' || ring.current.trim() === '') {
        throw new Error(
            'Cannot enable AUTH_PROVIDER=remote: the session purpose key ring has an empty current key; cannot verify session tokens'
        )
    }
}

/**
 * The module options a factory must provide: `null` in remote mode.
 *
 * The `null` is the PIN: `buildLocal` is not called at all, so no DB-backed
 * Better Auth instance is constructed and `/api/auth/**` is not mounted.
 */
export async function resolveAuthModuleOptions<T>(
    mode: AuthMode,
    buildLocal: () => Promise<T>
): Promise<T | null> {
    return mode.kind === 'remote' ? null : buildLocal()
}
