'use client'

/**
 * Hooks for a service's Build, Runtime and History tabs.
 *
 * Real: `useServiceIdentity` (the service as the API knows it: repository, branch, image, builder,
 * port) and, in the Runtime page, `useUpdateService` from the projects domain for the port.
 *
 * Mock: everything else. Each hook keeps the shape of a real query or mutation, so moving one to a
 * procedure means replacing the marked `read` / `run` body and nothing in the screens.
 */

import { useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import { orpc, orpcClient } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'
import { useService } from '@/domains/services/hooks'
import { useMockMutation, useMockQuery } from '@/mocks/use-mock'

import {
    applyManifest,
    CLUSTER_NODES,
    clearCache,
    commitConfig,
    readCache,
    readConfig,
    readDrift,
    readHook,
    readRevisions,
    reconcileDrift,
    restoreRevision,
    revokeHook,
    rotateHook,
    seedBuildRuns,
    type BuildCache,
    type BuildRun,
    type DeployHook,
    type DriftItem,
} from './mock'

import type {
    BuildConfig,
    ClusterNode,
    Revision,
    RuntimeConfig,
    ServiceIdentity,
} from './model'
import type { ProjectServiceView } from '@deployer/bff-contracts'

type ServiceData = ProjectServiceView['service']

const scope = (serviceId: string) => [['service-config', serviceId]] as const

// ── real: the service itself ─────────────────────────────────────────────────

export function useServiceIdentity(serviceId: string) {
    const query = useService(serviceId)
    const service: ServiceData | undefined = query.data?.service
    const identity = useMemo<ServiceIdentity | null>(
        () =>
            service
                ? {
                      name: service.name,
                      type: service.type,
                      repository: service.sourceUrl,
                      branch: service.branch,
                      image: service.image,
                      port: service.port,
                      builderId: service.builderId,
                  }
                : null,
        [service]
    )
    return { query, service: service ?? null, identity }
}

// ── build ────────────────────────────────────────────────────────────────────

const record = (value: unknown): Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}

/** The build fields the service row stores, laid over the screen's defaults. */
function persistedBuild(base: BuildConfig, service: ServiceData | null): BuildConfig {
    if (service === null) return base
    const provider = record(service.providerConfig)
    const runner = record(service.builderConfig)
    const args = record(runner.buildArgs)
    const watchPaths = Array.isArray(provider.watchPaths)
        ? provider.watchPaths.filter((entry): entry is string => typeof entry === 'string')
        : null
    return {
        ...base,
        rootDirectory:
            typeof provider.rootPath === 'string' ? provider.rootPath : base.rootDirectory,
        dockerfilePath:
            typeof provider.dockerfilePath === 'string'
                ? provider.dockerfilePath
                : base.dockerfilePath,
        watchPaths: watchPaths ?? base.watchPaths,
        autoDeploy:
            typeof provider.autoSyncEnabled === 'boolean'
                ? provider.autoSyncEnabled
                : base.autoDeploy,
        buildArgs:
            Object.keys(args).length > 0
                ? Object.entries(args).map(([key, value]) => ({
                      id: key,
                      key,
                      value: String(value),
                      secret: false,
                  }))
                : base.buildArgs,
    }
}

export function useBuildConfig(serviceId: string, identity: ServiceIdentity) {
    const query = useService(serviceId)
    const base = readConfig(serviceId, identity).build
    const data = useMemo<BuildConfig>(
        () => persistedBuild(base, query.data?.service ?? null),
        // The seed only changes with the service identity; the row decides the stored fields.
        [base, query.data?.service]
    )
    return {
        data,
        isPending: query.isPending,
        isError: query.isError,
        refetch: query.refetch,
    }
}

/** Drop blank watch paths and trim argument names before they are stored. */
function cleanBuild(build: BuildConfig): BuildConfig {
    return {
        ...build,
        rootDirectory: build.rootDirectory.trim(),
        watchPaths: build.watchPaths.map((path) => path.trim()).filter(Boolean),
        buildArgs: build.buildArgs.map((arg) => ({ ...arg, key: arg.key.trim() })),
    }
}

