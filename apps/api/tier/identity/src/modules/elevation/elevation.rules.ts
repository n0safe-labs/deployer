import { createHash } from 'node:crypto'

import { isPermission } from '@deployer/auth/authz'

import { approvalActionHash } from '@identity/modules/approval/approval.action'

import { ElevationInvalid } from './elevation.errors'

/** A time-boxed JIT elevation lives at least a minute and at most an hour. */
export const ELEVATION_TTL_MIN_SEC = 60
export const ELEVATION_TTL_MAX_SEC = 3_600
/** Break-glass is deliberately shorter: emergencies need less standing time. */
export const ELEVATION_BREAK_GLASS_TTL_MAX_SEC = 1_800
export const ELEVATION_DEFAULT_TTL_SEC = 900
export const ELEVATION_REASON_MIN = 10
export const ELEVATION_REASON_MAX = 500

export const ELEVATION_SCOPE_TYPES = [
    'platform',
    'project',
    'group',
    'environment',
    'service',
    'node',
    'node_selector',
] as const

export type ElevationScopeType = (typeof ELEVATION_SCOPE_TYPES)[number]

export type ElevationStatus =
    'pending' | 'active' | 'revoked' | 'expired' | 'denied'

/** Policy action type bound into the approval request. */
export const ELEVATION_ACTION_GRANT = 'access.elevation.grant'
export const ELEVATION_ACTION_BREAK_GLASS = 'access.break_glass'

export type ElevationActionType =
    typeof ELEVATION_ACTION_GRANT | typeof ELEVATION_ACTION_BREAK_GLASS

export type ElevationDraft = {
    readonly permissions?: readonly string[] | undefined
    readonly roleId?: string | null | undefined
    readonly scopeType: string
    readonly scopeId?: string | null | undefined
    readonly reason: string
    readonly ttlSec?: number | undefined
    readonly breakGlass?: boolean | undefined
}

export type NormalizedElevation = {
    readonly permissions: readonly string[]
    readonly roleId: string | null
    readonly scopeType: ElevationScopeType
    readonly scopeId: string | null
    readonly reason: string
    readonly ttlSec: number
    readonly breakGlass: boolean
    readonly actionType: ElevationActionType
    readonly resourceHash: string
}

export type ElevationNormalization =
    | { readonly ok: true; readonly value: NormalizedElevation }
    | { readonly ok: false; readonly error: ElevationInvalid }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function invalid(reason: string): ElevationNormalization {
    return { ok: false, error: new ElevationInvalid({ reason }) }
}

export function isElevationScopeType(
    value: string
): value is ElevationScopeType {
    return (ELEVATION_SCOPE_TYPES as readonly string[]).includes(value)
}

export function elevationActionType(breakGlass: boolean): ElevationActionType {
    return breakGlass ? ELEVATION_ACTION_BREAK_GLASS : ELEVATION_ACTION_GRANT
}

/**
 * Deterministic hash over the exact scope, tenant, permission set and role a
 * grant is bound to. Approval and the live grant row both reference this value,
 * so an approval for one tenant/scope cannot be replayed for another.
 */
export function elevationResourceHash(input: {
    readonly organizationId: string
    readonly scopeType: string
    readonly scopeId: string | null
    readonly permissions: readonly string[]
    readonly roleId: string | null
}): string {
    return createHash('sha256')
        .update(
            JSON.stringify([
                'deployer:access-elevation:v1',
                input.organizationId,
                input.scopeType,
                input.scopeId,
                input.roleId,
                [...input.permissions].sort(),
            ])
        )
        .digest('hex')
}

/** Canonical hash binding the approval request to `(actionType, elevationId, resourceHash)`. */
export function elevationActionHash(
    actionType: string,
    elevationId: string,
    resourceHash: string
): string {
    return approvalActionHash(actionType, elevationId, resourceHash)
}

/**
 * Permissions placed in the signed node grant token. Requested permissions are
 * preserved; exec elevation also carries `container:exec` (the node exec session
 * check ties sessions to the live grant). A role/break-glass elevation has no
 * direct permission list, so it exposes `container:exec` for the same check.
 */
