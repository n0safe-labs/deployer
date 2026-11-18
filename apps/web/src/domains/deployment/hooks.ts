'use client'

/**
 * Deployment Domain - Client Hooks
 *
 * React hooks for deployment management with automatic cache invalidation.
 */

import {
    keepPreviousData,
    useMutation,
    useQuery,
    useSuspenseQuery,
} from '@tanstack/react-query'

import { wrapWithInvalidations } from '../shared/helpers'
import { useStreamedInvalidation } from '../shared/use-streamed-invalidation'

import { deploymentEndpoints } from './endpoints'
import { deploymentInvalidations } from './invalidations'

import type { DeploymentEnvironment } from '@deployer/contracts-entities'
import type { QueryKey } from '@tanstack/react-query'

const enhancedDeployment = wrapWithInvalidations(
    deploymentEndpoints,
    deploymentInvalidations
)

// ============================================================================
// QUERY HOOKS
// ============================================================================

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** Only fetch when the id is a real UUID — never a `:id` route-template placeholder. */
export function isDeploymentId(id: string | undefined | null): id is string {
    return typeof id === 'string' && UUID_RE.test(id)
}

/**
 * The run ledger. A new key (filter, sort, page, node scope) keeps the rows the
 * operator is reading (`placeholderData`) and the shell dims them, so a table
 * edit never reverts the page to a skeleton (wave-4/26 §3 D8).
 */
export function useDeploymentList(
    input: Parameters<typeof deploymentEndpoints.list.call>[0]
) {
    return useQuery({
        ...deploymentEndpoints.list.queryOptions({ input }),
        placeholderData: keepPreviousData,
    })
}

/** The same read, SUSPENDING — see `useFleetServersSuspense`. */
export function useDeploymentListSuspense(
    input: Parameters<typeof deploymentEndpoints.list.call>[0]
) {
    return useSuspenseQuery(deploymentEndpoints.list.queryOptions({ input }))
}

/** Preview environments read model for a service (preview_environments table). */
export function useServicePreviews(serviceId: string) {
    return useQuery({
        ...deploymentEndpoints.listServicePreviews.queryOptions({
            input: { params: { serviceId } },
        }),
        enabled: isDeploymentId(serviceId),
    })
}

export function useDeployment(
    deploymentId: string,
    options?: { enabled?: boolean }
) {
    return useQuery({
        ...deploymentEndpoints.findById.queryOptions({
            input: { params: { id: deploymentId } },
        }),
        enabled: isDeploymentId(deploymentId) && (options?.enabled ?? true),
    })
}

export function useDeploymentLogs(
    deploymentId: string,
    query?: Parameters<typeof deploymentEndpoints.getLogs.call>[0] extends {
        params: unknown
        query?: infer Q
    }
        ? Q
        : never
) {
    return useQuery({
        ...deploymentEndpoints.getLogs.queryOptions({
            input: { params: { id: deploymentId }, query: query ?? {} },
        }),
        enabled: isDeploymentId(deploymentId),
    })
}

/**
 * The live lifecycle of ONE deployment (`deployment.stream`).
 *
 * Replays the recent events on subscribe and then streams `statusChanged` /
 * `logAppended` / `completed`. The streamed hook accumulates the events, so the
 * caller can derive both the newest status and the log tail without polling.
 */
export function useDeploymentStream(
    deploymentId: string,
    options?: { enabled?: boolean }
) {
    return useQuery(
        deploymentEndpoints.stream.experimental_streamedObservableOptions({
            input: {
                params: { id: deploymentId },
                query: { replay: true, replayLimit: 500 },
            },
            enabled: isDeploymentId(deploymentId) && (options?.enabled ?? true),
            refetchInterval: false,
        })
    )
}

/** All deployments of a service (`deployment.streamService`). */
export function useServiceDeploymentStream(
    serviceId: string,
    options?: { enabled?: boolean }
) {
    return useQuery(
        deploymentEndpoints.streamService.experimental_streamedObservableOptions(
            {
                input: {
                    params: { serviceId },
                    query: { replay: false, replayLimit: 100 },
                },
                enabled: isDeploymentId(serviceId) && (options?.enabled ?? true),
                refetchInterval: false,
            }
        )
    )
}

