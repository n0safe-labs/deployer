'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    BuildAttempt,
    BuildAttemptState,
    BuildRegistryCredential,
    BuildRegistryCredentialSave,
    BuildRegistryGcBody,
    BuildRegistryGcResult,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useInfiniteQuery, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { buildsEndpoints } from './endpoints'
import { buildsInvalidations } from './invalidations'

import { gcSummary } from './model'

/**
 * Data hooks for the builds screen.
 *
 * Every read is one durable snapshot: no polling, no focus refetch. A list that
 * changes filters keeps its rows while the next page loads. Mutations state the
 * exact scopes they refresh, because a registry write moves credentials,
 * capabilities and the image listing together.
 */

const ATTEMPTS_SCOPE = [buildsEndpoints.attempts.key()] as const
const ARTIFACTS_SCOPE = [buildsEndpoints.artifacts.key()] as const
const CAPABILITIES_SCOPE = [buildsEndpoints.capabilities.key()] as const
const CREDENTIALS_SCOPE = [buildsEndpoints.registryCredentials.key()] as const
const IMAGES_SCOPE = [buildsEndpoints.registryImages.key()] as const

export interface BuildAttemptFilters {
    projectId?: string
    serviceId?: string
    deploymentId?: string
    state?: BuildAttemptState
    limit?: number
}

/**
 * The attempt ledger, cursor-paginated newest first. Changing a filter is a new
 * query; `keepPreviousData` keeps the old rows visible while the new page loads.
 */
