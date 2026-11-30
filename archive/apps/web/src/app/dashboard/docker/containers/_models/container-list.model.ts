import { z } from 'zod'

import type { DockerContainer } from '@deployer/contracts-entities'

import { listQuerySchema } from '@/lib/query/grammar'
import { defineViews } from '@/lib/query/view-registry'

/** One page size. The live snapshot is authoritative; there is nothing to re-slice. */
export const CONTAINER_PAGE_SIZE = 50

/**
 * Saved views (`wave-4/22 §3.4`): a slug is a named filter map, resolved against
 * this list's schema. `unhealthy` uses the attention flag — the ladder in
 * `container-rows.ts` (dead, unhealthy, restart loop, stopped deployment) is not
 * one status, so pinning `status=exited` would hide the dead and the unhealthy.
 */
export const CONTAINER_VIEWS = defineViews(
    [
        {
            slug: 'orphans',
            label: 'Unmanaged',
            params: { ownership: 'orphan' },
        },
        {
            slug: 'unhealthy',
            label: 'Needs attention',
            params: { attention: 'true' },
        },
    ],
    ['orphans', 'unhealthy']
)

/**
 * URL state of the containers list. Grammar keys (`q`, `status`, `env`, `sort`,
 * `page`) come from `lib/query`; the two facets this list adds are `ownership`
 * and `attention`.
 */
export const CONTAINER_LIST_QUERY_SCHEMA = listQuerySchema.extend({
    ownership: z.enum(['', 'deployment_service', 'orphan']).default(''),
    attention: z.boolean().default(false),
})

export type ContainerListQuery = z.infer<typeof CONTAINER_LIST_QUERY_SCHEMA>

/** Table sort keys. `attention` is the default and is not a column fact. */
export const CONTAINER_SORT_KEYS = [
    'attention',
    'name',
    'state',
    'age',
    'resources',
] as const

export type ContainerSortKey = (typeof CONTAINER_SORT_KEYS)[number]

export function isContainerSortKey(value: string): value is ContainerSortKey {
    return (CONTAINER_SORT_KEYS as readonly string[]).includes(value)
}

/** The seven lifecycle actions the runtime contract accepts. */
export const CONTAINER_ACTION_IDS = [
    'start',
    'stop',
    'restart',
    'pause',
    'unpause',
    'kill',
    'remove',
] as const

export type ContainerAction = (typeof CONTAINER_ACTION_IDS)[number]

export interface ContainerActionMeta {
    label: string
    pastTense: string
    /** Shows as a destructive menu item and is confirmed first. */
    destructive: boolean
    /**
     * `none` — reversible, no confirmation. `consequence` — names the object and
     * what is lost. `typed` — also requires the name back (computed per target).
     */
    confirm: 'none' | 'consequence' | 'typed'
    /** Offered in the bulk bar. Kill is not: it stays a per-row decision. */
    bulk: boolean
}

/** One registry for row menu and bulk bar, so the two cannot drift. */
export const CONTAINER_ACTION_META: Record<
    ContainerAction,
    ContainerActionMeta
> = {
    start: {
        label: 'Start',
        pastTense: 'started',
        destructive: false,
        confirm: 'none',
        bulk: true,
    },
    stop: {
        label: 'Stop',
        pastTense: 'stopped',
        destructive: false,
        confirm: 'consequence',
        bulk: true,
    },
    restart: {
        label: 'Restart',
        pastTense: 'restarted',
        destructive: false,
        confirm: 'none',
        bulk: true,
    },
    pause: {
        label: 'Pause',
        pastTense: 'paused',
        destructive: false,
        confirm: 'none',
        bulk: false,
    },
    unpause: {
        label: 'Resume',
        pastTense: 'resumed',
        destructive: false,
        confirm: 'none',
        bulk: false,
    },
    kill: {
        label: 'Kill',
        pastTense: 'killed',
        destructive: true,
        confirm: 'consequence',
        bulk: false,
    },
    remove: {
        label: 'Remove…',
        pastTense: 'removed',
        destructive: true,
        confirm: 'typed',
        bulk: true,
    },
}

/** One table row: the container entity flattened to what the list displays. */
export interface ContainerRow {
    id: string
    name: string
    image: string
    imageId: string | null
    status: DockerContainer['status']
    health: DockerContainer['health']
    environment: DockerContainer['environment']
    managedBy: DockerContainer['managedBy']
    managedDeploymentId: string | null
    /** `0` is indistinguishable from "not collected"; the UI only shows a real count above 0. */
    restartCount: number
    startedAt: string | null
    /** Null when the engine did not report a figure — never painted as `0`. */
    cpuPercent: number | null
    memoryPercent: number | null
    /** Human port mappings, e.g. `8080→80/tcp`. Unpublished ports read `80/tcp`. */
    ports: string[]
    updatedAt: string
}
