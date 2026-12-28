import { and, eq, gt, inArray, isNull, like, lte, or } from 'drizzle-orm'
import { Effect } from 'effect'

import { SYSTEM_ROLES_TABLE } from '@deployer/auth/authz'
import type { MfaPolicy } from '@deployer/auth/authz'
import type {
    CatalogueAssignment,
    CatalogueRole,
} from '@deployer/auth/permissions'
import {
    authzEpoch,
    authzGrants,
    authzRoles,
    roles,
} from '@deployer/schema/global/identity/index'
import { authMfaPolicy } from '@deployer/schema/global/identity/mfa-policy'
import { appConfig } from '@deployer/schema/global/platform/app-config'

import { AUTHZ_KILL_SWITCH_KEY, AUTHZ_MODE_PREFIX } from './area-modes'

import { storage, type StorageFailure } from '../modules/database/storage'

import type { GlobalDatabase } from '../modules/database/global/global-database/global-database.service'
import type { PlatformControlStoreShape } from '../modules/platform-control/platform-control.store'

/** The catalogue as the tables hold it, plus the rollout settings read with it. */
export type RoleCatalogue = {
    readonly epoch: number
    readonly roles: readonly CatalogueRole[]
    /** Live custom-role assignments (`FEAT-112`). */
    readonly assignments: readonly CatalogueAssignment[]
    /** `authz.mode.<area>` rows (`AUTHZ-020`). Empty means every area follows the process default. */
    readonly modes: Readonly<Record<string, 'shadow' | 'enforce'>>
    /** `authz.killSwitch` when it is `shadow`. */
    readonly killSwitch: 'shadow' | null
    /** The organisation factor policy (`AUTH-064`), or null when none is configured. */
    readonly mfaPolicy: MfaPolicy | null
}

/** `authz.mode.<area>` -> area. The key is data, so the reader owns the split. */
function areaOf(key: string): string {
    return key.slice(AUTHZ_MODE_PREFIX.length)
}

/**
 * Read the permission catalogue from the `roles` table and the custom-role tables (`FEAT-112`).
 *
 * Built-in roles still come from `roles`; a custom role is an `authz_roles` row. A custom name
 * that collides with a built-in role is DROPPED rather than allowed to shadow it: the seed is
 * the authority for the shipped roles, and a row that could reset `superAdmin`'s permissions is
 * a direct escalation.
 *
 * Assignments are read only when they are live and unconditional: a condition or node selector
 * needs its plugin, and applying one unconditionally would be a fail-open. The rollout flags live
 * beside the catalogue because they are read on the same tick: one snapshot, one set of modes, so
 * an area cannot be enforced against a catalogue that has not loaded yet.
 */
