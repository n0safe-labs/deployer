'use client'

import { orpc } from '@/lib/orpc'

/** The upgrade control plane's `upgrade.*` procedures, flat by operation. */
export const upgradeEndpoints = {
    status: orpc.upgrade.status,
    updates: orpc.upgrade.updates,
    runs: orpc.upgrade.runs,
    preflight: orpc.upgrade.preflight,
    plan: orpc.upgrade.plan,
    begin: orpc.upgrade.begin,
    apply: orpc.upgrade.apply,
    rollback: orpc.upgrade.rollback,
} as const

export type UpgradeEndpoints = typeof upgradeEndpoints
