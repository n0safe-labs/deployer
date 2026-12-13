'use client'

import { useQueryClient } from '@tanstack/react-query'

import {
    toReleasePolicyWrite,
    type ReleasePolicy,
} from '@/domains/source/models/rules'
import { sourceEndpoints } from '@/domains/source/endpoints'
import { wrapWithInvalidations } from '@/lib/query/invalidation'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { volumesForCreate } from '../../create/create-volumes'
import { topologyEndpoints } from '../../endpoints'
import { topologyInvalidations } from '../../invalidations'

import type { PlannedVolume } from '../../compose/compose'

export type CreateServiceBody = Omit<
    Parameters<typeof topologyEndpoints.servicesCreate.call>[0],
    'groupId'
>

export interface CreateServiceRequest {
    body: CreateServiceBody
    /** The project the service is created in; the policy write needs it. */
    projectId: string
    /** Compose volumes to persist once the row exists (its id names the anonymous ones). */
    volumes?: readonly PlannedVolume[]
    /** The draft release policy; the project/service ids exist only after create. */
    releasePolicy?: ReleasePolicy
}

export interface CreatedService {
    id: string
    name: string
}

/**
 * Create the service row, then persist what the create contract cannot carry:
 * its compose volumes and its drafted release policy.
 *
 * `runtime.volumes` is the supported writer for `builderConfig.volumeMounts`
 * rows, and the deployment resolver reads those rows as plan mounts. The
 * release-policy write needs the project and service ids, which exist only
 * after the create. Doing both here (rather than in a component) keeps the row
 * and its configuration one operation from the screen's point of view.
 */
async function createService(
    groupId: string,
    request: CreateServiceRequest
): Promise<CreatedService> {
    const created = await topologyEndpoints.servicesCreate.call({
        ...request.body,
        groupId,
    })
    const rows = volumesForCreate(request.volumes ?? [], created.id)
    if (rows.length > 0) {
        await topologyEndpoints.servicesPatchSettings.call({
            params: { serviceId: created.id },
            body: { set: { 'runtime.volumes': rows }, unset: [] },
        })
    }
    if (request.releasePolicy !== undefined) {
        try {
            await sourceEndpoints.policyWrite.call({
                params: {
                    projectId: request.projectId,
                    serviceId: created.id,
                },
                body: toReleasePolicyWrite(request.releasePolicy),
            })
        } catch (error) {
            // The service row exists; saying it does not would make a retry create a duplicate.
            throw new Error(
                `Service ${created.name} was created, but its release policy could not be saved: ${error instanceof Error ? error.message : String(error)}`,
                { cause: error }
            )
        }
    }
    return created
}

/** Add one service, carrying the compose file's named volumes onto it. */
export function useCreateServiceWithVolumes(
    groupId: string,
    options: { onSuccess?: (created: CreatedService) => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        topologyEndpoints,
        topologyInvalidations,
        qc
    )
    return useMutationToast<CreatedService, Error, CreateServiceRequest>({
        label: 'Add service',
        success: (created) => `Service ${created.name} added`,
        mutationFn: (request) => createService(groupId, request),
        onSuccess: enhanced.servicesCreate.withInvalidationOnSuccess?.(
            (created) => {
                options.onSuccess?.(created as CreatedService)
            }
        ),
    })
}

/** Import a split compose plan: one row per service, each with its own volumes. */
export function useCreateComposeServicesWithVolumes(
    groupId: string,
    options: { onSuccess?: (created: CreatedService[]) => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        topologyEndpoints,
        topologyInvalidations,
        qc
    )
    return useMutationToast<
        CreatedService[],
        Error,
        readonly CreateServiceRequest[]
    >({
        label: 'Import compose services',
        success: (created) =>
            `${String(created.length)} compose ${created.length === 1 ? 'service' : 'services'} imported`,
        mutationFn: async (requests) => {
            const created: CreatedService[] = []
            for (const request of requests)
                created.push(await createService(groupId, request))
            return created
        },
        onSuccess: enhanced.servicesCreate.withInvalidationOnSuccess?.(
            (created) => {
                options.onSuccess?.(created as CreatedService[])
            }
        ),
    })
}
