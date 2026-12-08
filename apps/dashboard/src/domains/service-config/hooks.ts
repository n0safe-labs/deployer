'use client'

/**
 * Hooks for a service's History tab and the shared service identity.
 *
 * Real: `useServiceIdentity` (the service as the API knows it: repository, branch, image, builder,
 * port), and every History hook (revisions, diff, restore, manifest, drift and the deploy hook).
 *
 * The Build tab's own hooks live in `./build-hooks`, and the Runtime tab's in `./runtime-hooks`;
 * both read real procedures now. Nothing here is a sample.
 */

import { keepPreviousData } from '@tanstack/react-query'
import { useMemo } from 'react'

import type { ProjectServiceView } from '@deployer/bff-contracts'

import { useService } from '@/domains/services/hooks'
import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import type { ServiceIdentity } from './model'

type ServiceData = ProjectServiceView['service']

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

// ── history ──────────────────────────────────────────────────────────────────
//
// Real: the project service owns the revision ledger, the manifest and the
// per-service deploy hook. The BFF resolves the project behind the service, so
// these hooks never carry "which project" through the screen.

export function useRevisions(serviceId: string) {
    return useQuery({
        ...orpc.services.historyRevisions.queryOptions({
            input: { params: { serviceId }, query: { limit: 50 } },
        }),
        placeholderData: keepPreviousData,
    })
}

/** The selected revision's changes against its parent; idle until a row is picked. */
export function useRevisionDiff(serviceId: string, revisionId: string | null) {
    return useQuery({
        ...orpc.services.revisionDiff.queryOptions({
            input: { params: { serviceId, revisionId: revisionId ?? '' } },
        }),
        enabled: revisionId !== null,
    })
}

export function useRestoreRevision(serviceId: string) {
    return useMutationToast({
        label: 'Restore revision',
        success: (restored) =>
            `Configuration restored as ${restored.revisionId}`,
        mutationFn: (revisionId: string) =>
            orpcClient.services.restoreRevision({
                params: { serviceId, revisionId },
            }),
        invalidate: [orpc.services.key()],
    })
}

/** The project manifest as YAML, generated from live state. */
export function useDeclaredManifest(serviceId: string) {
    return useQuery({
        ...orpc.services.manifest.queryOptions({
            input: { params: { serviceId } },
        }),
    })
}

export function useApplyManifest(serviceId: string) {
    return useMutationToast({
        label: 'Apply manifest',
        success: (result) =>
            result.applied === 1
                ? 'Applied 1 change'
                : `Applied ${String(result.applied)} changes`,
        mutationFn: (text: string) =>
            orpcClient.services.applyManifest({
                params: { serviceId },
                body: { text },
            }),
        invalidate: [orpc.services.key()],
    })
}

export function useDrift(serviceId: string, environmentId?: string) {
    return useQuery({
        ...orpc.services.historyDrift.queryOptions({
            input: {
                params: { serviceId },
                // The query object is required; the environment is optional, and
                // leaving it out is how the caller says "do not compare runtime".
                query: environmentId ? { environmentId } : {},
            },
        }),
        placeholderData: keepPreviousData,
    })
}

// ── deploy hook ──────────────────────────────────────────────────────────────

export function useDeployHook(serviceId: string) {
    return useQuery({
        ...orpc.services.deployHook.queryOptions({
            input: { params: { serviceId } },
        }),
    })
}

export function useCreateDeployHook(serviceId: string) {
    return useMutationToast({
        label: 'Create deploy hook',
        success:
            'Deploy hook created. Copy the token now; it is not shown again.',
        mutationFn: () =>
            orpcClient.services.createDeployHook({ params: { serviceId } }),
        invalidate: [orpc.services.key()],
    })
}

export function useRotateDeployHook(serviceId: string) {
    return useMutationToast({
        label: 'Rotate token',
        success: 'Token rotated. Copy the new one now; it is not shown again.',
        mutationFn: () =>
            orpcClient.services.createDeployHook({ params: { serviceId } }),
        invalidate: [orpc.services.key()],
    })
}

export function useRevokeDeployHook(serviceId: string) {
    return useMutationToast({
        label: 'Revoke deploy hook',
        success: 'Deploy hook revoked. Calls with the old token now fail.',
        mutationFn: () =>
            orpcClient.services.revokeDeployHook({ params: { serviceId } }),
        invalidate: [orpc.services.key()],
    })
}
