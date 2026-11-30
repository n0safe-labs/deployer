'use client'

import { useFleetImages } from '@/domains/fleet/hooks'
import { useMutationToast } from '@/lib/use-mutation-toast'
import { nextId, wait } from '@/mocks/store'
import { useMockQuery } from '@/mocks/use-mock'

import { countImages, hostOf, normalizeUrl, probe, type ProbeResult, type Registry, type RegistryType } from './mock-data'
import { registriesStore } from './store'

const KEY = ['registries'] as const
/** The `useMockQuery` key, after its `mock` namespace. */
const QUERY_KEY = ['mock', ...KEY] as const

export function useRegistries() {
    return useMockQuery([...KEY], () => registriesStore.get())
}

/**
 * Images per registry, counted from the node's real image list (the first 200 names), so the
 * number is true even though the registries themselves are sample data. `null` while unread.
 */
export function useRegistryImageCounts(registries: readonly Registry[]): Record<string, number | null> {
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

/**
 * The preview mutations save to the browser, not to a server, so their toasts say that once
 * instead of the generic "resets on reload" (which would now be false).
 */
function useRegistryMutation<TVariables, TData>(options: {
    label: string
    success: string | ((data: TData, variables: TVariables) => string)
    run: (variables: TVariables) => TData
    latency?: number
}) {
    return useMutationToast<TData, Error, TVariables>({
        label: options.label,
        success: (data, variables) => {
            const message =
                typeof options.success === 'function' ? options.success(data, variables) : options.success
            return `${message} · saved in this browser`
        },
        mutationFn: async (variables) => {
            await wait(options.latency ?? 420)
            return options.run(variables)
        },
        invalidate: [QUERY_KEY],
    })
}

/** Test a saved registry from its row. Updates the row's status. */
export function useTestRegistry() {
    return useRegistryMutation<string, ProbeResult & { host: string }>({
        label: 'Test connection',
        success: (data) => (data.ok ? `${data.host} is reachable` : `${data.host} refused the credentials`),
        latency: 900,
        run: (id) => {
            const registry = registriesStore.get().find((entry) => entry.id === id)
            if (registry === undefined) throw new Error('This registry was deleted. Reload the list.')
            const result = probe({
                url: registry.url,
                username: registry.username,
                token: '',
                saved: registry.credential,
            })
            registriesStore.update((all) =>
                all.map((entry) =>
                    entry.id === id
                        ? {
                              ...entry,
                              status: result.ok ? 'reachable' : 'unauthorized',
                              lastCheckedAt: new Date().toISOString(),
                          }
                        : entry
                )
            )
            return { ...result, host: hostOf(registry.url) }
        },
    })
}

export interface RegistryValues {
    type: RegistryType
    name: string
    url: string
    username: string
    token: string
}

/** Test the credentials typed in the sheet, before saving. Writes nothing. */
export function useProbeRegistry(saved: Registry | null) {
    return useRegistryMutation<RegistryValues, ProbeResult>({
        label: 'Test connection',
        success: (data) => data.detail,
        latency: 900,
        run: (values) =>
            probe({
                url: normalizeUrl(values.url),
                username: values.username,
                token: values.token,
                saved: saved?.credential ?? 'none',
            }),
    })
}

export function useSaveRegistry(editing: Registry | null) {
    return useRegistryMutation<RegistryValues & { skipTest: boolean }, Registry>({
        label: editing ? 'Save registry' : 'Add registry',
        success: (data) => (editing ? `${data.name} saved` : `${data.name} added`),
        latency: 700,
        run: (values) => {
            // A bare host is what ECR, GAR and ACR accounts are usually pasted as.
            const url = normalizeUrl(values.url)
            const result = probe({
                url,
                username: values.username,
                token: values.token,
                saved: editing?.credential ?? 'none',
            })
            if (!result.ok && !values.skipTest) {
                throw new Error(`${result.detail} Fix it and save again, or choose to save without a passing test.`)
            }
            const next: Registry = {
                id: editing?.id ?? nextId('reg'),
                type: values.type,
                name: values.name,
                url,
                username: values.username,
                credential: values.token === '' ? (editing?.credential ?? 'none') : result.credential,
                status: result.ok ? 'reachable' : 'unauthorized',
                lastCheckedAt: new Date().toISOString(),
                lastUsedAt: editing?.lastUsedAt ?? null,
            }
            registriesStore.update((all) =>
                editing ? all.map((entry) => (entry.id === editing.id ? next : entry)) : [...all, next]
            )
            return next
        },
    })
}

export function useDeleteRegistry() {
    return useRegistryMutation<Registry, Registry>({
        label: 'Delete registry',
        success: (data) => `${data.name} deleted`,
        latency: 400,
        run: (registry) => {
            registriesStore.update((all) => all.filter((entry) => entry.id !== registry.id))
            return registry
        },
    })
}
