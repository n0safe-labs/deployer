'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type { UpsertPreviewProtectionBindingInput } from '@deployer/bff-contracts/modules/previews'

import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import {
    defineInvalidations,
    wrapWithInvalidations,
} from '@/lib/query/invalidation/invalidation'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { previewCopy } from '../copy'
import { previewProtectionModeLabel } from '../core/protection-bindings'
import { previewsEndpoints } from '../endpoints'

/**
 * Data hooks for persisted preview protection bindings. Kept beside — not in —
 * the G07-owned PR-preview hooks so both surfaces can evolve independently.
 */
export function usePreviewProtectionBindings(serviceId: string) {
    return useQuery({
        ...previewsEndpoints.protectionBindings.queryOptions({
            input: { query: { serviceId } },
        }),
        enabled: serviceId !== '',
        placeholderData: keepPreviousData,
    })
}

const protectionInvalidations = defineInvalidations(previewsEndpoints, {
    upsertProtectionBinding: ({ keys }) => [
        keys.protectionBindings(),
        orpc.previews.key(),
    ],
    removeProtectionBinding: ({ keys }) => [
        keys.protectionBindings(),
        orpc.previews.key(),
    ],
})

export function useUpsertPreviewProtectionBinding() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        protectionInvalidations,
        qc
    )
    return useMutationToast({
        label: previewCopy.protection.submit,
        success: (binding) =>
            previewCopy.protection.saved(
                previewProtectionModeLabel(binding.mode)
            ),
        mutationFn: (input: UpsertPreviewProtectionBindingInput) =>
            previewsEndpoints.upsertProtectionBinding.call(input),
        onSuccess: enhanced.upsertProtectionBinding.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useRemovePreviewProtectionBinding() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        protectionInvalidations,
        qc
    )
    return useMutationToast({
        label: previewCopy.protection.removeConfirm,
        success: (removed) =>
            removed.alreadyGone
                ? previewCopy.protection.alreadyGone
                : previewCopy.protection.removed,
        mutationFn: (id: string) =>
            previewsEndpoints.removeProtectionBinding.call({
                params: { id },
                body: { confirm: true },
            }),
        onSuccess: enhanced.removeProtectionBinding.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}
