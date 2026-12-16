import type { ManagedDatabaseEngine } from '@deployer/contracts-entities'

/**
 * G09 F3 — explicit managed-database engine capability matrix.
 *
 * Pure data plus typed refusal helpers. An unsupported engine/capability pair
 * is never silently ignored or faked: every refusal names both the engine and
 * the capability, and carries one of the contract's refusal codes.
 */
export type DatabaseEngineCapability =
    | 'backup'
    | 'restore'
    | 'drill'
    | 'import'
    | 'ha'
    | 'pitr'
    | 'branch'
    | 'branchLive'
    | 'branchBackup'
    | 'branchPitr'

export const DATABASE_ENGINES: readonly ManagedDatabaseEngine[] = [
    'postgres',
    'mysql',
    'mariadb',
    'mongodb',
    'redis',
]

const CAPABILITIES: Record<
    ManagedDatabaseEngine,
    Record<DatabaseEngineCapability, boolean>
> = {
    postgres: {
        backup: true,
        restore: true,
        drill: true,
        import: true,
        ha: true,
        pitr: true,
        branch: true,
        branchLive: true,
        branchBackup: true,
        branchPitr: false,
    },
    mysql: {
        backup: true,
        restore: true,
        drill: true,
        import: true,
        ha: false,
        pitr: false,
        branch: true,
        branchLive: true,
        branchBackup: true,
        branchPitr: false,
    },
    mariadb: {
        backup: true,
        restore: true,
        drill: true,
        import: true,
        ha: false,
        pitr: false,
        branch: true,
        branchLive: true,
        branchBackup: true,
        branchPitr: false,
    },
    mongodb: {
        backup: true,
        restore: true,
        drill: true,
        import: true,
        ha: false,
        pitr: false,
        branch: true,
        branchLive: true,
        branchBackup: true,
        branchPitr: false,
    },
    redis: {
        backup: true,
        restore: false,
        drill: false,
        import: false,
        ha: false,
        pitr: false,
        branch: false,
        branchLive: false,
        branchBackup: false,
        branchPitr: false,
    },
}

export type DatabaseCapabilityRefusalCode =
    'engine_unsupported' | 'restore_unsupported' | 'branch_source_unsupported'

export type DatabaseCapabilityRefusal = {
    readonly code: DatabaseCapabilityRefusalCode
    readonly reason: string
}

export function supportsDatabaseCapability(
    engine: ManagedDatabaseEngine,
    capability: DatabaseEngineCapability
): boolean {
    return CAPABILITIES[engine][capability]
}

export function databaseEngineCapabilities(
    engine: ManagedDatabaseEngine
): Readonly<Record<DatabaseEngineCapability, boolean>> {
    return CAPABILITIES[engine]
}

function codeFor(
    capability: DatabaseEngineCapability
): DatabaseCapabilityRefusalCode {
    if (capability === 'restore') return 'restore_unsupported'
    if (capability === 'branchPitr' || capability === 'branchBackup') {
        return 'branch_source_unsupported'
    }
    return 'engine_unsupported'
}

function labelFor(capability: DatabaseEngineCapability): string {
    switch (capability) {
        case 'backup':
            return 'backup'
        case 'restore':
            return 'restore from backup'
        case 'drill':
            return 'restore drill'
        case 'import':
            return 'dump import'
        case 'ha':
            return 'streaming-replication high availability'
        case 'pitr':
            return 'point-in-time recovery'
        case 'branch':
        case 'branchLive':
        case 'branchBackup':
            return 'database branching'
        case 'branchPitr':
            return 'point-in-time branch'
    }
}

/** Null when supported; otherwise a typed refusal naming engine + capability. */
export function databaseCapabilityRefusal(
    engine: ManagedDatabaseEngine,
    capability: DatabaseEngineCapability
): DatabaseCapabilityRefusal | null {
    if (supportsDatabaseCapability(engine, capability)) return null
    const code = codeFor(capability)
    const label = labelFor(capability)
    return {
        code,
        reason: `${code}: ${label} is not supported for '${engine}' databases on this platform`,
    }
}

export function requireDatabaseCapability(
    engine: ManagedDatabaseEngine,
    capability: DatabaseEngineCapability
): DatabaseCapabilityRefusal | null {
    return databaseCapabilityRefusal(engine, capability)
}
