import { Effect } from 'effect'

import {
    NOMAD_MANAGED_DATABASE_MANUAL_PATH,
    ManagedDatabaseRuntimeDependencyError,
    ManagedDatabaseRuntimeRefusedError,
    ManagedDatabaseRuntimeUpstreamError,
} from './managed-database-non-docker.errors'
import {
    boundNomadNamespace,
    buildNomadManagedDatabaseJob,
    managedDatabaseOwnershipLabels,
    parseNomadManagedDatabaseStatus,
    type ManagedDatabaseNonDockerDatabase,
    type ManagedDatabaseRuntimeAdapter,
    type ManagedDatabaseRuntimeApplyResult,
} from './managed-database-non-docker.rules'

export type NomadManagedDatabaseFetch = (
    input: string,
    init?: RequestInit
) => Promise<Response>

export type NomadManagedDatabaseAdapterOptions = {
    readonly address?: string | undefined
    readonly token?: string | undefined
    readonly namespace?: string | null | undefined
    readonly datacenter?: string | undefined
    readonly hostVolume?: string | undefined
    readonly env?: Record<string, string | undefined>
    readonly fetchImpl?: NomadManagedDatabaseFetch
}

type ResolvedNomadConfig = {
    readonly address: string
    readonly token: string
    readonly namespace: string | null
    readonly datacenter: string
    readonly hostVolume: string
}

