import type { NodeConfigRow } from '@deployer/node-state'
import type { SetupIssue } from '@deployer/setup-contracts'

/** A JSON value. Structurally identical to the contract's `z.json()` output. */
export type SetupJsonValue =
    | string
    | number
    | boolean
    | null
    | SetupJsonValue[]
    | { [key: string]: SetupJsonValue }

/** The fields a secret may be sealed for. */
export type SetupSecretField =
    'admin.password' | 'database.url' | 'join.token' | 'join.meshToken'

export const SETUP_SECRET_FIELDS: readonly SetupSecretField[] = [
    'admin.password',
    'database.url',
    'join.token',
    'join.meshToken',
]

export type SetupConfiguration = Record<string, SetupJsonValue>

export interface SetupValidationInput {
    readonly configuration: SetupConfiguration
    /** Which secret fields the session holds — values are never passed in. */
    readonly providedSecrets: ReadonlySet<string>
    readonly node: NodeConfigRow | null
}

export interface SetupValidationResult {
    readonly valid: boolean
    readonly issues: SetupIssue[]
}

function record(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function text(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length === 0 ? null : trimmed
}

function strings(value: unknown): string[] {
    if (!Array.isArray(value)) return []
    return value.filter(
        (entry): entry is string =>
            typeof entry === 'string' && entry.trim().length > 0
    )
}

function issue(path: string[], code: string, message: string): SetupIssue {
    return { path, code, message }
}

/** The nested `admin` object a config update may carry. */
export function adminOf(configuration: SetupConfiguration): {
    name: string | null
    email: string | null
} {
    const admin = record(configuration.admin)
    return {
        name: text(admin?.name) ?? text(configuration.name),
        email: text(admin?.email) ?? text(configuration.email),
    }
}

/** The swarm choice, from either the canonical `swarm` object or a flat payload. */
export function swarmOf(configuration: SetupConfiguration): {
    policy: 'auto' | 'manager' | 'worker'
    advertiseAddr: string | null
    joinToken: string | null
    joinAddrs: string[]
} {
    const swarm =
        record(configuration.swarm) ?? record(configuration.swarmConfig)
    const policy = text(swarm?.policy)
    return {
        policy: policy === 'manager' || policy === 'worker' ? policy : 'auto',
        advertiseAddr: text(swarm?.advertiseAddr),
        joinToken:
            text(swarm?.joinToken) ?? text(configuration.joinToken) ?? null,
        joinAddrs: [
            ...strings(swarm?.joinAddrs),
            ...strings(configuration.joinAddrs),
        ],
    }
}

/** The database choice (`managed` = provision one, `existing` = operator URL). */
export function databaseModeOf(
    configuration: SetupConfiguration
): 'managed' | 'existing' | null {
    const database = record(configuration.database)
    const mode = text(database?.mode) ?? text(configuration.databaseMode)
    return mode === 'managed' || mode === 'existing' ? mode : null
}

/** `managed` / `api-only`, or null when the operator was never asked. */
export function managedWebOf(
    configuration: SetupConfiguration
): 'managed' | 'api-only' | null {
    const value = text(configuration.managedWeb)
    return value === 'managed' || value === 'api-only' ? value : null
}

/** The operator URL an `existing` database choice carries. */
export function explicitDatabaseUrlOf(
    configuration: SetupConfiguration
): string | null {
    return (
        text(configuration.existingDatabaseUrl) ??
        text(configuration.databaseUrl) ??
        null
    )
}

/**
 * The setup choices judged against shape and coherence.
 *
 * Deliberately pure: the snapshot's `issues` and `session.validate` must agree,
 * and the only input they need is the draft plus which secrets the session
 * holds. Node-dependent probes (Docker, a database `SELECT 1`) stay in
 * `session.preflight`/`session.probeDatabase`.
 */
export function validateSetupConfiguration(
    input: SetupValidationInput,
    options: { readonly requireSecrets: boolean }
): SetupValidationResult {
    const { configuration, providedSecrets, node } = input
    const issues: SetupIssue[] = []

    if (node?.setupState === 'setup_done') {
        issues.push(
            issue(
                [],
                'SETUP_ALREADY_COMPLETE',
                'Setup is already complete on this node'
            )
        )
    } else if (
        node?.setupState === 'upgrade_pending' ||
        node?.setupState === 'upgrade_in_progress' ||
        node?.setupState === 'upgrade_failed'
    ) {
        issues.push(
            issue(
                [],
                'SETUP_UPGRADE_REQUIRED',
                'The upgrade flow owns this node until it finishes'
            )
        )
    }

    const strategy = text(configuration.strategy)
    if (strategy === null) {
        issues.push(
            issue(
                ['strategy'],
                'SETUP_NOT_READY',
                'Choose a bootstrap strategy before applying'
            )
        )
    } else if (strategy !== 'local' && strategy !== 'remote') {
        issues.push(
            issue(
                ['strategy'],
                'SETUP_STRATEGY_UNAVAILABLE',
                `The strategy "${strategy}" is not supported`
            )
        )
    }

    const serverUrl = text(configuration.serverUrl)
    if (serverUrl === null) {
        issues.push(
            issue(
                ['serverUrl'],
                'SETUP_NOT_READY',
                'The node needs an address to advertise and return to'
            )
        )
    }

    if (strategy === 'local') {
        const admin = adminOf(configuration)
        if (admin.name === null) {
            issues.push(
                issue(
                    ['admin', 'name'],
                    'SETUP_NOT_READY',
                    'The first administrator needs a name'
                )
            )
        }
        if (admin.email === null) {
            issues.push(
                issue(
                    ['admin', 'email'],
                    'SETUP_NOT_READY',
                    'The first administrator needs an email address'
                )
            )
        } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(admin.email)) {
            issues.push(
                issue(
                    ['admin', 'email'],
                    'SETUP_NOT_READY',
                    'The administrator email is not a valid address'
                )
            )
        }

        if (
            options.requireSecrets &&
            !providedSecrets.has('admin.password') &&
            text(configuration.password) === null &&
            text(configuration.adminPassword) === null
        ) {
            issues.push(
                issue(
                    ['admin', 'password'],
                    'SETUP_SECRETS_REQUIRED',
                    'The administrator password was not provided'
                )
            )
        }
    }

    if (strategy === 'remote') {
        const swarm = swarmOf(configuration)
        if (
            options.requireSecrets &&
            swarm.joinToken === null &&
            !providedSecrets.has('join.token')
        ) {
            issues.push(
                issue(
                    ['swarm', 'joinToken'],
                    'SETUP_SECRETS_REQUIRED',
                    'A fleet join token is required to join a remote cluster'
                )
            )
        }
        if (swarm.joinAddrs.length === 0) {
            issues.push(
                issue(
                    ['swarm', 'joinAddrs'],
                    'SETUP_SWARM_INVARIANT',
                    'A remote join needs at least one manager address'
                )
            )
        }
        if (swarm.policy === 'worker' && swarm.joinAddrs.length === 0) {
            issues.push(
                issue(
                    ['swarm', 'policy'],
                    'SETUP_SWARM_INVARIANT',
                    'A worker must be told which managers to join'
                )
            )
        }
    }

    if (strategy === 'local') {
        const swarm = swarmOf(configuration)
        if (swarm.policy === 'worker') {
            issues.push(
                issue(
                    ['swarm', 'policy'],
                    'SETUP_SWARM_INVARIANT',
                    'A local founding node cannot be a worker'
                )
            )
        }
    }

    if (databaseModeOf(configuration) === 'existing') {
        const explicit =
            text(configuration.existingDatabaseUrl) ??
            text(configuration.databaseUrl)
        if (
            options.requireSecrets &&
            explicit === null &&
            !providedSecrets.has('database.url')
        ) {
            issues.push(
                issue(
                    ['database', 'url'],
                    'SETUP_SECRETS_REQUIRED',
                    'An existing database choice needs a connection string'
                )
            )
        }
    }

    const managedWeb = text(configuration.managedWeb)
    if (
        managedWeb !== null &&
        managedWeb !== 'managed' &&
        managedWeb !== 'api-only'
    ) {
        issues.push(
            issue(
                ['managedWeb'],
                'SETUP_NOT_READY',
                'The dashboard choice must be "managed" or "api-only"'
            )
        )
    }

    return { valid: issues.length === 0, issues }
}

