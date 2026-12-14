'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { serviceRuntimeEndpoints } from './endpoints'

/**
 * Variable writes refresh the variables read (the `services` scope, kept
 * verbatim). `createVariable` and `updateVariable` carry the identical set:
 * `useSaveVariable` branches between them per draft, and the import hook
 * writes through both. Applying environment changes also moves the running
 * release, so it keeps its old cross-domain set (`releases`, `board`).
 */
export const serviceRuntimeInvalidations = defineInvalidations(
    serviceRuntimeEndpoints,
    {
        applyEnvironmentChanges: ({ keys }) => [
            keys.variables(),
            orpc.serviceRuntime.key(),
            orpc.services.key(),
            orpc.releases.key(),
            orpc.board.key(),
        ],
        createVariable: ({ keys }) => [keys.variables(), orpc.services.key()],
        updateVariable: ({ keys }) => [keys.variables(), orpc.services.key()],
        rotateVariable: ({ keys }) => [keys.variables(), orpc.services.key()],
        removeVariable: ({ keys }) => [keys.variables(), orpc.services.key()],
        // E07 feature 3 bulk writes refresh the same variables read. The two
        // previews are reads and deliberately carry no invalidation.
        applyVariablesImport: ({ keys }) => [
            keys.variables(),
            orpc.services.key(),
        ],
        deleteVariables: ({ keys }) => [keys.variables(), orpc.services.key()],
    }
)