export function useSaveBuildConfig(serviceId: string, _identity: ServiceIdentity) {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Save build settings',
        success: 'Build settings saved',
        mutationFn: (build: BuildConfig) => {
            const cleaned = cleanBuild(build)
            const args = Object.fromEntries(
                cleaned.buildArgs
                    .filter((arg) => arg.key !== '')
                    .map((arg) => [arg.key, arg.value])
            )
            return orpcClient.services.update({
                params: { serviceId },
                body: {
                    // A PATCH: the server merges these keys into the stored configs.
                    providerConfig: {
                        rootPath: cleaned.rootDirectory,
                        dockerfilePath: cleaned.dockerfilePath,
                        watchPaths: cleaned.watchPaths,
                        autoSyncEnabled: cleaned.autoDeploy,
                    },
                    builderConfig: { buildArgs: args },
                },
            })
        },
        invalidate: [orpc.services.key()],
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: scope(serviceId) })
        },
    })
}

export function useBuildCache(serviceId: string, identity: ServiceIdentity) {
    return useMockQuery<BuildCache>(['service-config', serviceId, 'cache'], () =>
        readCache(serviceId, identity)
    )
}

export function useClearBuildCache(serviceId: string) {
    return useMockMutation<void>({
        label: 'Clear build cache',
        success: 'Build cache cleared. The next build starts from scratch.',
        run: () => {
            clearCache(serviceId)
        },
        invalidate: scope(serviceId),
    })
}

export function useBuildRuns(serviceId: string, branch: string | null) {
    return useMockQuery<BuildRun[]>(['service-config', serviceId, 'build-runs'], () =>
        seedBuildRuns(serviceId, branch)
    )
}

// ── runtime ──────────────────────────────────────────────────────────────────

/** `512m` / `1g` / a bare byte count → MiB, for the screen's number field. */
function memoryMiB(value: string | undefined): number | null {
    if (value === undefined || value.trim() === '') return null
    const match = /^(\d+(?:\.\d+)?)\s*([kmg])?$/i.exec(value.trim())
    if (match === null) return null
    const amount = Number(match[1])
    const unit = (match[2] ?? 'b').toLowerCase()
    const bytes = unit === 'k' ? amount * 1024 : unit === 'm' ? amount * 1024 ** 2 : unit === 'g' ? amount * 1024 ** 3 : amount
    return Math.max(1, Math.round(bytes / 1024 ** 2))
}

/** The runtime fields the service row stores, laid over the screen's defaults. */
function persistedRuntime(base: RuntimeConfig, service: ServiceData | null): RuntimeConfig {
    if (service === null) return base
    const limits = service.resourceLimits ?? {}
    const runner = record(service.builderConfig)
    const condition = service.restartPolicy?.condition
    return {
        ...base,
        replicas: service.replicas,
        cpuLimit: limits.cpu === undefined ? base.cpuLimit : Number(limits.cpu),
        memoryLimitMiB: limits.memory === undefined ? base.memoryLimitMiB : memoryMiB(limits.memory),
        cpuReservation:
            limits.reservations?.cpu === undefined
                ? base.cpuReservation
                : Number(limits.reservations.cpu),
        memoryReservationMiB:
            limits.reservations?.memory === undefined
                ? base.memoryReservationMiB
                : memoryMiB(limits.reservations.memory),
        restartPolicy:
            condition === 'any' ? 'always' : condition === 'none' ? 'never' : condition === 'on-failure' ? 'on-failure' : base.restartPolicy,
        maxRetries: service.restartPolicy?.maxAttempts ?? base.maxRetries,
        startCommand:
            typeof runner.startCommand === 'string' ? runner.startCommand : base.startCommand,
        gracefulShutdownSeconds:
            typeof runner.gracefulShutdownSeconds === 'number'
                ? runner.gracefulShutdownSeconds
                : base.gracefulShutdownSeconds,
    }
}

export function useRuntimeConfig(serviceId: string, identity: ServiceIdentity) {
    const query = useService(serviceId)
    const base = readConfig(serviceId, identity).runtime
    const data = useMemo<RuntimeConfig>(
        () => persistedRuntime(base, query.data?.service ?? null),
        [base, query.data?.service]
    )
    return {
        data,
        isPending: query.isPending,
        isError: query.isError,
        refetch: query.refetch,
    }
}

