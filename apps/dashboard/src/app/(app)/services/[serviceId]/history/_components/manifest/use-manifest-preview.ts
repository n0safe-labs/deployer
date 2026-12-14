'use client'

/**
 * Route-local manifest hooks.
 *
 * These belong in `domains/service-config/hooks.ts`, next to `useDeclaredManifest` and
 * `useApplyManifest`, but that file is owned by another workstream. Consolidate them there later;
 * nothing else in the app should import these two.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query'

import type { ServiceHistoryManifestPreview } from '@deployer/bff-contracts'

import { serviceConfigEndpoints } from '@/domains/service-config/endpoints'
import { serviceConfigInvalidations } from '@/domains/service-config/invalidations'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpcClient } from '@/lib/orpc'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

export interface ApplyManifestWithPlanInput {
    text: string
    expectedPlanHash: string
}

/**
 * Ask the server for the plan an edited manifest would produce. A bare mutation, deliberately:
 * a failed preview is a message beside the editor, not a toast, and nothing is written.
 */
export function useManifestPreview(serviceId: string) {
    return useMutation<ServiceHistoryManifestPreview, Error, string>({
        mutationFn: (text) =>
            orpcClient.services.previewManifest({
                params: { serviceId },
                body: { text },
            }),
    })
}

/**
 * Apply the manifest the operator previewed. Carrying `expectedPlanHash` makes the project refuse
 * a plan that changed underneath the screen, instead of writing a diff nobody approved.
 */
export function useApplyManifestWithPlan(serviceId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Apply manifest',
        success: (result) =>
            result.applied === 1
                ? 'Applied 1 change'
                : `Applied ${String(result.applied)} changes`,
        mutationFn: ({ text, expectedPlanHash }: ApplyManifestWithPlanInput) =>
            serviceConfigEndpoints.applyManifest.call({
                params: { serviceId },
                body: { text, expectedPlanHash },
            }),
        onSuccess: enhanced.applyManifest.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}
