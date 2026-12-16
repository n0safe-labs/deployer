import type {
    SecretRotationPolicyStatus,
    SecretRotationTargetKind,
} from '@deployer/schema/global/runtime/secret-rotation'

/**
 * The pure decisions of scheduled secret rotation.
 *
 * Everything in this file takes values and returns a value: due-or-not, how long
 * to back off, whether the scheduler lease is stale, and the shell command an
 * engine needs to change a password. The engine, the scheduler and the specs
 * all read the same functions, so "due" and "stale" cannot mean two things.
 */

/** How often a replica tries to become the leader and run due policies. */
export const SECRET_ROTATION_TICK_MS = 30_000

/** The shortest interval the 30-second tick can honour coherently. */
export const SECRET_ROTATION_MIN_INTERVAL_SECONDS = 60

/** First retry after a failed rotation. */
export const SECRET_ROTATION_BASE_BACKOFF_MS = 60_000

/** A failed rotation never retries more often than this, and never waits longer than 6h. */
export const SECRET_ROTATION_MAX_BACKOFF_MS = 6 * 60 * 60 * 1000

/**
 * How long after the last successful tick the scheduler is still healthy.
 * Two tick periods plus a margin: one lost tick is a hiccup, two is DOWN.
 */
export const SECRET_ROTATION_STALE_GRACE_SECONDS = 120

/** The typed target a policy's `target_ref` jsonb decodes to. */
export type RotationTarget =
    | {
          readonly kind: 'environment_variable'
          readonly projectId: string
          readonly environmentId: string
          readonly variableId: string
      }
    | { readonly kind: 'api_key'; readonly apiKeyId: string }
    | { readonly kind: 'managed_database_user'; readonly databaseId: string }
    | {
          readonly kind: 'provider_credential'
          readonly provider: string
          readonly credentialRef: string
      }

export type ParsedRotationTarget =
    | { readonly ok: true; readonly target: RotationTarget }
    | { readonly ok: false; readonly reason: string }

const UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** Better Auth ids are opaque tokens; only URL-safe text may reach a path parameter. */
const OPAQUE_ID = /^[A-Za-z0-9_-]{1,128}$/

const PROVIDER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/

const required = (ref: Record<string, string>, key: string): string | null => {
    const value = ref[key]
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length === 0 ? null : trimmed
}

/**
 * Decode and validate a policy's target ids for its kind.
 *
 * The contract accepts a record so one `targetRef` column can address four
 * kinds; this is the ONE place that decides which keys a kind needs and that a
 * value may safely reach a URL or a shell command.
 */
export function parseRotationTarget(
    kind: SecretRotationTargetKind,
    ref: Record<string, string>
): ParsedRotationTarget {
    switch (kind) {
        case 'environment_variable': {
            const projectId = required(ref, 'projectId')
            const environmentId = required(ref, 'environmentId')
            const variableId = required(ref, 'variableId')
            if (
                projectId === null ||
                environmentId === null ||
                variableId === null
            ) {
                return {
                    ok: false,
                    reason: 'targetRef needs projectId, environmentId and variableId',
                }
            }
            if (
                !UUID.test(projectId) ||
                !UUID.test(environmentId) ||
                !UUID.test(variableId)
            ) {
                return {
                    ok: false,
                    reason: 'projectId, environmentId and variableId must be UUIDs',
                }
            }
            return {
                ok: true,
                target: {
                    kind,
                    projectId,
                    environmentId,
                    variableId,
                },
            }
        }
        case 'api_key': {
            const apiKeyId = required(ref, 'apiKeyId')
            if (apiKeyId === null) {
                return { ok: false, reason: 'targetRef.apiKeyId is required' }
            }
            if (!OPAQUE_ID.test(apiKeyId)) {
                return {
                    ok: false,
                    reason: 'targetRef.apiKeyId is not a URL-safe key id',
                }
            }
            return { ok: true, target: { kind, apiKeyId } }
        }
        case 'managed_database_user': {
            const databaseId = required(ref, 'databaseId')
            if (databaseId === null) {
                return {
                    ok: false,
                    reason: 'targetRef.databaseId is required',
                }
            }
            if (!UUID.test(databaseId)) {
                return {
                    ok: false,
                    reason: 'targetRef.databaseId must be a UUID',
                }
            }
            return { ok: true, target: { kind, databaseId } }
        }
        case 'provider_credential': {
            const provider = required(ref, 'provider')
            const credentialRef = required(ref, 'credentialRef')
            if (provider === null || credentialRef === null) {
                return {
                    ok: false,
                    reason: 'targetRef needs provider and credentialRef',
                }
            }
            if (!PROVIDER_NAME.test(provider)) {
                return {
                    ok: false,
                    reason: 'targetRef.provider is not a provider name',
                }
            }
            return {
                ok: true,
                target: { kind, provider, credentialRef },
            }
        }
    }
}