export function useSaveRuntimeConfig(serviceId: string, _identity: ServiceIdentity) {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Save runtime settings',
        success: 'Runtime settings saved. They apply on the next rollout.',
        mutationFn: (runtime: RuntimeConfig) =>
            orpcClient.services.update({
                params: { serviceId },
                body: {
                    replicas: runtime.replicas,
                    resourceLimits: {
                        ...(runtime.cpuLimit === null ? {} : { cpu: String(runtime.cpuLimit) }),
                        ...(runtime.memoryLimitMiB === null
                            ? {}
                            : { memory: `${String(runtime.memoryLimitMiB)}m` }),
                        ...(runtime.cpuReservation === null && runtime.memoryReservationMiB === null
                            ? {}
                            : {
                                  reservations: {
                                      ...(runtime.cpuReservation === null
                                          ? {}
                                          : { cpu: String(runtime.cpuReservation) }),
                                      ...(runtime.memoryReservationMiB === null
                                          ? {}
                                          : { memory: `${String(runtime.memoryReservationMiB)}m` }),
                                  },
                              }),
                    },
                    restartPolicy: {
                        condition:
                            runtime.restartPolicy === 'always'
                                ? 'any'
                                : runtime.restartPolicy === 'never'
                                  ? 'none'
                                  : 'on-failure',
                        maxAttempts: runtime.maxRetries,
                    },
                    builderConfig: {
                        startCommand: runtime.startCommand,
                        gracefulShutdownSeconds: runtime.gracefulShutdownSeconds,
                    },
                },
            }),
        invalidate: [orpc.services.key()],
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: scope(serviceId) })
        },
    })
}

export function useClusterNodes() {
    return useMockQuery<ClusterNode[]>(['cluster-nodes'], () => [...CLUSTER_NODES])
}

// ── history ──────────────────────────────────────────────────────────────────

export function useRevisions(serviceId: string, identity: ServiceIdentity) {
    return useMockQuery<Revision[]>(['service-config', serviceId, 'revisions'], () =>
        readRevisions(serviceId, identity)
    )
}

export function useRestoreRevision(serviceId: string, identity: ServiceIdentity) {
    return useMockMutation<string, Revision>({
        label: 'Restore revision',
        success: (revision) => `Configuration restored as ${revision.id}`,
        run: (revisionId) => restoreRevision(serviceId, identity, revisionId),
        invalidate: scope(serviceId),
    })
}

/** The declared manifest: the newest revision's text. */
export function useDeclaredManifest(serviceId: string, identity: ServiceIdentity) {
    return useMockQuery<{ text: string; revisionId: string }>(
        ['service-config', serviceId, 'manifest'],
        () => {
            const head = readRevisions(serviceId, identity)[0]
            return { text: head?.manifest ?? '', revisionId: head?.id ?? '' }
        }
    )
}

export function useApplyManifest(serviceId: string, identity: ServiceIdentity) {
    return useMockMutation<string, Revision>({
        label: 'Apply manifest',
        success: (revision) => `Manifest applied as ${revision.id}`,
        run: (text) => applyManifest(serviceId, identity, text),
        invalidate: scope(serviceId),
    })
}

export function useDrift(serviceId: string, identity: ServiceIdentity) {
    return useMockQuery<DriftItem[]>(['service-config', serviceId, 'drift'], () =>
        readDrift(serviceId, identity)
    )
}

export function useReconcileDrift(serviceId: string) {
    return useMockMutation<string[], number>({
        label: 'Reconcile drift',
        success: (count) =>
            count === 1 ? 'Reconciled 1 setting to the declared value' : `Reconciled ${String(count)} settings to the declared values`,
        latency: 700,
        run: (ids) => reconcileDrift(serviceId, ids),
        invalidate: scope(serviceId),
    })
}

// ── deploy hook ──────────────────────────────────────────────────────────────

export function useDeployHook(serviceId: string, identity: ServiceIdentity) {
    return useMockQuery<DeployHook>(['service-config', serviceId, 'hook'], () =>
        readHook(serviceId, identity)
    )
}

export function useRotateDeployHook(serviceId: string, identity: ServiceIdentity) {
    return useMockMutation<void, DeployHook>({
        label: 'Rotate token',
        success: 'Token rotated. Update every caller with the new one.',
        run: () => rotateHook(serviceId, identity),
        invalidate: scope(serviceId),
    })
}

export function useCreateDeployHook(serviceId: string, identity: ServiceIdentity) {
    return useMockMutation<void, DeployHook>({
        label: 'Create deploy hook',
        success: 'Deploy hook created',
        run: () => rotateHook(serviceId, identity),
        invalidate: scope(serviceId),
    })
}

export function useRevokeDeployHook(serviceId: string, identity: ServiceIdentity) {
    return useMockMutation<void>({
        label: 'Revoke deploy hook',
        success: 'Deploy hook revoked. Calls with the old token now fail.',
        run: () => {
            revokeHook(serviceId, identity)
        },
        invalidate: scope(serviceId),
    })
}
