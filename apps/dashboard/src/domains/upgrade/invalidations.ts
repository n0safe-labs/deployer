'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { upgradeEndpoints } from './endpoints'

/**
 * Planning refreshes status, runs and the advisory updates read; beginning,
 * applying or rolling back refreshes status and runs (each old set
 * verbatim, procedure keys plus router keys). `preflight` records nothing
 * and deliberately has NO entry.
 */
export const upgradeInvalidations = defineInvalidations(upgradeEndpoints, {
    plan: ({ keys }) => [
        keys.status(),
        keys.runs(),
        keys.updates(),
        orpc.upgrade.status.key(),
        orpc.upgrade.runs.key(),
        orpc.upgrade.updates.key(),
    ],
    begin: ({ keys }) => [
        keys.status(),
        keys.runs(),
        orpc.upgrade.status.key(),
        orpc.upgrade.runs.key(),
    ],
    apply: ({ keys }) => [
        keys.status(),
        keys.runs(),
        orpc.upgrade.status.key(),
        orpc.upgrade.runs.key(),
    ],
    rollback: ({ keys }) => [
        keys.status(),
        keys.runs(),
        orpc.upgrade.status.key(),
        orpc.upgrade.runs.key(),
    ],
})