/**
 * Why a target kind can never be rotated by the platform, in the words the
 * policy stores as `unsupported_reason`. `null` means "this kind has an adapter".
 */
export function unsupportedKindReason(
    _kind: SecretRotationTargetKind
): string | null {
    // Every kind has an adapter. A provider credential delegates to the
    // configured Vault/Infisical write client and reports its own typed refusal
    // when the provider is missing or the reference cannot be written.
    return null
}

/** `now + intervalSeconds`, the next due time after a successful rotation. */
export function nextRotationAt(now: Date, intervalSeconds: number): Date {
    const seconds = Math.max(
        SECRET_ROTATION_MIN_INTERVAL_SECONDS,
        Math.floor(intervalSeconds)
    )
    return new Date(now.getTime() + seconds * 1000)
}

/** When the credential a run issued stops being current. */
export function leaseExpiresAt(
    now: Date,
    intervalSeconds: number,
    leaseTtlSeconds: number
): Date {
    const seconds =
        leaseTtlSeconds > 0 ? leaseTtlSeconds : Math.max(1, intervalSeconds)
    return new Date(now.getTime() + seconds * 1000)
}

/** One rotation per policy per tick: only active, enabled and due policies run. */
export function isPolicyDue(
    policy: {
        readonly status: SecretRotationPolicyStatus
        readonly enabled: boolean
        readonly nextRotationAt: Date | null
    },
    now: Date
): boolean {
    if (policy.status !== 'active' || !policy.enabled) return false
    if (policy.nextRotationAt === null) return false
    return policy.nextRotationAt.getTime() <= now.getTime()
}

/**
 * Exponential backoff with a ceiling. `attempt` is the run's 1-based attempt
 * number, so the first failure waits one minute, not two.
 */
export function backoffDelayMs(attempt: number): number {
    const exponent = Math.min(Math.max(1, attempt) - 1, 20)
    return Math.min(
        SECRET_ROTATION_BASE_BACKOFF_MS * 2 ** exponent,
        SECRET_ROTATION_MAX_BACKOFF_MS
    )
}

/** When the next retry is due after a failed attempt. */
export function nextAttemptAt(now: Date, attempt: number): Date {
    return new Date(now.getTime() + backoffDelayMs(attempt))
}

/** A failed run's number: the previous attempt + 1, or 1 for the first. */
export function attemptNumber(previousAttempts: number): number {
    return Math.max(0, Math.floor(previousAttempts)) + 1
}

export type SchedulerStateView = {
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | null
    readonly lastTickAt: Date | null
    readonly lastSuccessAt: Date | null
    readonly lastError: string | null
}

export type RotationHealthStatus = 'healthy' | 'stale' | 'never_ran'

export type RotationHealthDecision = {
    readonly status: RotationHealthStatus
    /** A safe sentence for the operator; null only when healthy. */
    readonly reason: string | null
}

/**
 * The scheduler's health from persisted state.
 *
 * `last_success_at` is the ONLY freshness proof. A leader that acquired the
 * lease and then hung keeps `last_tick_at` moving (or not), but it cannot fake a
 * finished cycle; an expired lease is DOWN even before the grace elapses.
 */
export function evaluateRotationHealth(
    state: SchedulerStateView,
    now: Date,
    graceSeconds: number = SECRET_ROTATION_STALE_GRACE_SECONDS
): RotationHealthDecision {
    if (
        state.leaseOwner === null &&
        state.lastTickAt === null &&
        state.lastSuccessAt === null
    ) {
        return {
            status: 'never_ran',
            reason: 'the rotation scheduler has not ticked yet',
        }
    }

    if (
        state.leaseExpiresAt !== null &&
        state.leaseExpiresAt.getTime() < now.getTime()
    ) {
        return {
            status: 'stale',
            reason: `the rotation lease expired at ${state.leaseExpiresAt.toISOString()}; no replica is ticking`,
        }
    }

    if (state.lastSuccessAt === null) {
        // A live, unexpired lease means a replica is in its FIRST cycle: there is
        // no success yet, but there is also no evidence of a dead scheduler.
        // `last_tick_at` is not treated as freshness — it only says "not yet".
        if (
            state.leaseExpiresAt !== null &&
            state.leaseExpiresAt.getTime() >= now.getTime()
        ) {
            return {
                status: 'never_ran',
                reason: 'the rotation scheduler is in its first cycle',
            }
        }
        return {
            status: 'stale',
            reason: 'no rotation tick has ever completed',
        }
    }

    const ageMs = now.getTime() - state.lastSuccessAt.getTime()
    if (ageMs > graceSeconds * 1000) {
        return {
            status: 'stale',
            reason: `the last successful rotation tick was ${String(
                Math.round(ageMs / 1000)
            )}s ago (grace ${String(graceSeconds)}s)`,
        }
    }

    return { status: 'healthy', reason: null }
}

