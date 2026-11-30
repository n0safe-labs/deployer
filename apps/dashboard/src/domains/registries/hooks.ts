'use client'

import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { useFleetImages } from '@/domains/fleet/hooks'
import { orpc, orpcClient } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'

import {
    countImages,
    type Registry,
    type RegistryProbe,
    type RegistryValues,
} from './model'

const REGISTRIES_SCOPE = [orpc.registries.key()] as const

/**
 * Data hooks for Settings → Registries. Reads keep their rows while they refetch, and every
 * mutation refreshes the one registries scope: the list is the only read on the screen.
 */

/** The saved credentials, as fleet holds them. */
export function useRegistries() {
    return useQuery({
        ...orpc.registries.list.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

/**
 * Images per registry, counted from the node's real image list (the first 200 names). `null`
 * while the list is unread: an unknown count is not zero.
 */
export function useRegistryImageCounts(
    registries: readonly Registry[]
): Record<string, number | null> {
    const images = useFleetImages({ q: '', limit: 200, offset: 0 })
    const data = images.data
    const counts: Record<string, number | null> = {}
    for (const registry of registries) {
        counts[registry.id] =
            data === undefined || data.notChecked.includes('images')
                ? null
                : countImages(
                      data.items.map((image) => image.name),
                      registry
                  )
    }
    return counts
}

/** Test a saved credential against the registry. The answer is a probe, not a stored status. */
export function useTestRegistry(
    onResult?: (id: string, probe: RegistryProbe) => void
) {
    return useMutationToast({
        ...orpc.registries.check.mutationOptions(),
        label: 'Test connection',
        success: (probe) =>
            probe.reachable
                ? 'The registry answered'
                : 'The registry refused the credential',
        onSuccess: (probe, variables) => {
            onResult?.(variables.params.id, probe)
        },
    })
}

/** Add a registry, or save the one being edited. */
export function useSaveRegistry(
    editing: Registry | null,
    onSaved?: () => void
) {
    return useMutationToast<Registry, Error, RegistryValues>({
        label: editing ? 'Save registry' : 'Add registry',
        success: (saved) =>
            editing ? `${saved.name} saved` : `${saved.name} added`,
        mutationFn: (values) => {
            const base = {
                name: values.name,
                host: values.host,
                username: values.username,
            }
            if (editing === null) {
                return orpcClient.registries.create({
                    ...base,
                    password: values.password,
                })
            }
            return orpcClient.registries.update({
                params: { id: editing.id },
                body: {
                    ...base,
                    // An empty field keeps the stored token; only a typed one rotates it.
                    ...(values.password === ''
                        ? {}
                        : { password: values.password }),
                },
            })
        },
        invalidate: REGISTRIES_SCOPE,
        onSuccess: () => {
            onSaved?.()
        },
    })
}

export function useDeleteRegistry() {
    return useMutationToast({
        ...orpc.registries.remove.mutationOptions(),
        label: 'Delete registry',
        success: 'Registry deleted',
        invalidate: REGISTRIES_SCOPE,
    })
}
