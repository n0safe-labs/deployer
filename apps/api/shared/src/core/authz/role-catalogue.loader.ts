import { and, eq, gt, inArray, isNull, like, lte, or } from 'drizzle-orm'

import { SYSTEM_ROLES_TABLE } from '@deployer/auth/authz'
import type { MfaPolicy, PermissionViolation } from '@deployer/auth/authz'
import {
    catalogueAssignments,
    type CatalogueAssignment,
    type CatalogueRole,
    type NodeInventoryEntry,
} from '@deployer/auth/permissions'
import { clusterNodes } from '@deployer/schema/global/fleet/cluster'
import {
    authzEpoch,
    authzGrantConditions,
    authzGrants,
    authzRoles,
    roles,
} from '@deployer/schema/global/identity/index'
import { authMfaPolicy } from '@deployer/schema/global/identity/mfa-policy'
import type { AuthMfaPolicyRow } from '@deployer/schema/global/identity/mfa-policy'
import { appConfig } from '@deployer/schema/global/platform/app-config'

import { AUTHZ_MODE_PREFIX } from './area-modes'

import type { GlobalDatabase } from '../modules/database/global/global-database/global-database.service'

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
    /** The platform factor policy (`AUTH-064`), or null when none is configured. */
    readonly mfaPolicy: MfaPolicy | null
    /** Organisation factor overrides (`AUTH-064`) keyed by organisation id; empty when none exists. */
    readonly mfaOrganizationPolicies: Readonly<Record<string, MfaPolicy>>
    /** Fail-closed refusals from the read (for example an unresolved node selector). */
    readonly violations?: readonly PermissionViolation[]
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
 * Assignments are read live with their typed condition and any `node_selector`; a condition is
 * evaluated at decision time (missing facts fail closed), and a node selector is expanded against
 * the active `cluster_nodes` inventory (inventory failure omits the assignment fail-closed). The
 * rollout flags live beside the catalogue because they are read on the same tick: one snapshot,
 * one set of modes, so an area cannot be enforced against a catalogue that has not loaded yet.
 */
function mfaPolicyOfRow(row: AuthMfaPolicyRow): MfaPolicy {
    return {
        enabled: row.enabled,
        factor:
            row.factor === 'totp' || row.factor === 'passkey'
                ? row.factor
                : 'either',
        roles: [...row.roles],
        projects: [...row.projects],
        updatedAt: row.updatedAt,
        updatedBy: row.updatedBy,
    }
}

export async function loadRoleCatalogue(
    db: GlobalDatabase
): Promise<RoleCatalogue> {
    const [epochRow] = await db
        .select()
        .from(authzEpoch)
        .where(eq(authzEpoch.id, 'global'))
        .limit(1)

    const builtInRows = await db
        .select({
            name: roles.name,
            permissions: roles.permissions,
            scope: roles.scope,
        })
        .from(roles)
        .where(eq(roles.scope, 'platform'))

    const customRows = await db
        .select({
            id: authzRoles.id,
            name: authzRoles.name,
            scope: authzRoles.scopeKind,
            permissions: authzRoles.permissions,
            resourceId: authzRoles.resourceId,
        })
        .from(authzRoles)

    const globalSettings = await db
        .select({ key: appConfig.key, value: appConfig.value })
        .from(appConfig)
        .where(like(appConfig.key, `${AUTHZ_MODE_PREFIX}%`))

    const now = new Date()
    const grantRows = await db
        .select({
            id: authzGrants.id,
            subjectType: authzGrants.subjectType,
            subjectId: authzGrants.subjectId,
            scopeType: authzGrants.scopeType,
            scopeId: authzGrants.scopeId,
            scopeSelector: authzGrants.scopeSelector,
            effect: authzGrants.effect,
            roleId: authzGrants.roleId,
            conditionJson: authzGrants.condition,
            conditionKind: authzGrantConditions.kind,
            conditionParams: authzGrantConditions.params,
            conditionReason: authzGrantConditions.reason,
        })
        .from(authzGrants)
        .leftJoin(
            authzGrantConditions,
            eq(authzGrantConditions.grantId, authzGrants.id)
        )
        .where(
            and(
                isNull(authzGrants.revokedAt),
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
        if (row.name in SYSTEM_ROLES_TABLE || builtInNames.has(row.name))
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
        [...customByName.entries()].map(([name, role]) => [role.id, name])
    )
    let nodes: NodeInventoryEntry[] | null = null
    let inventoryUnavailableReason: string | null = null
    if (grantRows.some((row) => row.scopeType === 'node_selector')) {
        try {
            const nodeRows = await db
                .select({
                    nodeId: clusterNodes.nodeId,
                    labels: clusterNodes.labels,
                    status: clusterNodes.status,
                    healthy: clusterNodes.healthy,
                })
                .from(clusterNodes)
                .where(
                    and(
                        eq(clusterNodes.status, 'active'),
                        eq(clusterNodes.healthy, true)
                    )
                )
            nodes = nodeRows
                .filter((row) => {
                    const status: unknown = row.status
                    const healthy: unknown = row.healthy
                    return (
                        (status === undefined || status === 'active') &&
                        healthy !== false &&
                        typeof row.nodeId === 'string' &&
                        row.nodeId.length > 0
                    )
                })
                .map((row) => ({
                    nodeId: row.nodeId,
                    labels: row.labels ?? null,
                }))
        } catch (cause) {
            nodes = null
            inventoryUnavailableReason =
                cause instanceof Error ? cause.message : String(cause)
        }
    }
    const { assignments, violations } = catalogueAssignments({
        rows: grantRows,
        roleNameById: nameById,
        nodes,
        inventoryUnavailableReason,
    })

    const modes: Record<string, 'shadow' | 'enforce'> = {}
    for (const row of globalSettings) {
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

    // `AUTH-064`: the platform floor and organisation overrides, read with the roles they name. An absent row is
    // "no policy", not "every role must enrol" — an install that never configured one keeps today's behaviour.
    const policyRows = await db.select().from(authMfaPolicy)
    const platformPolicyRow = policyRows.find(
        (row) => row.id === 'platform' || row.organizationId === null
    )
    const mfaPolicy: MfaPolicy | null =
        platformPolicyRow === undefined
            ? null
            : mfaPolicyOfRow(platformPolicyRow)
    const mfaOrganizationPolicies: Record<string, MfaPolicy> = {}
    for (const row of policyRows) {
        if (
            row.id === 'platform' ||
            row.organizationId === null ||
            row.organizationId.trim() === ''
        )
            continue
        mfaOrganizationPolicies[row.organizationId] = mfaPolicyOfRow(row)
    }

    return {
        epoch: epochRow?.value ?? 1,
        roles: rolesByName,
        assignments,
        modes,
        killSwitch:
            killRow?.value.trim().toLowerCase() === 'shadow' ? 'shadow' : null,
        mfaPolicy,
        mfaOrganizationPolicies,
        ...(violations.length === 0 ? {} : { violations }),
    }
}
