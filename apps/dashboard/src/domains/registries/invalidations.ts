'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { registriesEndpoints, registryMutationsEndpoints } from './endpoints'

/**
 * Every registry write refreshes the one registries scope: the saved
 * credentials and the embedded registry's status answer from the same
 * screen, so the entry keeps the broad `registries` router key verbatim
 * alongside the list procedure's own key. The read-like `check` (a probe
 * whose answer is handed to the caller) and `embeddedTest` invalidated
 * nothing and have no entry here.
 */
export const registriesInvalidations = defineInvalidations(
    registriesEndpoints,
    {
        create: ({ keys }) => [keys.list(), orpc.registries.key()],
        update: ({ keys }) => [keys.list(), orpc.registries.key()],
        remove: ({ keys }) => [keys.list(), orpc.registries.key()],
        embeddedEnable: ({ keys }) => [keys.list(), orpc.registries.key()],
        embeddedDisable: ({ keys }) => [keys.list(), orpc.registries.key()],
        embeddedRotate: ({ keys }) => [keys.list(), orpc.registries.key()],
    }
)

/**
 * Registry tag/manifest writes refresh the mutations namespace (tags, manifests,
 * policies and the operations ledger) and the registries scope. Policy writes
 * stay inside the mutations namespace. Neither list touches the whole cache.
 */
export const registryMutationsInvalidations = defineInvalidations(
    registryMutationsEndpoints,
    {
        deleteTag: () => [orpc.registryMutations.key(), orpc.registries.key()],
        deleteManifest: () => [
            orpc.registryMutations.key(),
            orpc.registries.key(),
        ],
        retag: () => [orpc.registryMutations.key(), orpc.registries.key()],
        copy: () => [orpc.registryMutations.key(), orpc.registries.key()],
        createPolicy: () => [orpc.registryMutations.key()],
        updatePolicy: () => [orpc.registryMutations.key()],
        deletePolicy: () => [orpc.registryMutations.key()],
    }
)
