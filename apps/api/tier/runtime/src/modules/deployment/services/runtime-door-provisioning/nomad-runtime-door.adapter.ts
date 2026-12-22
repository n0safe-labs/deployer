import { Context, Effect } from 'effect'

import {
    resolveNomadClusterConfig,
    type NomadEnvReader,
} from '../../../runners/nomad/nomad-cluster-config'
import { RunnerEnvPort } from '../../../runners/runners.ports'

import {
    dependencyMissing,
    NOMAD_MANUAL_PATH,
    NOMAD_RUNTIME_DOOR_MANUAL_PATH,
    upstreamFailed,
    type RuntimeDoorDependencyMissing,
    type RuntimeDoorUpstreamFailed,
} from './runtime-door-provisioning.errors'
import {
    boundNomadDatacenter,
    boundNomadNamespace,
    nomadHostVolumeRefusal,
} from './runtime-door.rules'

import type { RuntimeDoorProvisioningRefused } from './runtime-door-provisioning.errors'

export type NomadDoorFetch = (
    input: string,
    init?: RequestInit
) => Promise<Response>

export type NomadRuntimeConfig = {
    readonly address: string
    readonly token: string
    readonly namespace: string | null
    readonly datacenter: string
}

export type NomadJobSubmitResult = {
    readonly evalId: string | null
    readonly jobModifyIndex: number | null
    readonly body: Record<string, unknown> | null
}

export type NomadHostVolumeOutcome = {
    readonly resourceKind: 'host_volume'
    readonly resourceName: string
    readonly namespace: string
    readonly specHash: string
    readonly status: 'refused'
    readonly refusalCode: 'nomad_host_volume_unavailable'
    readonly dependency: 'NOMAD_RUNTIME_HOST_VOLUME'
    readonly manualPath: string
    readonly lastError: string
}

export type NomadRuntimeDoorAdapterOptions = {
    readonly fetchImpl?: NomadDoorFetch
}

