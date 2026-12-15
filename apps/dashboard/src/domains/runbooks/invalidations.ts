'use client'

import type { QueryKey } from '@tanstack/react-query'

import {
    defineInvalidations,
    type KeysOf,
} from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { runbooksEndpoints, type RunbooksEndpoints } from './endpoints'

/** Every mutation invalidates the whole runbooks namespace (list, detail, runs, run detail). */
function runbookKeys(keys: KeysOf<RunbooksEndpoints>): QueryKey[] {
    return [keys.list(), orpc.runbooks.key()]
}

export const runbooksInvalidations = defineInvalidations(runbooksEndpoints, {
    create: ({ keys }) => runbookKeys(keys),
    update: ({ keys }) => runbookKeys(keys),
    delete: ({ keys }) => runbookKeys(keys),
    replaceActions: ({ keys }) => runbookKeys(keys),
    trigger: ({ keys }) => runbookKeys(keys),
    approve: ({ keys }) => runbookKeys(keys),
    reject: ({ keys }) => runbookKeys(keys),
    cancel: ({ keys }) => runbookKeys(keys),
})
