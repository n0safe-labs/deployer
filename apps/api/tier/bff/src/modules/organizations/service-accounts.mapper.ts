import type {
    OrganizationServiceAccount,
    OrganizationServiceAccountIssuedToken,
    OrganizationServiceAccountMembership,
    OrganizationServiceAccountRotatedToken,
    OrganizationServiceAccountScopeType,
    OrganizationServiceAccountStatus,
    OrganizationServiceAccountToken,
} from '@deployer/bff-contracts/modules/organizations'

import { organizationRoleLabelOf, type DateLike } from './organizations.mapper'

function iso(value: DateLike | null | undefined): string | null {
    if (value === null || value === undefined) return null
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

function requiredIso(value: DateLike): string {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

function scopeTypeOf(
    value: string | null | undefined
): OrganizationServiceAccountScopeType {
    return value === 'group' || value === 'environment' ? value : 'project'
}

function statusOf(
    value: string | null | undefined
): OrganizationServiceAccountStatus {
    return value === 'revoked' ? 'revoked' : 'active'
}

/** One token metadata row as identity sends it (dates may arrive as ISO strings over HTTP). */
export interface OrganizationServiceAccountTokenRow {
    id: string
    serviceAccountId: string
    name?: string | null
    tokenPrefix: string
    role: string
    expiresAt: DateLike
    revokedAt?: DateLike | null
    rotatedFromId?: string | null
    rotatedToId?: string | null
    lastUsedAt?: DateLike | null
    createdAt: DateLike
}

export function toServiceAccountToken(
    row: OrganizationServiceAccountTokenRow
): OrganizationServiceAccountToken {
    return {
        id: row.id,
        serviceAccountId: row.serviceAccountId,
        name: row.name ?? null,
        tokenPrefix: row.tokenPrefix,
        role: row.role,
        roleLabel: organizationRoleLabelOf(row.role),
        expiresAt: requiredIso(row.expiresAt),
        revokedAt: iso(row.revokedAt),
        rotatedFromId: row.rotatedFromId ?? null,
        rotatedToId: row.rotatedToId ?? null,
        lastUsedAt: iso(row.lastUsedAt),
        createdAt: requiredIso(row.createdAt),
    }
}

export interface OrganizationServiceAccountMembershipRow {
    id: string
    scopeType?: string | null
    scopeId: string
    role: string
    createdAt: DateLike
}

export function toServiceAccountMembership(
    row: OrganizationServiceAccountMembershipRow
): OrganizationServiceAccountMembership {
    return {
        id: row.id,
        scopeType: scopeTypeOf(row.scopeType),
        scopeId: row.scopeId,
        role: row.role,
        roleLabel: organizationRoleLabelOf(row.role),
        createdAt: requiredIso(row.createdAt),
    }
}

export interface OrganizationServiceAccountRow {
    id: string
    organizationId: string
    name: string
    description?: string | null
    role: string
    status?: string | null
    createdBy?: string | null
    expiresAt?: DateLike | null
    revokedAt?: DateLike | null
    createdAt: DateLike
    updatedAt: DateLike
    tokens?: readonly OrganizationServiceAccountTokenRow[]
    memberships?: readonly OrganizationServiceAccountMembershipRow[]
}

export function toServiceAccount(
    row: OrganizationServiceAccountRow
): OrganizationServiceAccount {
    return {
        id: row.id,
        organizationId: row.organizationId,
        name: row.name,
        description: row.description ?? null,
        role: row.role,
        roleLabel: organizationRoleLabelOf(row.role),
        status: statusOf(row.status),
        createdBy: row.createdBy ?? null,
        expiresAt: iso(row.expiresAt),
        revokedAt: iso(row.revokedAt),
        createdAt: requiredIso(row.createdAt),
        updatedAt: requiredIso(row.updatedAt),
        tokens: (row.tokens ?? []).map(toServiceAccountToken),
        memberships: (row.memberships ?? []).map(toServiceAccountMembership),
    }
}

export function toIssuedServiceAccountToken(issued: {
    token: string
    tokenId: string
    tokenPrefix: string
    tokenMetadata: OrganizationServiceAccountTokenRow
}): OrganizationServiceAccountIssuedToken {
    return {
        token: issued.token,
        tokenId: issued.tokenId,
        tokenPrefix: issued.tokenPrefix,
        tokenMetadata: toServiceAccountToken(issued.tokenMetadata),
    }
}

export function toRotatedServiceAccountToken(rotated: {
    token: string
    tokenId: string
    tokenPrefix: string
    tokenMetadata: OrganizationServiceAccountTokenRow
    rotated: OrganizationServiceAccountTokenRow
}): OrganizationServiceAccountRotatedToken {
    return {
        token: rotated.token,
        tokenId: rotated.tokenId,
        tokenPrefix: rotated.tokenPrefix,
        tokenMetadata: toServiceAccountToken(rotated.tokenMetadata),
        rotated: toServiceAccountToken(rotated.rotated),
    }
}
