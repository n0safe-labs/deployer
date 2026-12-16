'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { declarativeEndpoints } from './endpoints'

/**
 * The full original `invalidate:` set per write, preserved exactly.
 * Each entry lists the read leaf key(s) via `keys.<op>()` plus the
 * verbatim scope key(s) the old lists named (`orpc.declarative.matrix.key()`,
 * `orpc.declarative.environments.key()`, `orpc.declarative.secrets.key()`,
 * `orpc.declarative.history.key()`, `orpc.declarative.drift.key()`), so the
 * intermediate-namespace breadth is kept, not narrowed to a single leaf.
 * No cross-domain keys: every original target is a `declarative.*` scope.
 *
 * - Matrix save/copy refreshed the matrix grid and the environments list
 *   (`refreshMatrix`), copy included — its dry runs invalidated too.
 * - Secret bind/remove refreshed the registry and the matrix
 *   (`refreshSecrets`).
 * - Clone/pause/promote refreshed environments, matrix and history
 *   (`refreshEnvironments`).
 * - Plan refreshed only history; apply refreshed history, drift and the
 *   matrix.
 * - `matrixPreview` invalidated nothing (a preview changes nothing) and
 *   deliberately has NO entry.
 */
export const declarativeInvalidations = defineInvalidations(
    declarativeEndpoints,
    {
        matrixSave: ({ keys }) => [
            keys.matrixRead(),
            keys.environmentsList(),
            orpc.declarative.matrix.key(),
            orpc.declarative.environments.key(),
        ],
        matrixCopy: ({ keys }) => [
            keys.matrixRead(),
            keys.environmentsList(),
            orpc.declarative.matrix.key(),
            orpc.declarative.environments.key(),
        ],
        secretsCreate: ({ keys }) => [
            keys.secretsList(),
            keys.matrixRead(),
            orpc.declarative.secrets.key(),
            orpc.declarative.matrix.key(),
        ],
        secretsRemove: ({ keys }) => [
            keys.secretsList(),
            keys.matrixRead(),
            orpc.declarative.secrets.key(),
            orpc.declarative.matrix.key(),
        ],
        environmentsClone: ({ keys }) => [
            keys.environmentsList(),
            keys.matrixRead(),
            keys.history(),
            orpc.declarative.environments.key(),
            orpc.declarative.matrix.key(),
            orpc.declarative.history.key(),
        ],
        environmentsPause: ({ keys }) => [
            keys.environmentsList(),
            keys.matrixRead(),
            keys.history(),
            orpc.declarative.environments.key(),
            orpc.declarative.matrix.key(),
            orpc.declarative.history.key(),
        ],
        environmentsPromote: ({ keys }) => [
            keys.environmentsList(),
            keys.matrixRead(),
            keys.history(),
            orpc.declarative.environments.key(),
            orpc.declarative.matrix.key(),
            orpc.declarative.history.key(),
        ],
        plan: ({ keys }) => [keys.history(), orpc.declarative.history.key()],
        apply: ({ keys }) => [
            keys.history(),
            keys.drift(),
            keys.matrixRead(),
            keys.environmentsList(),
            orpc.declarative.history.key(),
            orpc.declarative.drift.key(),
            orpc.declarative.matrix.key(),
            orpc.declarative.environments.key(),
        ],
    }
)
