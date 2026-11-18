import type { QueryClient, QueryKey } from '@tanstack/react-query'

import { orpc } from '@/lib/orpc'

/**
 * Docker write → read declarations.
 *
 * The endpoint record is nested (`containers.actions.run`), and the generic
 * `defineInvalidations` walker only reads the top level, so the read sets are
 * named here instead: one place per gesture, still fire-and-forget (§3.1).
 */

/**
 * Container lifecycle changes the inventory, its projections and the log of it.
 *
 * `containers.inspect` is deliberately absent: the detail route reads it as a
 * live stream, and invalidating it would restart that stream. The route already
 * refetches it after its own action.
 */
export const dockerContainerReads: readonly QueryKey[] = [
    orpc.docker.containers.list.key(),
    orpc.docker.containers.grouped.key(),
    orpc.docker.containers.linked.key(),
    orpc.docker.runtime.activity.list.key(),
]

/** A filesystem write only makes its own directory listing and file read stale. */
export const dockerContainerFileReads: readonly QueryKey[] = [
    orpc.docker.containers.filesystem.list.key(),
    orpc.docker.containers.filesystem.read.key(),
]

/** Pruning removes image entries, so the list and any open inspect are stale. */
export const dockerImageReads: readonly QueryKey[] = [
    orpc.docker.images.list.key(),
    orpc.docker.images.inspect.key(),
]

/** Schedule the refetch; the write's pending state never waits for it. */
export function invalidateDockerReads(
    queryClient: QueryClient,
    keys: readonly QueryKey[]
): void {
    for (const queryKey of keys) {
        void queryClient.invalidateQueries({ queryKey })
    }
}