export type NomadRuntimeDoorAdapterShape = {
    readonly resolveConfig: (input?: {
        readonly requestedNamespace?: string | undefined
        readonly requestedDatacenter?: string | undefined
    }) => Effect.Effect<
        NomadRuntimeConfig,
        RuntimeDoorDependencyMissing | RuntimeDoorProvisioningRefused,
        RunnerEnvPort
    >
    readonly resolveHostVolumeNamespace: (
        requestedNamespace?: string
    ) => Effect.Effect<string, RuntimeDoorProvisioningRefused, RunnerEnvPort>
    readonly runtimeDoorHostVolume: (
        requestedNamespace?: string
    ) => Effect.Effect<
        NomadHostVolumeOutcome,
        RuntimeDoorProvisioningRefused,
        RunnerEnvPort
    >
    readonly submitJob: (input: {
        readonly config: NomadRuntimeConfig
        readonly job: Record<string, unknown>
        readonly enforceIndex?: number | null | undefined
    }) => Effect.Effect<NomadJobSubmitResult, RuntimeDoorUpstreamFailed>
    readonly getJob: (input: {
        readonly config: NomadRuntimeConfig
        readonly jobId: string
    }) => Effect.Effect<
        Record<string, unknown> | null,
        RuntimeDoorUpstreamFailed
    >
    readonly getJobDeployment: (input: {
        readonly config: NomadRuntimeConfig
        readonly jobId: string
    }) => Effect.Effect<
        Record<string, unknown> | null,
        RuntimeDoorUpstreamFailed
    >
    readonly listAllocations: (input: {
        readonly config: NomadRuntimeConfig
        readonly jobId: string
    }) => Effect.Effect<Record<string, unknown>[], RuntimeDoorUpstreamFailed>
    readonly deleteJob: (input: {
        readonly config: NomadRuntimeConfig
        readonly jobId: string
        readonly purge?: boolean | undefined
    }) => Effect.Effect<void, RuntimeDoorUpstreamFailed>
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

function stringField(
    record: Record<string, unknown> | null,
    key: string
): string | null {
    const value = record?.[key]
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

function numberField(
    record: Record<string, unknown> | null,
    key: string
): number | null {
    const value = record?.[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function reasonOf(error: unknown): string {
    if (typeof error === 'object' && error !== null) {
        const reason = (error as { readonly reason?: unknown }).reason
        if (typeof reason === 'string' && reason.trim() !== '') return reason
        const message = (error as { readonly message?: unknown }).message
        if (typeof message === 'string' && message.trim() !== '') {
            return message
        }
    }
    return String(error)
}

class NomadRuntimeDoorAdapterImpl implements NomadRuntimeDoorAdapterShape {
    private readonly fetchImpl: NomadDoorFetch

    constructor(options: NomadRuntimeDoorAdapterOptions = {}) {
        this.fetchImpl = options.fetchImpl ?? fetch
    }

    resolveConfig(input?: {
        readonly requestedNamespace?: string | undefined
        readonly requestedDatacenter?: string | undefined
    }): ReturnType<NomadRuntimeDoorAdapterShape['resolveConfig']> {
        return Effect.gen(function* () {
            const env = yield* RunnerEnvPort
            const envReader = env as unknown as NomadEnvReader
            const config = yield* resolveNomadClusterConfig({
                env: envReader,
            }).pipe(
                Effect.mapError((error) =>
                    dependencyMissing({
                        dependency: /NOMAD_ADDR/i.test(reasonOf(error))
                            ? 'NOMAD_ADDR'
                            : 'nomad-config',
                        manualPath: NOMAD_MANUAL_PATH,
                        reason: reasonOf(error),
                    })
                )
            )
            if (config.token === null || config.token.trim() === '') {
                return yield* Effect.fail(
                    dependencyMissing({
                        dependency: 'NOMAD_TOKEN',
                        manualPath: NOMAD_MANUAL_PATH,
                        reason: 'No Nomad token is configured; set NOMAD_TOKEN to a token allowed to register and stop jobs',
                    })
                )
            }
            const namespace = yield* Effect.try({
                try: () =>
                    boundNomadNamespace({
                        configuredNamespace: config.namespace,
                        requestedNamespace: input?.requestedNamespace,
                    }),
                catch: (error) => error as RuntimeDoorProvisioningRefused,
            })
            const datacenter = yield* Effect.try({
                try: () =>
                    boundNomadDatacenter({
                        configuredDatacenter: config.datacenter,
                        requestedDatacenter: input?.requestedDatacenter,
                    }),
                catch: (error) => error as RuntimeDoorProvisioningRefused,
            })
            return {
                address: config.address,
                token: config.token,
                namespace,
                datacenter,
            }
        })
    }

    resolveHostVolumeNamespace(
        requestedNamespace?: string
    ): ReturnType<NomadRuntimeDoorAdapterShape['resolveHostVolumeNamespace']> {
        return Effect.gen(function* () {
            const env = yield* RunnerEnvPort
            const envReader = env as unknown as NomadEnvReader
            const configured = envReader.get('NOMAD_NAMESPACE')?.trim() ?? ''
            return yield* Effect.try({
                try: () =>
                    boundNomadNamespace({
                        configuredNamespace:
                            configured === '' ? null : configured,
                        requestedNamespace,
                    }),
                catch: (error) => error as RuntimeDoorProvisioningRefused,
            })
        })
    }

    runtimeDoorHostVolume(
        requestedNamespace?: string
    ): ReturnType<NomadRuntimeDoorAdapterShape['runtimeDoorHostVolume']> {
        return Effect.gen({ self: this }, function* () {
            const namespace =
                yield* this.resolveHostVolumeNamespace(requestedNamespace)
            const refusal = nomadHostVolumeRefusal({ namespace })
            return {
                resourceKind: refusal.resourceKind,
                resourceName: refusal.resourceName,
                namespace: refusal.namespace,
                specHash: refusal.specHash,
                status: 'refused' as const,
                refusalCode: refusal.refusalCode,
                dependency: refusal.dependency,
                manualPath: refusal.manualPath,
                lastError: refusal.reason,
            }
        })
    }

    private pathWithNamespace(
        config: NomadRuntimeConfig,
        path: string
    ): string {
        const namespace = config.namespace?.trim() ?? ''
        if (namespace === '' || path.includes('namespace=')) return path
        return `${path}${path.includes('?') ? '&' : '?'}namespace=${encodeURIComponent(namespace)}`
    }

    private send(
        config: NomadRuntimeConfig,
        method: 'GET' | 'POST' | 'DELETE',
        path: string,
        body?: Record<string, unknown>
    ): Effect.Effect<FetchedResponse, RuntimeDoorUpstreamFailed> {
        const url = `${config.address.replace(/\/+$/, '')}${this.pathWithNamespace(config, path)}`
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
                upstreamFailed({
                    provider: 'nomad',
                    operation: `${method} ${path}`,
                    status: null,
                    reason: `Nomad API ${method} ${path} failed: ${errorMessage(error)}`,
                }),
        })
    }

    private fail(
        method: string,
        path: string,
        response: FetchedResponse
    ): RuntimeDoorUpstreamFailed {
        const detail = response.text.trim()
        return upstreamFailed({
            provider: 'nomad',
            operation: `${method} ${path}`,
            status: response.status,
            reason: `Nomad API ${method} ${path} failed with HTTP ${String(response.status)}${detail === '' ? '' : `: ${detail.slice(0, 500)}`}`,
        })
    }

    private parseObject(
        method: string,
        path: string,
        response: FetchedResponse
    ): Effect.Effect<
        Record<string, unknown> | null,
        RuntimeDoorUpstreamFailed
    > {
        if (response.text.trim() === '') return Effect.succeed(null)
        try {
            const parsed: unknown = JSON.parse(response.text)
            if (parsed === null) return Effect.succeed(null)
            const record = asRecord(parsed)
            if (record === null) {
                return Effect.fail(
                    upstreamFailed({
                        provider: 'nomad',
                        operation: `${method} ${path}`,
                        status: response.status,
                        reason: `Nomad API ${method} ${path} returned a non-object JSON body`,
                    })
                )
            }
            return Effect.succeed(record)
        } catch {
            return Effect.fail(
                upstreamFailed({
                    provider: 'nomad',
                    operation: `${method} ${path}`,
                    status: response.status,
                    reason: `Nomad API ${method} ${path} returned invalid JSON`,
                })
            )
        }
    }

    submitJob(
        input: Parameters<NomadRuntimeDoorAdapterShape['submitJob']>[0]
    ): ReturnType<NomadRuntimeDoorAdapterShape['submitJob']> {
        return Effect.gen({ self: this }, function* () {
            const path = '/v1/jobs'
            const body: Record<string, unknown> = { Job: input.job }
            if (
                input.enforceIndex !== undefined &&
                input.enforceIndex !== null
            ) {
                body.EnforceIndex = true
                body.JobModifyIndex = input.enforceIndex
            }
            const response = yield* this.send(input.config, 'POST', path, body)
            if (!response.ok) {
                return yield* Effect.fail(this.fail('POST', path, response))
            }
            const parsed = yield* this.parseObject('POST', path, response)
            const jobModifyIndex = numberField(parsed, 'JobModifyIndex')
            return {
                evalId: stringField(parsed, 'EvalID'),
                jobModifyIndex:
                    jobModifyIndex !== null && Number.isInteger(jobModifyIndex)
                        ? jobModifyIndex
                        : null,
                body: parsed,
            }
        })
    }

    getJob(
        input: Parameters<NomadRuntimeDoorAdapterShape['getJob']>[0]
    ): ReturnType<NomadRuntimeDoorAdapterShape['getJob']> {
        return Effect.gen({ self: this }, function* () {
            const path = `/v1/job/${encodeURIComponent(input.jobId)}`
            const response = yield* this.send(input.config, 'GET', path)
            if (!response.ok) {
                if (response.status === 404) return null
                return yield* Effect.fail(this.fail('GET', path, response))
            }
            return yield* this.parseObject('GET', path, response)
        })
    }

    getJobDeployment(
        input: Parameters<NomadRuntimeDoorAdapterShape['getJobDeployment']>[0]
    ): ReturnType<NomadRuntimeDoorAdapterShape['getJobDeployment']> {
        return Effect.gen({ self: this }, function* () {
            const path = `/v1/job/${encodeURIComponent(input.jobId)}/deployment`
            const response = yield* this.send(input.config, 'GET', path)
            if (!response.ok) {
                if (response.status === 404) return null
                return yield* Effect.fail(this.fail('GET', path, response))
            }
            return yield* this.parseObject('GET', path, response)
        })
    }

    listAllocations(
        input: Parameters<NomadRuntimeDoorAdapterShape['listAllocations']>[0]
    ): ReturnType<NomadRuntimeDoorAdapterShape['listAllocations']> {
        return Effect.gen({ self: this }, function* () {
            const path = `/v1/job/${encodeURIComponent(input.jobId)}/allocations?all=true`
            const response = yield* this.send(input.config, 'GET', path)
            if (!response.ok) {
                if (response.status === 404) return []
                return yield* Effect.fail(this.fail('GET', path, response))
            }
            if (response.text.trim() === '') return []
            try {
                const parsed: unknown = JSON.parse(response.text)
                if (!Array.isArray(parsed)) {
                    return yield* Effect.fail(
                        upstreamFailed({
                            provider: 'nomad',
                            operation: `GET ${path}`,
                            status: response.status,
                            reason: `Nomad API GET ${path} returned a non-array JSON body`,
                        })
                    )
                }
                return parsed.filter(
                    (item): item is Record<string, unknown> =>
                        typeof item === 'object' && item !== null
                )
            } catch {
                return yield* Effect.fail(
                    upstreamFailed({
                        provider: 'nomad',
                        operation: `GET ${path}`,
                        status: response.status,
                        reason: `Nomad API GET ${path} returned invalid JSON`,
                    })
                )
            }
        })
    }

    deleteJob(
        input: Parameters<NomadRuntimeDoorAdapterShape['deleteJob']>[0]
    ): ReturnType<NomadRuntimeDoorAdapterShape['deleteJob']> {
        return Effect.gen({ self: this }, function* () {
            const purge = input.purge === undefined ? true : input.purge
            const path = `/v1/job/${encodeURIComponent(input.jobId)}?purge=${purge ? 'true' : 'false'}`
            const response = yield* this.send(input.config, 'DELETE', path)
            if (!response.ok && response.status !== 404) {
                return yield* Effect.fail(this.fail('DELETE', path, response))
            }
        })
    }
}

export class NomadRuntimeDoorAdapter extends Context.Service<
    NomadRuntimeDoorAdapter,
    NomadRuntimeDoorAdapterShape
>()('runtime/NomadRuntimeDoorAdapter') {
    static readonly live = NomadRuntimeDoorAdapterImpl
}

export { NOMAD_RUNTIME_DOOR_MANUAL_PATH }
