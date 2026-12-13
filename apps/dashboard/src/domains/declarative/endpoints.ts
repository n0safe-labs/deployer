'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat aliases for every `declarative.*` procedure the declarative
 * surfaces call, named by the operation each hook uses. The nested
 * `matrix` / `secrets` / `environments` groups are prefixed with the
 * group name so the record stays collision-free (`matrixRead` beside
 * `secretsList` beside `environmentsList`).
 */
export const declarativeEndpoints = {
    environmentsList: orpc.declarative.environments.list,
    matrixRead: orpc.declarative.matrix.read,
    secretsList: orpc.declarative.secrets.list,
    history: orpc.declarative.history,
    drift: orpc.declarative.drift,
    matrixPreview: orpc.declarative.matrix.preview,
    matrixSave: orpc.declarative.matrix.save,
    matrixCopy: orpc.declarative.matrix.copy,
    secretsCreate: orpc.declarative.secrets.create,
    secretsRemove: orpc.declarative.secrets.remove,
    environmentsClone: orpc.declarative.environments.clone,
    environmentsPause: orpc.declarative.environments.pause,
    environmentsPromote: orpc.declarative.environments.promote,
    plan: orpc.declarative.plan,
    apply: orpc.declarative.apply,
} as const

export type DeclarativeEndpoints = typeof declarativeEndpoints