/** The alert a health transition deserves, and only the first time it happens. */
export function healthTransition(
    previous: RotationHealthStatus | null,
    next: RotationHealthStatus
): 'stale' | 'recovered' | null {
    if (next === 'stale' && previous !== 'stale') return 'stale'
    if (next === 'healthy' && previous === 'stale') return 'recovered'
    return null
}

/** A lease is expired when its `expires_at` has passed and it is still active. */
export function leaseIsExpired(
    lease: { readonly status: string; readonly expiresAt: Date },
    now: Date
): boolean {
    return (
        lease.status === 'active' && lease.expiresAt.getTime() <= now.getTime()
    )
}

export type ManagedDatabasePasswordCommand =
    | { readonly supported: true; readonly command: string[] }
    | { readonly supported: false; readonly reason: string }

/** The engines whose user password this platform can change in place. */
const PASSWORD_ENGINES = [
    'postgres',
    'mysql',
    'mariadb',
    'mongodb',
    'redis',
] as const

/**
 * The exact command that changes a managed database user's password.
 *
 * The password is generated by the caller from URL-safe characters (hex or
 * base64url), so it cannot break out of the single-quoted SQL literal; the
 * function still validates it rather than trusting the caller. The username and
 * database name come from the row, never from a request. An engine outside the
 * four supported ones is reported unsupported, never faked.
 */
export function managedDatabasePasswordCommand(input: {
    readonly engine: string
    readonly username: string
    readonly databaseName: string
    readonly password: string
    /** The engine's current password; required for Redis auth during rotation. */
    readonly previousPassword?: string
}): ManagedDatabasePasswordCommand {
    if (!(PASSWORD_ENGINES as readonly string[]).includes(input.engine)) {
        return {
            supported: false,
            reason: `the ${input.engine} engine has no in-place user-password rotation on this platform`,
        }
    }
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(input.password)) {
        return {
            supported: false,
            reason: 'the generated password is not shell-safe',
        }
    }
    if (!OPAQUE_ID.test(input.username)) {
        return {
            supported: false,
            reason: 'the database username is not a safe SQL identifier',
        }
    }

    switch (input.engine) {
        case 'postgres':
            return {
                supported: true,
                command: [
                    'sh',
                    '-c',
                    `psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "ALTER ROLE \\"$POSTGRES_USER\\" WITH PASSWORD '${input.password}'"`,
                ],
            }
        case 'mysql':
        case 'mariadb': {
            const rootPassword =
                input.engine === 'mysql'
                    ? '$MYSQL_ROOT_PASSWORD'
                    : '$MARIADB_ROOT_PASSWORD'
            return {
                supported: true,
                command: [
                    'sh',
                    '-c',
                    `mysql -uroot -p"${rootPassword}" -e "ALTER USER '${input.username}'@'%' IDENTIFIED BY '${input.password}';" || mysql -uroot -p"${rootPassword}" -e "SET PASSWORD FOR '${input.username}'@'%' = PASSWORD('${input.password}');"`,
                ],
            }
        }
        case 'mongodb':
            return {
                supported: true,
                command: [
                    'sh',
                    '-c',
                    `mongosh --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval "db.changeUserPassword('${input.username}', '${input.password}')" || mongo --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval "db.changeUserPassword('${input.username}', '${input.password}')"`,
                ],
            }
        case 'redis': {
            const previous = input.previousPassword ?? ''
            if (!/^[A-Za-z0-9_-]{8,256}$/.test(previous)) {
                return {
                    supported: false,
                    reason: 'the redis engine needs the current password to authenticate before CONFIG SET requirepass',
                }
            }
            return {
                supported: true,
                command: [
                    'sh',
                    '-c',
                    `redis-cli --no-auth-warning -a '${previous}' CONFIG SET requirepass '${input.password}'`,
                ],
            }
        }
        default:
            return {
                supported: false,
                reason: `the ${input.engine} engine has no in-place user-password rotation on this platform`,
            }
    }
}

/** A generated secret long enough to be a credential and short enough to store. */
export const GENERATED_SECRET_MIN_LENGTH = 24
