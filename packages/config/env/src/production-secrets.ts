/**
 * Production secret hygiene (DL-120).
 *
 * `apiEnvSchema` leaves development/test permissive on purpose so local compose
 * defaults and short test values keep working. In production, however, a
 * present secret must not be a known dev default, a placeholder-looking value,
 * or shorter than its floor. Detection is pure so the schema and its specs can
 * call it directly. Messages name the key and reason, never the value.
 */

/** Minimum lengths for production secrets. Claim tokens match the setup app's own floor. */
export const PRODUCTION_SECRET_MIN_LENGTHS: Readonly<Record<string, number>> = {
    AUTH_SECRET: 32,
    BETTER_AUTH_SECRET: 32,
    ACTOR_CLAIM_SECRET: 32,
    DEV_AUTH_KEY: 32,
    DRIZZLE_GATEWAY_MASTERPASS: 32,
    SETUP_CLAIM_TOKEN: 16,
    MANAGED_GLOBAL_DB_PASSWORD: 32,
    MANAGED_DATABASE_PASSWORD: 32,
    PLATFORM_DB_PASSWORD: 32,
    SERVICE_DB_PASSWORD: 32,
    SERVICE_DB_IDENTITY_PASSWORD: 32,
    SERVICE_DB_PROJECT_PASSWORD: 32,
    SERVICE_DB_RUNTIME_PASSWORD: 32,
    SERVICE_DB_FLEET_PASSWORD: 32,
    SERVICE_DB_HEALTH_PASSWORD: 32,
}

/** Exact dev defaults shipped by compose anchors, installer examples, or old code defaults. */
const KNOWN_DEV_DEFAULTS = new Set([
    'deployer',
    'local-test-door',
    'dev-only-auth-secret-change-me-0123456789abcdef',
    'dev-only-actor-claim-secret-change-me-0123456789abcdef',
    'dev-only-setup-claim-change-me',
    'change-me',
    'changeme',
    'change_me',
    'fallback-auth-secret',
    'adminadmin',
    'password',
    'postgres',
    'secret',
    'mock-dev-auth-key-for-development-only',
])

/** Placeholder fragments used by dev compose files, examples, and tests. */
const PLACEHOLDER_PATTERN =
    /fallback|change[-_]?me|dev[-_]?only|dev[-_]?(?:fallback|secret|key)|example|secret[-_]?here|placeholder|replace[-_]?me|adminadmin|password|default|your[-_](?:secret|password|token|key)|not[-_]a[-_]real|test[-_]?secret/i

export type ProductionSecretReason = 'placeholder' | 'too-short'

export type ProductionSecretProblem = {
    readonly key: string
    readonly reason: ProductionSecretReason
    readonly message: string
}

/** Whether a value exactly matches a known dev/default literal (case-insensitive). */
export function isKnownDevDefault(value: string): boolean {
    return KNOWN_DEV_DEFAULTS.has(value.trim().toLowerCase())
}

/** Whether a value is a known dev default or contains a placeholder marker. */
export function looksLikePlaceholderSecret(value: string): boolean {
    const candidate = value.trim().toLowerCase()
    return isKnownDevDefault(candidate) || PLACEHOLDER_PATTERN.test(candidate)
}

/** Validate one known production secret value. Absent/empty is left to the schema's own semantics. */
export function productionSecretProblem(
    key: string,
    value: unknown
): ProductionSecretProblem | undefined {
    const minLength = PRODUCTION_SECRET_MIN_LENGTHS[key]
    if (minLength === undefined || typeof value !== 'string') return undefined
    const trimmed = value.trim()
    if (trimmed === '') return undefined

    if (looksLikePlaceholderSecret(trimmed)) {
        return {
            key,
            reason: 'placeholder',
            message: `${key} is a known dev default or placeholder value; production requires a strong explicit secret`,
        }
    }
    if (trimmed.length < minLength) {
        return {
            key,
            reason: 'too-short',
            message: `${key} is shorter than ${String(minLength)} characters; production requires a strong explicit secret`,
        }
    }
    return undefined
}

/** Every production secret problem for a parsed env record (empty outside production). */
export function productionSecretProblems(
    env: Readonly<Record<string, unknown>>
): readonly ProductionSecretProblem[] {
    if (env.NODE_ENV !== 'production') return []
    const problems: ProductionSecretProblem[] = []
    for (const key of Object.keys(PRODUCTION_SECRET_MIN_LENGTHS)) {
        const problem = productionSecretProblem(key, env[key])
        if (problem !== undefined) problems.push(problem)
    }
    return problems
}
