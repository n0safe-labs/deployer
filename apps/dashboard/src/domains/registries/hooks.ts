'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import { useFleetImages } from '@/domains/fleet/hooks'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useInfiniteQuery, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { registriesEndpoints } from './endpoints'
import { registriesInvalidations } from './invalidations'
import {
    countImages,
    type Registry,
    type RegistryProbe,
    type RegistryValues,
} from './model'

/**
 * Data hooks for Settings → Registries. Reads keep their rows while they refetch, and every
 * mutation refreshes the one registries scope: the saved credentials and the embedded registry's
 * status answer from the same screen.
 */

/** The saved credentials, as fleet holds them. */
export function useRegistries() {
    return useQuery({
        ...registriesEndpoints.list.queryOptions(),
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
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        registriesEndpoints,
        registriesInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.check.mutationOptions({
            onSuccess: (probe, variables) => {
                onResult?.(variables.params.id, probe)
            },
        }),
        label: 'Test connection',
        success: (probe) =>
            `The registry answered${
                probe.status === null ? '' : ` (HTTP ${String(probe.status)})`
            }`,
        // A refused credential is a result, not a failed request.
        successWhen: (probe) => probe.reachable,
        failure: (probe) =>
            probe.detail ??
            (probe.status === null
                ? 'The registry did not answer.'
                : `The registry answered HTTP ${String(probe.status)}.`),
    })
}

/** Add a registry, or save the one being edited. */
export function useSaveRegistry(
    editing: Registry | null,
    onSaved?: () => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        registriesEndpoints,
        registriesInvalidations,
        qc
    )
    return useMutationToast<Registry, Error, RegistryValues>({
        label: editing ? 'Save registry' : 'Add registry',
        success: (saved) =>
            editing ? `${saved.name} saved` : `${saved.name} added`,
        mutationFn: (values) => {
            const base = {
                name: values.name,
                host: values.host,
                username: values.username,
                isActive: values.isActive,
            }
            if (editing === null) {
                return registriesEndpoints.create.call({
                    ...base,
                    password: values.password,
                })
            }
            return registriesEndpoints.update.call({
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
        // create and update carry the identical registries-scope invalidation;
        // the wrapper is picked for the branch this hook instance writes.
        onSuccess:
            editing === null
                ? enhanced.create.withInvalidationOnSuccess(() => {
                      onSaved?.()
                  })
                : enhanced.update.withInvalidationOnSuccess(() => {
                      onSaved?.()
                  }),
    })
}

/** Which services still pull from this host; the delete dialog names them. */
export function useRegistryDependants(id: string | null) {
    return useQuery({
        ...registriesEndpoints.dependants.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: id !== null && id !== '',
    })
}

export function useDeleteRegistry() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        registriesEndpoints,
        registriesInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.remove.mutationOptions(),
        label: 'Delete registry',
        success: 'Registry deleted',
    })
}

// ── the platform's own embedded registry (FEAT-043) ─────────────────────────

/**
 * The embedded registry is a runtime platform service, not a fleet credential row. Its status is
 * a live read of the engine and the sealed credential, so it is never polled here: the panel reads
 * it when the page opens and refreshes after an action.
 */
export function useEmbeddedRegistry() {
    return useQuery({
        ...registriesEndpoints.embeddedStatus.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useEnableEmbeddedRegistry() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        registriesEndpoints,
        registriesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Enable embedded registry',
        success: 'Embedded registry enabled',
        mutationFn: () => registriesEndpoints.embeddedEnable.call({}),
        onSuccess: enhanced.embeddedEnable.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useDisableEmbeddedRegistry() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        registriesEndpoints,
        registriesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Disable embedded registry',
        success: 'Embedded registry disabled',
        mutationFn: () => registriesEndpoints.embeddedDisable.call({}),
        onSuccess: enhanced.embeddedDisable.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

/** The answer carries the username and time only; the generated password is sealed. */
export function useRotateEmbeddedRegistry() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        registriesEndpoints,
        registriesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Rotate embedded registry credential',
        success: (result) => `Credential rotated for ${result.username}`,
        mutationFn: () => registriesEndpoints.embeddedRotate.call({}),
        onSuccess: enhanced.embeddedRotate.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useTestEmbeddedRegistry() {
    return useMutationToast({
        label: 'Test embedded registry',
        success: (result) =>
            result.reachable
                ? 'The embedded registry answered'
                : 'The embedded registry did not answer',
        mutationFn: () => registriesEndpoints.embeddedTest.call({}),
    })
}

// ── the read-only image browser (FEAT-042) ──────────────────────────────────

/**
 * The catalog, paged by the registry's own cursor. A registry without `_catalog` answers
 * `supported: false` with a reason; that is data, not an error, so the sheet can still ask for
 * a repository name. `q` is matched by fleet over the pages it scans.
 */
export function useRegistryRepositories(registryId: string | null, q: string) {
    return useInfiniteQuery({
        ...registriesEndpoints.repositories.infiniteOptions({
            input: (cursor: string | undefined) => ({
                query: {
                    id: registryId ?? '',
                    limit: 50,
                    ...(q.trim() === '' ? {} : { q: q.trim() }),
                    ...(cursor === undefined ? {} : { cursor }),
                },
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: (last) => last.nextCursor ?? undefined,
            placeholderData: keepPreviousData,
        }),
        enabled: registryId !== null && registryId !== '',
    })
}

/** Tags of one repository, paged by the registry's lexical cursor. */
export function useRegistryTags(registryId: string | null, repository: string) {
    return useInfiniteQuery({
        ...registriesEndpoints.tags.infiniteOptions({
            input: (cursor: string | undefined) => ({
                query: {
                    id: registryId ?? '',
                    repository,
                    limit: 25,
                    ...(cursor === undefined ? {} : { cursor }),
                },
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: (last) => last.nextCursor ?? undefined,
            placeholderData: keepPreviousData,
        }),
        enabled:
            registryId !== null &&
            registryId !== '' &&
            repository.trim() !== '',
    })
}

/** One tag's exact manifest; asked when a row is opened, so the list stays one bounded page. */
export function useRegistryManifest(
    registryId: string | null,
    repository: string,
    reference: string | null
) {
    return useQuery({
        ...registriesEndpoints.manifest.queryOptions({
            input: {
                query: {
                    id: registryId ?? '',
                    repository,
                    reference: reference ?? '',
                },
            },
        }),
        enabled:
            registryId !== null &&
            registryId !== '' &&
            repository !== '' &&
            reference !== null &&
            reference !== '',
    })
}