/**
 * The legacy trigger the gate/handover already understand.
 *
 * The setup engine persists non-secret choices, so this is the one place the
 * in-memory secrets are joined back for the duration of the apply.
 */
export function toSetupTriggerPayload(
    configuration: SetupConfiguration,
    secretValues: ReadonlyMap<string, string>
): Record<string, unknown> {
    const admin = adminOf(configuration)
    const swarm = swarmOf(configuration)
    const strategy =
        text(configuration.strategy) === 'remote' ? 'remote' : 'local'
    const joinToken =
        secretValues.get('join.token') ??
        text(configuration.token) ??
        swarm.joinToken

    return {
        strategy,
        serverUrl: text(configuration.serverUrl) ?? 'http://localhost',
        name: admin.name ?? '',
        email: admin.email ?? '',
        password:
            secretValues.get('admin.password') ??
            text(configuration.password) ??
            text(configuration.adminPassword) ??
            '',
        existingDatabaseUrl:
            secretValues.get('database.url') ??
            explicitDatabaseUrlOf(configuration) ??
            '',
        managedWeb: managedWebOf(configuration) ?? undefined,
        token: joinToken ?? undefined,
        swarm: {
            mode: strategy === 'remote' ? 'join' : 'create',
            policy: swarm.policy,
            advertiseAddr: swarm.advertiseAddr,
            joinToken: joinToken ?? null,
            joinAddrs: swarm.joinAddrs,
        },
    }
}