export function useBuildAttempts(filters: BuildAttemptFilters) {
    return useInfiniteQuery({
        ...buildsEndpoints.attempts.infiniteOptions({
            input: (cursor: string | undefined) => ({
                query: {
                    limit: filters.limit ?? 30,
                    ...(filters.projectId === undefined
                        ? {}
                        : { projectId: filters.projectId }),
                    ...(filters.serviceId === undefined
                        ? {}
                        : { serviceId: filters.serviceId }),
                    ...(filters.deploymentId === undefined
                        ? {}
                        : { deploymentId: filters.deploymentId }),
                    ...(filters.state === undefined
                        ? {}
                        : { state: filters.state }),
                    ...(cursor === undefined ? {} : { cursor }),
                },
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: (last) =>
                last.hasMore ? (last.nextCursor ?? undefined) : undefined,
            placeholderData: keepPreviousData,
        }),
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

/** One attempt with its failure stage, exit code and bounded log tail. */
export function useBuildAttempt(id: string | null) {
    return useQuery({
        ...buildsEndpoints.attempt.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: id !== null,
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

/** The persisted log history, oldest first. The live tail is `useBuildLogFeed`. */
export function useBuildLogs(attemptId: string | null, enabled = true) {
    return useQuery({
        ...buildsEndpoints.logs.queryOptions({
            input: {
                params: { id: attemptId ?? '' },
                query: { limit: 1_000 },
            },
        }),
        enabled: attemptId !== null && enabled,
        // The persisted history is what it is; a live line arrives through the
        // stream, and the panel's Refresh is an explicit re-read.
        staleTime: Number.POSITIVE_INFINITY,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

export interface BuildArtifactFilters {
    projectId?: string
    serviceId?: string
    deploymentId?: string
    limit?: number
}

export function useBuildArtifacts(filters: BuildArtifactFilters) {
    return useInfiniteQuery({
        ...buildsEndpoints.artifacts.infiniteOptions({
            input: (cursor: string | undefined) => ({
                query: {
                    limit: filters.limit ?? 20,
                    ...(filters.projectId === undefined
                        ? {}
                        : { projectId: filters.projectId }),
                    ...(filters.serviceId === undefined
                        ? {}
                        : { serviceId: filters.serviceId }),
                    ...(filters.deploymentId === undefined
                        ? {}
                        : { deploymentId: filters.deploymentId }),
                    ...(cursor === undefined ? {} : { cursor }),
                },
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: (last) =>
                last.hasMore ? (last.nextCursor ?? undefined) : undefined,
            placeholderData: keepPreviousData,
        }),
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

export function useBuildArtifact(id: string | null) {
    return useQuery({
        ...buildsEndpoints.artifact.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: id !== null,
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

/**
 * The artifact a given attempt produced, when the ledger has one.
 *
 * The contract joins an artifact to its attempt only through the artifact row,
 * so this reads the attempt's deployment/service/project artifacts and matches
 * `attemptId`. A match beyond the newest page is reported as not found rather
 * than guessed.
 */
export function useAttemptArtifact(attempt: BuildAttempt | null) {
    const scope =
        attempt === null
            ? null
            : attempt.projectId !== null
              ? {
                    projectId: attempt.projectId,
                    ...(attempt.deploymentId === null
                        ? {}
                        : { deploymentId: attempt.deploymentId }),
                    ...(attempt.serviceId === null
                        ? {}
                        : { serviceId: attempt.serviceId }),
                }
              : attempt.deploymentId !== null
                ? { deploymentId: attempt.deploymentId }
                : attempt.serviceId !== null
                  ? { serviceId: attempt.serviceId }
                  : null
    const query = useQuery({
        ...buildsEndpoints.artifacts.queryOptions({
            input: { query: { limit: 100, ...(scope ?? {}) } },
        }),
        enabled: scope !== null,
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        select: (page) =>
            page.artifacts.find(
                (artifact) => artifact.attemptId === attempt?.id
            ) ?? null,
    })
    return {
        artifact: query.data ?? null,
        searched: scope !== null,
        loading: scope !== null && query.isPending,
        error: query.error,
        refetch: () => void query.refetch(),
    }
}

/** What this node can build and attest right now. */
export function useBuildCapabilities() {
    return useQuery({
        ...buildsEndpoints.capabilities.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

/** The project picker's source; the registry panel requires one of these. */
export function useBuildProjects() {
    return useQuery({
        ...buildsEndpoints.projectsList.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        staleTime: 60_000,
        refetchOnWindowFocus: false,
    })
}

// ─── Registry ───────────────────────────────────────────────────────────────

export function useRegistryCredentials(projectId: string) {
    return useQuery({
        ...buildsEndpoints.registryCredentials.queryOptions({
            input: { query: { projectId } },
        }),
        enabled: projectId !== '',
        placeholderData: keepPreviousData,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

export function useRegistryImages(input: {
    projectId: string
    repository?: string
}) {
    return useInfiniteQuery({
        ...buildsEndpoints.registryImages.infiniteOptions({
            input: (cursor: string | undefined) => ({
                query: {
                    projectId: input.projectId,
                    limit: 50,
                    ...(input.repository === undefined
                        ? {}
                        : { repository: input.repository }),
                    ...(cursor === undefined ? {} : { cursor }),
                },
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: (last) =>
                last.hasMore ? (last.nextCursor ?? undefined) : undefined,
            placeholderData: keepPreviousData,
        }),
        enabled: input.projectId !== '',
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

export interface RegistryImageSelection {
    projectId: string
    repository: string
    reference: string
}

export function useRegistryImage(selection: RegistryImageSelection | null) {
    return useQuery({
        ...buildsEndpoints.registryImage.queryOptions({
            input: {
                query: selection ?? {
                    projectId: '',
                    repository: '',
                    reference: '',
                },
            },
        }),
        enabled: selection !== null,
        placeholderData: keepPreviousData,
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

export interface VulnerabilitySelection {
    projectId: string
    repository: string
    digest: string
}

/** The stored scan verdict for one digest. An absent row is `unavailable`, not zero findings. */
export function useVulnerabilities(selection: VulnerabilitySelection | null) {
    return useQuery({
        ...buildsEndpoints.vulnerabilities.queryOptions({
            input: {
                query: selection ?? {
                    projectId: '',
                    repository: '',
                    digest: '',
                },
            },
        }),
        enabled: selection !== null,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

// ─── Registry writes ────────────────────────────────────────────────────────

export type RegistryCredentialInput = BuildRegistryCredentialSave & {
    id?: string
}

export function useSaveRegistryCredential() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        buildsEndpoints,
        buildsInvalidations,
        qc
    )
    return useMutationToast<
        BuildRegistryCredential,
        Error,
        RegistryCredentialInput
    >({
        label: 'Save registry credential',
        success: (saved) => `${saved.name} saved`,
        mutationFn: (input) =>
            buildsEndpoints.saveRegistryCredential.call(input),
        onSuccess: enhanced.saveRegistryCredential.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useRemoveRegistryCredential() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        buildsEndpoints,
        buildsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Remove registry credential',
        success: 'Registry credential removed',
        mutationFn: (input: { id: string; projectId: string }) =>
            buildsEndpoints.removeRegistryCredential.call({
                params: { id: input.id },
                query: { projectId: input.projectId },
            }),
        onSuccess: enhanced.removeRegistryCredential.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useDeleteRegistryTag() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        buildsEndpoints,
        buildsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete registry tag',
        success: (result) => `Deleted ${result.tag}`,
        // A refused delete answers 200 with `deleted: false`; that is a refusal,
        // not a success with a quiet note.
        successWhen: (result) => result.deleted,
        failure: (result) =>
            result.reason ?? 'The registry refused the tag delete.',
        mutationFn: (input: {
            projectId: string
            repository: string
            tag: string
        }) =>
            buildsEndpoints.deleteRegistryTag.call({
                // The frozen delete builder types an id param even though this
                // path has no {id} placeholder; the server reads the tag from
                // `query`, so the unused param stays empty.
                params: { id: '' },
                query: {
                    projectId: input.projectId,
                    repository: input.repository,
                    tag: input.tag,
                },
            }),
        onSuccess: enhanced.deleteRegistryTag.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useRegistryGc() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        buildsEndpoints,
        buildsInvalidations,
        qc
    )
    return useMutationToast<BuildRegistryGcResult, Error, BuildRegistryGcBody>({
        label: 'Collect registry tags',
        success: (result) => gcSummary(result).headline,
        // The result carries the plan and an honest error: the toast must not say
        // a collection ran when the registry could not answer.
        successWhen: (result) => result.registryError === null,
        failure: (result) =>
            result.registryError ??
            'The registry did not answer the collection.',
        mutationFn: (body) => buildsEndpoints.registryGc.call(body),
        onSuccess: enhanced.registryGc.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export {
    ARTIFACTS_SCOPE,
    ATTEMPTS_SCOPE,
    CAPABILITIES_SCOPE,
    CREDENTIALS_SCOPE,
    IMAGES_SCOPE,
}