export function elevationTokenPermissions(input: {
    readonly permissions: readonly string[]
    readonly roleId: string | null
    readonly breakGlass: boolean
}): readonly string[] {
    const permissions = new Set(input.permissions)
    if (
        permissions.has('container:exec') ||
        input.breakGlass ||
        input.roleId !== null
    ) {
        permissions.add('container:exec')
    }
    return [...permissions]
}

/**
 * Validate and normalize a JIT elevation request. Pure: the caller passes the
 * trusted active organization from `currentOrganizationId()`, never client data.
 */
export function normalizeElevationInput(
    input: ElevationDraft,
    organizationId: string
): ElevationNormalization {
    if (typeof input.reason !== 'string') {
        return invalid('reason must be a string')
    }
    const reason = input.reason.trim()
    if (
        reason.length < ELEVATION_REASON_MIN ||
        reason.length > ELEVATION_REASON_MAX
    ) {
        return invalid(
            `reason must be between ${String(ELEVATION_REASON_MIN)} and ${String(ELEVATION_REASON_MAX)} characters`
        )
    }

    const breakGlass = input.breakGlass === true
    const ttlSec = input.ttlSec ?? ELEVATION_DEFAULT_TTL_SEC
    if (
        typeof ttlSec !== 'number' ||
        !Number.isInteger(ttlSec) ||
        ttlSec < ELEVATION_TTL_MIN_SEC ||
        ttlSec > ELEVATION_TTL_MAX_SEC
    ) {
        return invalid(
            `ttlSec must be an integer between ${String(ELEVATION_TTL_MIN_SEC)} and ${String(ELEVATION_TTL_MAX_SEC)} seconds`
        )
    }
    if (breakGlass && ttlSec > ELEVATION_BREAK_GLASS_TTL_MAX_SEC) {
        return invalid(
            `break-glass ttlSec must not exceed ${String(ELEVATION_BREAK_GLASS_TTL_MAX_SEC)} seconds`
        )
    }

    if (typeof input.scopeType !== 'string') {
        return invalid('scopeType must be a string')
    }
    const scopeType = input.scopeType.trim()
    if (!isElevationScopeType(scopeType)) {
        return invalid(`unknown elevation scopeType "${scopeType}"`)
    }

    let scopeId: string | null = null
    if (scopeType === 'platform') {
        if (
            input.scopeId !== undefined &&
            input.scopeId !== null &&
            input.scopeId.trim() !== ''
        ) {
            return invalid('platform scope must not include a scopeId')
        }
    } else {
        if (typeof input.scopeId !== 'string' || input.scopeId.trim() === '') {
            return invalid(`${scopeType} scope requires a non-empty scopeId`)
        }
        scopeId = input.scopeId.trim()
        if (scopeId.length > 256) {
            return invalid('scopeId must be at most 256 characters')
        }
    }

    let roleId: string | null = null
    if (input.roleId !== undefined && input.roleId !== null) {
        if (typeof input.roleId !== 'string' || input.roleId.trim() === '') {
            return invalid('roleId must be a non-empty uuid or null')
        }
        const trimmed = input.roleId.trim()
        if (!UUID.test(trimmed)) {
            return invalid('roleId must be a uuid')
        }
        roleId = trimmed
    }

    const rawPermissions = input.permissions ?? []
    if (!Array.isArray(rawPermissions)) {
        return invalid('permissions must be an array of catalog permissions')
    }
    const permissions: string[] = []
    for (const entry of rawPermissions) {
        if (typeof entry !== 'string' || entry.trim() === '') {
            return invalid('permissions must contain non-empty strings')
        }
        const permission = entry.trim()
        if (!isPermission(permission)) {
            return invalid(
                `"${permission}" is not a permission this platform declares`
            )
        }
        if (!permissions.includes(permission)) permissions.push(permission)
    }

    if (roleId !== null && permissions.length > 0) {
        return invalid(
            'elevation accepts either permissions or roleId, not both'
        )
    }
    if (roleId === null && permissions.length === 0) {
        return invalid('elevation requires permissions or a roleId')
    }

    const actionType = elevationActionType(breakGlass)
    const resourceHash = elevationResourceHash({
        organizationId,
        scopeType,
        scopeId,
        permissions,
        roleId,
    })

    return {
        ok: true,
        value: {
            permissions,
            roleId,
            scopeType,
            scopeId,
            reason,
            ttlSec,
            breakGlass,
            actionType,
            resourceHash,
        },
    }
}
