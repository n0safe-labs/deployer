/**
 * Pure runtime status derivation for the SSO provider catalogue.
 *
 * A provider save bumps the catalogue revision in its own transaction. Each auth runtime records the revision and
 * provider ids it last loaded. Status is therefore derived from persisted rows — never from an in-process timestamp —
 * and a deleted provider shows up through the symmetric difference of the loaded ids and the currently enabled ids.
 */

export type SsoRuntimeStateStatus =
    'loaded' | 'reloading' | 'failed' | 'pending_restart'

export type SsoRuntimeStateLike = {
    readonly id: string
    readonly runtimeId: string
    readonly service: string
    readonly nodeId: string | null
    readonly loadedRevision: number
    readonly loadedProviderIds: readonly string[]
    readonly status: SsoRuntimeStateStatus
    readonly lastError: string | null
    readonly loadedAt: Date | null
    readonly updatedAt: Date
}

export type SsoRuntimeStatusDerived = {
    readonly revision: number
    readonly loadedRevision: number
    readonly status: 'current' | 'pending_restart' | 'reload_failed'
    readonly restartRequired: boolean
    readonly pendingProviderIds: readonly string[]
    readonly runtimes: readonly SsoRuntimeStateLike[]
    readonly lastError: string | null
}

export function deriveSsoRuntimeStatus(input: {
    readonly revision: number
    readonly enabledProviderIds: readonly string[]
    readonly runtimes: readonly SsoRuntimeStateLike[]
}): SsoRuntimeStatusDerived {
    const revision = Math.max(0, input.revision)
    const currentIds = new Set(input.enabledProviderIds)
    const runtimes = [...input.runtimes]

    if (runtimes.length === 0) {
        const pending = revision > 0 ? [...currentIds].sort() : []
        const restartRequired = revision > 0
        return {
            revision,
            loadedRevision: 0,
            status: restartRequired ? 'pending_restart' : 'current',
            restartRequired,
            pendingProviderIds: pending,
            runtimes: [],
            lastError: null,
        }
    }

    let loadedRevision = Number.POSITIVE_INFINITY
    let hasFailed = false
    let hasBehind = false
    const pendingIds = new Set<string>()
    let lastError: string | null = null

    for (const runtime of runtimes) {
        loadedRevision = Math.min(loadedRevision, runtime.loadedRevision)
        const loadedIds = new Set(runtime.loadedProviderIds)
        const providerSetChanged =
            loadedIds.size !== currentIds.size ||
            [...currentIds].some((id) => !loadedIds.has(id))
        const behind =
            runtime.loadedRevision < revision ||
            providerSetChanged ||
            runtime.status === 'pending_restart' ||
            runtime.status === 'reloading'
        if (runtime.status === 'failed') {
            hasFailed = true
            if (runtime.lastError !== null) lastError = runtime.lastError
        }
        if (behind) {
            hasBehind = true
            if (
                runtime.loadedRevision < revision ||
                runtime.status === 'pending_restart'
            ) {
                for (const id of currentIds) {
                    if (!loadedIds.has(id)) pendingIds.add(id)
                }
                for (const id of loadedIds) {
                    if (!currentIds.has(id)) pendingIds.add(id)
                }
            }
            if (runtime.lastError !== null && !hasFailed) {
                lastError = runtime.lastError
            }
        }
    }
    if (!Number.isFinite(loadedRevision)) loadedRevision = 0

    const status: SsoRuntimeStatusDerived['status'] = hasFailed
        ? 'reload_failed'
        : hasBehind
          ? 'pending_restart'
          : 'current'
    const restartRequired = status !== 'current'
    return {
        revision,
        loadedRevision,
        status,
        restartRequired,
        pendingProviderIds: [...pendingIds].sort(),
        runtimes,
        lastError,
    }
}
