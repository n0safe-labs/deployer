'use client'

import {
    toReleasePolicyWrite,
    type ReleasePolicy,
} from '@/domains/source/rules'
import { orpc, orpcClient } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { volumesForCreate } from '../../create-volumes'

import type { PlannedVolume } from '../../compose'

export type CreateServiceBody = Omit<
    Parameters<typeof orpcClient.services.create>[0],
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
    const created = await orpcClient.services.create({
        ...request.body,
        groupId,
    })
    const rows = volumesForCreate(request.volumes ?? [], created.id)
    if (rows.length > 0) {
        await orpcClient.services.patchSettings({
            params: { serviceId: created.id },
            body: { set: { 'runtime.volumes': rows }, unset: [] },
        })
    }
    if (request.releasePolicy !== undefined) {
        try {
            await orpcClient.releases.policy.write({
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
    return useMutationToast<CreatedService, Error, CreateServiceRequest>({
        label: 'Add service',
        success: (created) => `Service ${created.name} added`,
        invalidate: [
            orpc.services.key(),
            orpc.groups.key(),
            orpc.releases.policy.key(),
        ],
        mutationFn: (request) => createService(groupId, request),
        ...options,
    })
}

/** Import a split compose plan: one row per service, each with its own volumes. */
export function useCreateComposeServicesWithVolumes(
    groupId: string,
    options: { onSuccess?: (created: CreatedService[]) => void } = {}
) {
    return useMutationToast<
        CreatedService[],
        Error,
        readonly CreateServiceRequest[]
    >({
        label: 'Import compose services',
        success: (created) =>
            `${String(created.length)} compose ${created.length === 1 ? 'service' : 'services'} imported`,
        invalidate: [
            orpc.services.key(),
            orpc.groups.key(),
            orpc.releases.policy.key(),
        ],
        mutationFn: async (requests) => {
            const created: CreatedService[] = []
            for (const request of requests)
                created.push(await createService(groupId, request))
            return created
        },
        ...options,
    })
}
