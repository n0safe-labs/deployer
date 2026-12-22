export const KUBERNETES_MANAGED_DATABASE_MANUAL_PATH =
    'Provision the managed database StatefulSet, headless Service, Secret and PVC manually with `kubectl apply -f` in the bound namespace, or configure KUBERNETES_API_URL/KUBERNETES_TOKEN/KUBERNETES_STORAGE_CLASS (or a Kubernetes cluster registry row).'
export const NOMAD_MANAGED_DATABASE_MANUAL_PATH =
    'Provision the managed database job manually with `nomad job run` on a Nomad client that exposes a host volume for the database data directory, or configure NOMAD_ADDR/NOMAD_TOKEN and the managed database host volume.'

export type ManagedDatabaseRuntimeProvider = 'kubernetes' | 'nomad'

export class ManagedDatabaseRuntimeDependencyError extends Error {
    readonly code = 'managed_db_runtime_unavailable' as const
    readonly refusalCode = 'managed_db_runtime_unavailable' as const

    constructor(
        readonly dependency: string,
        readonly manualPath: string,
        readonly reason: string,
        readonly provider: ManagedDatabaseRuntimeProvider | null = null
    ) {
        super(reason)
        this.name = 'ManagedDatabaseRuntimeDependencyError'
    }
}

export class ManagedDatabaseRuntimeRefusedError extends Error {
    constructor(
        readonly code: string,
        message: string,
        readonly dependency: string | null = null,
        readonly manualPath: string | null = null
    ) {
        super(message)
        this.name = 'ManagedDatabaseRuntimeRefusedError'
    }
}

export class ManagedDatabaseRuntimeUpstreamError extends Error {
    readonly code = 'upstream_failed' as const

    constructor(
        readonly provider: ManagedDatabaseRuntimeProvider,
        readonly operation: string,
        readonly status: number | null,
        readonly reason: string
    ) {
        super(reason)
        this.name = 'ManagedDatabaseRuntimeUpstreamError'
    }
}

export class ManagedDatabaseNotFoundError extends Error {
    readonly code = 'managed_database_not_found' as const
    readonly statusCode = 404

    constructor(
        message = 'Managed database was not found in this organization'
    ) {
        super(message)
        this.name = 'ManagedDatabaseNotFoundError'
    }
}

export class ManagedDatabaseRuntimeIdempotencyConflictError extends Error {
    readonly code = 'idempotency_conflict' as const
    readonly statusCode = 409

    constructor(
        readonly operation: string,
        readonly idempotencyKey: string,
        message = `Idempotency key '${idempotencyKey}' was already used for '${operation}' with a different request`
    ) {
        super(message)
        this.name = 'ManagedDatabaseRuntimeIdempotencyConflictError'
    }
}

export class ManagedDatabaseRuntimeValidationError extends Error {
    readonly code = 'invalid_argument' as const
    readonly statusCode = 400

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'ManagedDatabaseRuntimeValidationError'
    }
}

export class ManagedDatabaseRuntimeStoreError extends Error {
    readonly code = 'store_unavailable' as const
    readonly statusCode = 503

    constructor(
        message = 'The managed database runtime resource store is unavailable'
    ) {
        super(message)
        this.name = 'ManagedDatabaseRuntimeStoreError'
    }
}

export type ManagedDatabaseRuntimeAdapterError =
    | ManagedDatabaseRuntimeDependencyError
    | ManagedDatabaseRuntimeRefusedError
    | ManagedDatabaseRuntimeUpstreamError