const DEPLOYMENT_LIST_KEYS: readonly QueryKey[] = [
    deploymentEndpoints.list.key(),
    deploymentEndpoints.findById.key(),
]

/**
 * A project's deployment events → invalidate the deployment caches.
 *
 * `WEB-031`: the list stops polling; an event emitted elsewhere (another tab,
 * the CLI, a webhook) refetches exactly what the page shows.
 */
export function useProjectDeploymentStream(projectId: string) {
    const enabled = isDeploymentId(projectId)
    const options =
        deploymentEndpoints.streamQuery.experimental_streamedObservableOptions({
            input: { query: { projectId, replay: false } },
            enabled,
            refetchInterval: false,
        })
    return useStreamedInvalidation(options, DEPLOYMENT_LIST_KEYS, enabled)
}

export function useDeploymentRollbackHistory(deploymentId: string) {
    return useQuery({
        ...deploymentEndpoints.getRollbackHistory.queryOptions({
            input: { params: { id: deploymentId } },
        }),
        enabled: isDeploymentId(deploymentId),
    })
}

/**
 * The successful runs of ONE service in ONE environment, newest first.
 *
 * The run detail needs the previous success for both compare and rollback, and
 * the run may sit outside the list window. There is no `createdAt <` filter, so
 * this is the newest 100 successes of that pair; the caller picks the newest
 * one older than the open run. ponytail: paginate (or a keyset filter) when a
 * pair routinely holds more than 100 successes.
 */
export function useServiceEnvironmentSuccesses(
    serviceId: string | null | undefined,
    environment: DeploymentEnvironment | null | undefined
) {
    return useQuery({
        ...deploymentEndpoints.list.queryOptions({
            input: {
                query: {
                    filter: {
                        serviceId: {
                            operator: 'eq' as const,
                            value: serviceId ?? '',
                        },
                        environment: {
                            operator: 'eq' as const,
                            value: environment ?? 'production',
                        },
                        status: { operator: 'eq' as const, value: 'success' },
                    },
                    limit: 100,
                    offset: 0,
                },
            },
        }),
        enabled: isDeploymentId(serviceId) && environment != null,
    })
}

// ============================================================================
// MUTATION HOOKS
// ============================================================================

export function useTriggerDeployment() {
    return useMutation(
        deploymentEndpoints.trigger.mutationOptions({
            onSuccess: enhancedDeployment.trigger.withInvalidationOnSuccess(),
        })
    )
}

/** FEAT-034: scale the live swarm service behind a service id. */
export function useScaleService() {
    return useMutation(
        deploymentEndpoints.scale.mutationOptions({
            onSuccess: enhancedDeployment.scale.withInvalidationOnSuccess(),
        })
    )
}

export function useCancelDeployment() {
    return useMutation(
        deploymentEndpoints.cancel.mutationOptions({
            onSuccess: enhancedDeployment.cancel.withInvalidationOnSuccess(),
        })
    )
}

export function useRollbackDeployment() {
    return useMutation(
        deploymentEndpoints.rollback.mutationOptions({
            onSuccess: enhancedDeployment.rollback.withInvalidationOnSuccess(),
        })
    )
}

export function usePromoteServicePreview() {
    return useMutation(
        deploymentEndpoints.promoteServicePreview.mutationOptions({
            onSuccess:
                enhancedDeployment.promoteServicePreview.withInvalidationOnSuccess(),
        })
    )
}

export function useRetryDeployment() {
    return useMutation(
        deploymentEndpoints.retry.mutationOptions({
            onSuccess: enhancedDeployment.retry.withInvalidationOnSuccess(),
        })
    )
}

export function useDeleteDeployment() {
    return useMutation(
        deploymentEndpoints.delete.mutationOptions({
            onSuccess: enhancedDeployment.delete.withInvalidationOnSuccess(),
        })
    )
}
