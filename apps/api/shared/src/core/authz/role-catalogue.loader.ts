import { eq, like } from 'drizzle-orm'

import type { CatalogueRole } from '@deployer/auth/permissions'
import { authzEpoch, roles } from '@deployer/nest-schema/global/identity/index'
import { appConfig } from '@deployer/nest-schema/global/platform/app-config'

import { AUTHZ_MODE_PREFIX } from './area-modes'

import type { GlobalDatabase } from '../modules/database/global/global-database.service'

/** The catalogue as the table holds it, plus the rollout settings read with it. */
export type RoleCatalogue = {
    readonly epoch: number
    readonly roles: readonly CatalogueRole[]
    /** `authz.mode.<area>` rows (`AUTHZ-020`). Empty means every area follows the process default. */
    readonly modes: Readonly<Record<string, 'shadow' | 'enforce'>>
    /** `authz.killSwitch` when it is `shadow`. */
    readonly killSwitch: 'shadow' | null
}

/** `authz.mode.<area>` -> area. The key is data, so the reader owns the split. */
function areaOf(key: string): string {
    return key.slice(AUTHZ_MODE_PREFIX.length)
}

/**
 * Read the permission catalogue from the `roles` table (`AUTHZ-019`).
 *
 * Platform-scoped rows only: a project role is a MEMBERSHIP (`project_collaborators`), owned by the project service, and
 * is never a platform capability — mixing them is how a project "admin" would inherit platform administration.
 *
 * The rollout flags live beside it because they are read on the same tick: one snapshot, one set of modes, so an area
 * cannot be enforced against a catalogue that has not loaded yet.
 */
export async function loadRoleCatalogue(
    db: GlobalDatabase
): Promise<RoleCatalogue> {
    const [epochRow] = await db
        .select()
        .from(authzEpoch)
        .where(eq(authzEpoch.id, 'global'))
        .limit(1)
    const rows = await db
        .select({ name: roles.name, permissions: roles.permissions })
        .from(roles)
        .where(eq(roles.scope, 'platform'))
    const settings = await db
        .select({ key: appConfig.key, value: appConfig.value })
        .from(appConfig)
        .where(like(appConfig.key, `${AUTHZ_MODE_PREFIX}%`))

    const modes: Record<string, 'shadow' | 'enforce'> = {}
    for (const row of settings) {
        const area = areaOf(row.key)
        const value = row.value.trim().toLowerCase()
        if (area === '') continue
        if (value === 'shadow' || value === 'enforce') modes[area] = value
    }

    const [killRow] = await db
        .select({ value: appConfig.value })
        .from(appConfig)
        .where(eq(appConfig.key, 'authz.killSwitch'))
        .limit(1)

    return {
        epoch: epochRow?.value ?? 1,
        roles: rows.map((row) => ({
            name: row.name,
            permissions: [...row.permissions],
        })),
        modes,
        killSwitch:
            killRow?.value.trim().toLowerCase() === 'shadow' ? 'shadow' : null,
    }
}