export function loadRoleCatalogue(
    db: GlobalDatabase,
    platform?: PlatformControlStoreShape
): Effect.Effect<RoleCatalogue, StorageFailure> {
    const database = { db }
    return Effect.gen(function* () {
        const [epochRow] = yield* storage(database, (handle) =>
            handle
                .select()
                .from(authzEpoch)
                .where(eq(authzEpoch.id, 'global'))
                .limit(1)
        )

        const builtInRows = yield* storage(database, (handle) =>
            handle
                .select({
                    name: roles.name,
                    permissions: roles.permissions,
                    scope: roles.scope,
                })
                .from(roles)
                .where(eq(roles.scope, 'platform'))
        )

        const customRows = yield* storage(database, (handle) =>
            handle
                .select({
                    id: authzRoles.id,
                    name: authzRoles.name,
                    scope: authzRoles.scopeKind,
                    permissions: authzRoles.permissions,
                    resourceId: authzRoles.resourceId,
                })
                .from(authzRoles)
        )

        let globalSettings: readonly {
            readonly key: string
            readonly value: string
        }[]
        if (platform === undefined) {
            globalSettings = yield* storage(database, (handle) =>
                handle
                    .select({ key: appConfig.key, value: appConfig.value })
                    .from(appConfig)
                    .where(like(appConfig.key, `${AUTHZ_MODE_PREFIX}%`))
            )
        } else {
            globalSettings = (
                yield* platform.listConfigByPrefix(AUTHZ_MODE_PREFIX)
            ).entries
        }

        const now = new Date()
        const grantRows = yield* storage(database, (handle) =>
            handle
                .select({
                    id: authzGrants.id,
                    subjectType: authzGrants.subjectType,
                    subjectId: authzGrants.subjectId,
                    scopeType: authzGrants.scopeType,
                    scopeId: authzGrants.scopeId,
                    effect: authzGrants.effect,
                    roleId: authzGrants.roleId,
                })
                .from(authzGrants)
                .where(
                    and(
                        isNull(authzGrants.revokedAt),
                        isNull(authzGrants.condition),
                        isNull(authzGrants.scopeSelector),
                        or(
                            isNull(authzGrants.expiresAt),
                            gt(authzGrants.expiresAt, now)
                        ),
                        or(
                            isNull(authzGrants.notBefore),
                            lte(authzGrants.notBefore, now)
                        ),
                        inArray(authzGrants.effect, ['allow', 'deny'])
                    )
                )
        )

        const builtInNames = new Set(builtInRows.map((row) => row.name))
        const customByName = new Map<
            string,
            { id: string; permissions: readonly string[] }
        >()
        const rolesByName: CatalogueRole[] = builtInRows.map((row) => ({
            name: row.name,
            permissions: [...row.permissions],
            scope: 'platform',
            resourceId: null,
        }))

        for (const row of customRows) {
            // A custom row can never shadow a code-owned role.
            if (
                row.name in SYSTEM_ROLES_TABLE ||
                builtInNames.has(row.name)
            )
                continue
            customByName.set(row.name, {
                id: row.id,
                permissions: [...row.permissions],
            })
            rolesByName.push({
                name: row.name,
                permissions: [...row.permissions],
                scope: row.scope,
                resourceId: row.resourceId,
            })
        }

        const nameById = new Map(
            [...customByName.entries()].map(([name, role]) => [
                role.id,
                name,
            ])
        )
        const assignments: CatalogueAssignment[] = []
        for (const row of grantRows) {
            if (row.roleId === null) continue
            const name = nameById.get(row.roleId)
            if (name === undefined) continue
            if (
                row.subjectType !== 'user' &&
                row.subjectType !== 'organization'
            ) {
                continue
            }
            // `node_selector` needs the node plugin to match labels (`SEC-056`).
            if (row.scopeType === 'node_selector') continue
            assignments.push({
                id: row.id,
                subjectType: row.subjectType,
                subjectId: row.subjectId,
                role: name,
                scope: {
                    kind: row.scopeType,
                    ...(row.scopeId === null ? {} : { id: row.scopeId }),
                },
                effect: row.effect,
            })
        }

        const modes: Record<string, 'shadow' | 'enforce'> = {}
        for (const row of globalSettings) {
            const area = areaOf(row.key)
            const value = row.value.trim().toLowerCase()
            if (area === '') continue
            if (value === 'shadow' || value === 'enforce')
                modes[area] = value
        }

        let killValue: string | undefined
        if (platform === undefined) {
            const [killRow] = yield* storage(database, (handle) =>
                handle
                    .select({ value: appConfig.value })
                    .from(appConfig)
                    .where(eq(appConfig.key, AUTHZ_KILL_SWITCH_KEY))
                    .limit(1)
            )
            killValue = killRow?.value
        } else {
            killValue = (
                yield* platform.getConfig(AUTHZ_KILL_SWITCH_KEY)
            )?.value
        }

        // `AUTH-064`: the organisation factor policy, read with the roles it names. An absent row is "no policy", not
        // "every role must enrol" — an install that never configured one keeps today's behaviour.
        const [policyRow] = yield* storage(database, (handle) =>
            handle
                .select()
                .from(authMfaPolicy)
                .where(eq(authMfaPolicy.id, 'platform'))
                .limit(1)
        )
        const mfaPolicy: MfaPolicy | null =
            policyRow === undefined
                ? null
                : {
                      enabled: policyRow.enabled,
                      factor:
                          policyRow.factor === 'totp' ||
                          policyRow.factor === 'passkey'
                              ? policyRow.factor
                              : 'either',
                      roles: [...policyRow.roles],
                      projects: [...policyRow.projects],
                      updatedAt: policyRow.updatedAt,
                      updatedBy: policyRow.updatedBy,
                  }

        return {
            epoch: epochRow?.value ?? 1,
            roles: rolesByName,
            assignments,
            modes,
            killSwitch:
                killValue?.trim().toLowerCase() === 'shadow'
                    ? 'shadow'
                    : null,
            mfaPolicy,
        }
    })
}