type FetchedResponse = {
    readonly ok: boolean
    readonly status: number
    readonly text: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function errorMessage(error: unknown): string {
    if (error instanceof Error && error.message.length > 0) return error.message
    return String(error)
}

function parseObjectBody(
    operation: string,
    status: number,
    text: string
): Effect.Effect<
    Record<string, unknown> | null,
    ManagedDatabaseRuntimeUpstreamError
> {
    if (text.trim() === '') return Effect.succeed(null)
    try {
        const parsed: unknown = JSON.parse(text)
        if (parsed === null) return Effect.succeed(null)
        const record = asRecord(parsed)
        if (record === null) {
            return Effect.fail(
                new ManagedDatabaseRuntimeUpstreamError(
                    'nomad',
                    operation,
                    status,
                    `Nomad API ${operation} returned a non-object JSON body`
                )
            )
        }
        return Effect.succeed(record)
    } catch {
        return Effect.fail(
            new ManagedDatabaseRuntimeUpstreamError(
                'nomad',
                operation,
                status,
                `Nomad API ${operation} returned invalid JSON`
            )
        )
    }
}

function parseArrayBody(
    operation: string,
    status: number,
    text: string
): Effect.Effect<
    Record<string, unknown>[],
    ManagedDatabaseRuntimeUpstreamError
> {
    if (text.trim() === '') return Effect.succeed([])
    try {
        const parsed: unknown = JSON.parse(text)
        if (!Array.isArray(parsed)) {
            return Effect.fail(
                new ManagedDatabaseRuntimeUpstreamError(
                    'nomad',
                    operation,
                    status,
                    `Nomad API ${operation} returned a non-array JSON body`
                )
            )
        }
        return Effect.succeed(
            parsed.filter(
                (item): item is Record<string, unknown> =>
                    typeof item === 'object' && item !== null
            )
        )
    } catch {
        return Effect.fail(
            new ManagedDatabaseRuntimeUpstreamError(
                'nomad',
                operation,
                status,
                `Nomad API ${operation} returned invalid JSON`
            )
        )
    }
}

class NomadManagedDatabaseAdapterImpl implements ManagedDatabaseRuntimeAdapter {
    readonly provider = 'nomad' as const
    private readonly options: NomadManagedDatabaseAdapterOptions
    private readonly fetchImpl: NomadManagedDatabaseFetch
    private readonly env: Record<string, string | undefined>

    constructor(options: NomadManagedDatabaseAdapterOptions = {}) {
        this.options = options
        this.fetchImpl = options.fetchImpl ?? fetch
        this.env = options.env ?? process.env
    }

    private dependency(
        dependency: string,
        reason: string
    ): ManagedDatabaseRuntimeDependencyError {
        return new ManagedDatabaseRuntimeDependencyError(
            dependency,
            NOMAD_MANAGED_DATABASE_MANUAL_PATH,
            reason,
            'nomad'
        )
    }

    private resolveConfig(input: {
        readonly requestedNamespace?: string | undefined
    }): Effect.Effect<
        ResolvedNomadConfig,
        | ManagedDatabaseRuntimeDependencyError
        | ManagedDatabaseRuntimeRefusedError
    > {
        return Effect.gen({ self: this }, function* () {
            const options = this.options
            const env = this.env
            const rawAddress = (
                options.address ??
                env['NOMAD_ADDR'] ??
                ''
            ).trim()
            if (rawAddress === '') {
                return yield* Effect.fail(
                    this.dependency(
                        'NOMAD_ADDR',
                        'Nomad database provisioning is not configured: set NOMAD_ADDR to the Nomad API address'
                    )
                )
            }
            let address: URL
            try {
                address = new URL(rawAddress)
                if (
                    (address.protocol !== 'http:' &&
                        address.protocol !== 'https:') ||
                    address.username !== '' ||
                    address.password !== ''
                ) {
                    throw new Error('invalid')
                }
            } catch {
                return yield* Effect.fail(
                    this.dependency(
                        'NOMAD_ADDR',
                        'NOMAD_ADDR must be an absolute http/https URL without credentials'
                    )
                )
            }
            const token = (options.token ?? env['NOMAD_TOKEN'] ?? '').trim()
            if (token === '') {
                return yield* Effect.fail(
                    this.dependency(
                        'NOMAD_TOKEN',
                        'Nomad database provisioning has no token: set NOMAD_TOKEN'
                    )
                )
            }
            const hostVolume = (
                options.hostVolume ??
                env['NOMAD_MANAGED_DATABASE_HOST_VOLUME'] ??
                env['NOMAD_HOST_VOLUME'] ??
                ''
            ).trim()
            if (hostVolume === '') {
                return yield* Effect.fail(
                    this.dependency(
                        'nomad-host-volume',
                        'Nomad database provisioning requires a host volume (or CSI-backed storage) for the database data directory: configure the managed database host volume'
                    )
                )
            }
            const configuredNamespace =
                options.namespace ?? env['NOMAD_NAMESPACE'] ?? null
            const namespace = yield* Effect.try({
                try: () =>
                    boundNomadNamespace({
                        configuredNamespace,
                        requestedNamespace: input.requestedNamespace,
                    }),
                catch: (error) =>
                    error instanceof ManagedDatabaseRuntimeRefusedError
                        ? error
                        : new ManagedDatabaseRuntimeRefusedError(
                              'namespace_not_allowed',
                              errorMessage(error),
                              'nomad-namespace',
                              NOMAD_MANAGED_DATABASE_MANUAL_PATH
                          ),
            })
            const datacenter =
                (
                    options.datacenter ??
                    env['NOMAD_DATACENTER'] ??
                    'dc1'
                ).trim() || 'dc1'
            return {
                address: rawAddress.replace(/\/+$/u, ''),
                token,
                namespace,
                datacenter,
                hostVolume,
            }
        })
    }

    private pathWithNamespace(
        config: ResolvedNomadConfig,
        path: string
    ): string {
        if (config.namespace === null || config.namespace === '') return path
        if (path.includes('namespace=')) return path
        return `${path}${path.includes('?') ? '&' : '?'}namespace=${encodeURIComponent(config.namespace)}`
    }

    private send(
        config: ResolvedNomadConfig,
        method: 'GET' | 'POST' | 'DELETE',
        path: string,
        body?: Record<string, unknown>
    ): Effect.Effect<FetchedResponse, ManagedDatabaseRuntimeUpstreamError> {
        const url = `${config.address}${this.pathWithNamespace(config, path)}`
        const cleanPath = path.split('?')[0] ?? path
        const operation = `${method} ${cleanPath}`
        const init: RequestInit = {
            method,
            headers: {
                Accept: 'application/json',
                'X-Nomad-Token': config.token,
                ...(body === undefined
                    ? {}
                    : { 'Content-Type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const response = await this.fetchImpl(url, init)
                return {
                    ok: response.ok,
                    status: response.status,
                    text: await response.text(),
                }
            },
            catch: (error) =>
                new ManagedDatabaseRuntimeUpstreamError(
                    'nomad',
                    operation,
                    null,
                    `Nomad API ${operation} failed: ${errorMessage(error)}`
                ),
        })
    }

    private responseFailure(
        method: string,
        path: string,
        response: FetchedResponse
    ): ManagedDatabaseRuntimeUpstreamError {
        const cleanPath = path.split('?')[0] ?? path
        const operation = `${method} ${cleanPath}`
        const detail = response.text.trim()
        return new ManagedDatabaseRuntimeUpstreamError(
            'nomad',
            operation,
            response.status,
            `Nomad API ${operation} failed with HTTP ${String(response.status)}${detail === '' ? '' : `: ${detail.slice(0, 300)}`}`
        )
    }

    private assertOwned(
        job: Record<string, unknown> | null,
        database: ManagedDatabaseNonDockerDatabase
    ): Effect.Effect<void, ManagedDatabaseRuntimeRefusedError> {
        if (job === null) return Effect.succeed(undefined)
        const expected = managedDatabaseOwnershipLabels({
            organizationId: database.organizationId,
            projectId: database.projectId,
            serviceId: database.serviceId,
            managedDatabaseId: database.id,
        })
        const meta = asRecord(job.Meta)
        const owned =
            meta !== null &&
            Object.entries(expected).every(
                ([key, value]) => meta[key] === value
            )
        if (owned) return Effect.succeed(undefined)
        return Effect.fail(
            new ManagedDatabaseRuntimeRefusedError(
                'ownership_conflict',
                'The Nomad job exists but is not owned by this managed database',
                null,
                NOMAD_MANAGED_DATABASE_MANUAL_PATH
            )
        )
    }

    private getJob(
        config: ResolvedNomadConfig,
        name: string
    ): Effect.Effect<
        Record<string, unknown> | null,
        ManagedDatabaseRuntimeUpstreamError
    > {
        return Effect.gen({ self: this }, function* () {
            const path = `/v1/job/${encodeURIComponent(name)}`
            const response = yield* this.send(config, 'GET', path)
            if (response.status === 404) return null
            if (!response.ok) {
                return yield* Effect.fail(
                    this.responseFailure('GET', path, response)
                )
            }
            return yield* parseObjectBody(
                `GET ${path}`,
                response.status,
                response.text
            )
        })
    }

    private getAllocations(
        config: ResolvedNomadConfig,
        name: string
    ): Effect.Effect<
        Record<string, unknown>[],
        ManagedDatabaseRuntimeUpstreamError
    > {
        return Effect.gen({ self: this }, function* () {
            const path = `/v1/job/${encodeURIComponent(name)}/allocations?all=true`
            const response = yield* this.send(config, 'GET', path)
            if (response.status === 404) return []
            if (!response.ok) {
                return yield* Effect.fail(
                    this.responseFailure('GET', path, response)
                )
            }
            return yield* parseArrayBody(
                `GET ${path.split('?')[0] ?? path}`,
                response.status,
                response.text
            )
        })
    }

    private apply(
        database: ManagedDatabaseNonDockerDatabase,
        requestedNamespace: string | undefined
    ): Effect.Effect<
        ManagedDatabaseRuntimeApplyResult,
        | ManagedDatabaseRuntimeDependencyError
        | ManagedDatabaseRuntimeRefusedError
        | ManagedDatabaseRuntimeUpstreamError
    > {
        return Effect.gen({ self: this }, function* () {
            const config = yield* this.resolveConfig({ requestedNamespace })
            const configured = buildNomadManagedDatabaseJob({
                database,
                namespace: config.namespace,
                datacenter: config.datacenter,
                hostVolume: config.hostVolume,
            })
            const existing = yield* this.getJob(config, configured.externalName)
            yield* this.assertOwned(existing, database)
            const submitPath = '/v1/jobs'
            const submit = yield* this.send(config, 'POST', submitPath, {
                Job: configured.job,
            })
            if (!submit.ok) {
                return yield* Effect.fail(
                    this.responseFailure('POST', submitPath, submit)
                )
            }
            yield* parseObjectBody(
                `POST ${submitPath}`,
                submit.status,
                submit.text
            )
            const current =
                (yield* this.getJob(config, configured.externalName)) ??
                configured.job
            const allocations = yield* this.getAllocations(
                config,
                configured.externalName
            )
            const parsed = parseNomadManagedDatabaseStatus({
                job: current,
                allocations,
            })
            return {
                provider: 'nomad' as const,
                clusterId: null,
                namespace: config.namespace,
                externalName: parsed.externalName ?? configured.externalName,
                externalUid: parsed.externalUid,
                externalGeneration: parsed.externalGeneration,
                externalVolumeName: config.hostVolume,
                status: parsed.status,
                specHash: configured.specHash,
                error: parsed.error,
                detail: parsed.detail,
            }
        })
    }

    provision(
        input: Parameters<ManagedDatabaseRuntimeAdapter['provision']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['provision']> {
        return this.apply(input.database, input.requestedNamespace)
    }

    update(
        input: Parameters<ManagedDatabaseRuntimeAdapter['update']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['update']> {
        return this.apply(input.database, input.requestedNamespace)
    }

    observe(
        input: Parameters<ManagedDatabaseRuntimeAdapter['observe']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['observe']> {
        return Effect.gen({ self: this }, function* () {
            const config = yield* this.resolveConfig({
                requestedNamespace: input.requestedNamespace,
            })
            const configured = buildNomadManagedDatabaseJob({
                database: input.database,
                namespace: config.namespace,
                datacenter: config.datacenter,
                hostVolume: config.hostVolume,
            })
            const job = yield* this.getJob(config, configured.externalName)
            if (job === null) {
                const parsed = parseNomadManagedDatabaseStatus({
                    job: null,
                    allocations: [],
                })
                return {
                    provider: 'nomad' as const,
                    clusterId: null,
                    namespace: config.namespace,
                    externalName: configured.externalName,
                    externalUid: null,
                    externalGeneration: null,
                    externalVolumeName: config.hostVolume,
                    status: parsed.status,
                    specHash: configured.specHash,
                    error: parsed.error,
                    detail: parsed.detail,
                }
            }
            yield* this.assertOwned(job, input.database)
            const allocations = yield* this.getAllocations(
                config,
                configured.externalName
            )
            const parsed = parseNomadManagedDatabaseStatus({
                job,
                allocations,
            })
            return {
                provider: 'nomad' as const,
                clusterId: null,
                namespace: config.namespace,
                externalName: parsed.externalName ?? configured.externalName,
                externalUid: parsed.externalUid,
                externalGeneration: parsed.externalGeneration,
                externalVolumeName: config.hostVolume,
                status: parsed.status,
                specHash: configured.specHash,
                error: parsed.error,
                detail: parsed.detail,
            }
        })
    }

    remove(
        input: Parameters<ManagedDatabaseRuntimeAdapter['remove']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['remove']> {
        return Effect.gen({ self: this }, function* () {
            const config = yield* this.resolveConfig({
                requestedNamespace: input.requestedNamespace,
            })
            const configured = buildNomadManagedDatabaseJob({
                database: input.database,
                namespace: config.namespace,
                datacenter: config.datacenter,
                hostVolume: config.hostVolume,
            })
            const existing = yield* this.getJob(config, configured.externalName)
            if (existing === null) {
                return { deleted: true as const, externalUid: null }
            }
            yield* this.assertOwned(existing, input.database)
            const modifyIndex = existing.ModifyIndex
            const externalUid =
                typeof modifyIndex === 'number' && Number.isFinite(modifyIndex)
                    ? String(modifyIndex)
                    : null
            const deletePath = `/v1/job/${encodeURIComponent(configured.externalName)}?purge=true`
            const response = yield* this.send(config, 'DELETE', deletePath)
            if (!response.ok && response.status !== 404) {
                return yield* Effect.fail(
                    this.responseFailure('DELETE', deletePath, response)
                )
            }
            return { deleted: true as const, externalUid }
        })
    }
}

export class NomadManagedDatabaseAdapter implements ManagedDatabaseRuntimeAdapter {
    readonly provider = 'nomad' as const
    private readonly impl: NomadManagedDatabaseAdapterImpl

    constructor(options: NomadManagedDatabaseAdapterOptions = {}) {
        this.impl = new NomadManagedDatabaseAdapterImpl(options)
    }

    provision(
        input: Parameters<ManagedDatabaseRuntimeAdapter['provision']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['provision']> {
        return this.impl.provision(input)
    }

    update(
        input: Parameters<ManagedDatabaseRuntimeAdapter['update']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['update']> {
        return this.impl.update(input)
    }

    observe(
        input: Parameters<ManagedDatabaseRuntimeAdapter['observe']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['observe']> {
        return this.impl.observe(input)
    }

    remove(
        input: Parameters<ManagedDatabaseRuntimeAdapter['remove']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['remove']> {
        return this.impl.remove(input)
    }
}
