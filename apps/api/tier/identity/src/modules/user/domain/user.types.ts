import { userSchema } from '@deployer/contracts-entities'

import type { z } from 'zod/v4'

/**
 * The User aggregate. Inferred from the contract's entity schema so the
 * transport and the domain cannot drift.
 */
export type User = z.output<typeof userSchema>

/** What `create` accepts — picked from the entity, never re-declared. */
export type NewUser = Pick<User, 'name' | 'email'> &
    Partial<Pick<User, 'image' | 'role'>> & {
        /** A credential password. Hashed by Better Auth's crypto, stored on the credential account row. */
        readonly password?: string
    }

/** What `update` accepts; audit timestamps are intentionally absent. */
export type UserPatch = Partial<
    Pick<User, 'name' | 'email' | 'emailVerified' | 'role' | 'banned'>
>

/** One session in a self-export. No token: this is a description of the credential, not the credential. */
export type SelfSession = {
    readonly id: string
    readonly createdAt: Date
    readonly expiresAt: Date
    readonly ipAddress: string | null
    readonly userAgent: string | null
    readonly impersonatedBy: string | null
}

/** One API key in a self-export. No key material, no hash. */
export type SelfApiKey = {
    readonly id: string
    readonly name: string | null
    readonly createdAt: Date
    readonly expiresAt: Date | null
    readonly lastUsedAt: Date | null
    readonly enabled: boolean
}

/** One session as an operator sees it. No token, by construction. */
export type UserSessionRow = SelfSession

/**
 * One account's real sign-in security facts.
 *
 * `lastActiveAt` is the newest session `updatedAt` (or `createdAt` before the first update), not a
 * derived "online" flag; `null` means the account has no session row.
 */
export type UserSecurityRow = {
    readonly userId: string
    readonly twoFactorEnabled: boolean
    readonly lastActiveAt: Date | null
}

/** One passkey in a self-export. No public key and no credential id: a description, not a credential. */
export type SelfPasskey = {
    readonly id: string
    readonly name: string | null
    readonly createdAt: Date | null
    readonly deviceType: string | null
    readonly backedUp: boolean
    readonly transports: string[]
}

/** One authorization grant the caller holds. */
export type SelfGrant = {
    readonly roleName: string | null
    readonly permissions: string[] | null
    readonly effect: 'allow' | 'deny'
    readonly scopeType: string
    readonly scopeId: string | null
    readonly source: string
    readonly createdAt: Date
    readonly expiresAt: Date | null
    readonly revokedAt: Date | null
}

export type SelfOrganizationMembership = {
    readonly organizationId: string
    readonly organizationName: string | null
    readonly role: string
    readonly joinedAt: Date
}

export type SelfProjectMembership = {
    readonly projectId: string
    readonly projectName: string | null
    readonly role: string
    readonly invitedAt: Date
    readonly acceptedAt: Date | null
}

export type SelfGroupMembership = {
    readonly groupId: string
    readonly groupName: string | null
    readonly role: string
    readonly createdAt: Date
}

export type SelfNotificationPreferences = {
    readonly enabled: boolean
    readonly emailEnabled: boolean
    readonly eventTypes: string[]
    readonly minSeverity: string | null
    readonly quietHoursEnabled: boolean
    readonly quietHoursStart: string
    readonly quietHoursEnd: string
    readonly quietHoursTimezone: string
    readonly quietHoursAllowCritical: boolean
    readonly digestCadence: string
    readonly digestHour: number
}

export type SelfPushDevice = {
    readonly id: string
    readonly endpoint: string
    readonly deviceName: string | null
    readonly userAgent: string | null
    readonly isActive: boolean
    readonly createdAt: Date
    readonly lastUsedAt: Date | null
}

export type SelfAuditEvent = {
    readonly id: number
    readonly action: string
    readonly actorId: string | null
    readonly targetId: string | null
    readonly ip: string | null
    readonly userAgent: string | null
    readonly detail: Record<string, unknown>
    readonly createdAt: Date
}

/** How many rows an account deletion would cascade away because the caller owns them. */
export type OwnedResourceCounts = {
    readonly groups: number
    readonly projects: number
    readonly environments: number
    readonly environmentTemplates: number
    readonly environmentVariables: number
    readonly variableTemplates: number
    readonly total: number
}

export type SelfExportData = {
    readonly sessions: SelfSession[]
    readonly apiKeys: SelfApiKey[]
    readonly passkeys: SelfPasskey[]
    readonly twoFactorEnabled: boolean
    readonly grants: SelfGrant[]
    readonly organizationMemberships: SelfOrganizationMembership[]
    readonly projectMemberships: SelfProjectMembership[]
    readonly groupMemberships: SelfGroupMembership[]
    readonly notificationPreferences: SelfNotificationPreferences | null
    readonly pushSubscriptions: SelfPushDevice[]
    readonly audit: SelfAuditEvent[]
    readonly auditTruncated: boolean
}

export type { Actor } from '@deployer/shared/core/utils/actor.utils'
