import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Access: who can sign in, what each role allows, who was invited, which API keys exist and what
 * the audit log recorded. Every procedure is shaped for one screen of the Access section.
 *
 * ── WHY `notChecked` IS AN ENUM OF SOURCES ──────────────────────────────────
 * A block that could not be read and a block that is empty are different facts. Each composed
 * source that fails is NAMED here and its block is left empty, so a screen says "not checked"
 * instead of drawing a healthy-looking nothing. A procedure whose ONLY source fails fails whole:
 * the dashboard shows a read error, never an empty list.
 *
 * ── WHY THE VIEWER'S CAPABILITIES COME FROM HERE ────────────────────────────
 * The screen hides what the caller may not do. It asks the server which capabilities the caller
 * holds (from the role catalogue, so a custom role resolves) instead of restating a role table in
 * the browser. The identity service is still the authority on every write.
 *
 * ── WHY `grantable` IS A SERVER FACT ────────────────────────────────────────
 * A role picker that offers a role the server will refuse is a control that cannot work. The
 * server compares ranks and marks which roles the caller may assign.
 *
 * Every exported symbol is prefixed `access` so `index.ts` can `export *` without collisions.
 */

/** The sources an Access screen composes; a failed one is named in `notChecked`. */
export const accessSourceSchema = z.enum([
    'accounts',
    'roles',
    'invitations',
    'stepUp',
    'sessions',
    'security',
    'history',
    'projects',
    'environments',
    'nodes',
])
export type AccessSource = z.output<typeof accessSourceSchema>

/** Who is looking, and what they hold. */
export const accessViewerSchema = z.object({
    userId: z.string(),
    /** The role slug stored on the account. */
    role: z.string().nullable(),
    /** The role's rank in the catalogue; `null` when the catalogue could not be read. */
    rank: z.number().nullable(),
    /** Permission keys such as `user:list`. */
    capabilities: z.array(z.string()),
})
export type AccessViewer = z.output<typeof accessViewerSchema>

/** Whether the caller's session has proved itself recently enough for critical actions. */
export const accessStepUpSchema = z.object({
    steppedUp: z.boolean(),
    /** A passkey proof inside the window: what a critical action needs. */
    critical: z.boolean(),
    method: z.enum(['passkey', 'totp']).nullable(),
    expiresAt: z.string().nullable(),
    windowSeconds: z.number(),
})
export type AccessStepUp = z.output<typeof accessStepUpSchema>

/** A role the caller may pick when inviting someone or minting a key. */
export const accessRoleOptionSchema = z.object({
    name: z.string(),
    label: z.string(),
    rank: z.number(),
})
export type AccessRoleOption = z.output<typeof accessRoleOptionSchema>

// ── Overview ─────────────────────────────────────────────────────────────────

export const accessOverviewSchema = z.object({
    viewer: accessViewerSchema,
    stepUp: accessStepUpSchema.nullable(),
    /** `null` is "not counted", never zero. */
    counts: z.object({
        accounts: z.number().nullable(),
        suspended: z.number().nullable(),
        superAdmins: z.number().nullable(),
        admins: z.number().nullable(),
        pendingInvitations: z.number().nullable(),
        platformRoles: z.number().nullable(),
    }),
    notChecked: z.array(accessSourceSchema),
    generatedAt: z.string(),
})
export type AccessOverview = z.output<typeof accessOverviewSchema>

// ── People ───────────────────────────────────────────────────────────────────

export const accessUserRowSchema = z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    emailVerified: z.boolean(),
    role: z.string().nullable(),
    /** The catalogue label, or the slug when the catalogue has no such row. */
    roleLabel: z.string().nullable(),
    suspended: z.boolean(),
    createdAt: z.string(),
    /**
     * The `two_factor_enabled` column, verbatim. `null` when the security read failed (named
     * `security` in `notChecked`), never a guessed `false`.
     */
    twoFactorEnabled: z.boolean().nullable(),
    /** Newest session activity; `null` when the person never signed in or the read failed. */
    lastActiveAt: z.string().nullable(),
    isYou: z.boolean(),
})
export type AccessUserRow = z.output<typeof accessUserRowSchema>

export const accessUsersSchema = z.object({
    items: z.array(accessUserRowSchema),
    total: z.number(),
    limit: z.number(),
    offset: z.number(),
    /** Platform roles for the filter; empty with `roles` in `notChecked` when unreadable. */
    roles: z.array(accessRoleOptionSchema),
    notChecked: z.array(accessSourceSchema),
})
export type AccessUsers = z.output<typeof accessUsersSchema>

export const accessSessionSchema = z.object({
    id: z.string(),
    /** The raw user agent; the screen words it. */
    device: z.string().nullable(),
    ipAddress: z.string().nullable(),
    createdAt: z.string(),
    expiresAt: z.string(),
    impersonated: z.boolean(),
    /** The session the caller is looking through (only when the person is the caller). */
    isCurrent: z.boolean(),
})
export type AccessSession = z.output<typeof accessSessionSchema>

export const accessHistoryEntrySchema = z.object({
    id: z.number(),
    action: z.string(),
    createdAt: z.string(),
})
export type AccessHistoryEntry = z.output<typeof accessHistoryEntrySchema>

export const accessUserDetailSchema = z.object({
    /** `null` when no account has this id. */
    user: accessUserRowSchema.nullable(),
    /** What the person's role grants; `null` when the catalogue has no such role or was unreadable. */
    role: z
        .object({
            name: z.string(),
            label: z.string(),
            description: z.string().nullable(),
            rank: z.number(),
            permissions: z.array(z.string()),
        })
        .nullable(),
    sessions: z.array(accessSessionSchema),
    history: z.array(accessHistoryEntrySchema),
    notChecked: z.array(accessSourceSchema),
})
export type AccessUserDetail = z.output<typeof accessUserDetailSchema>

// ── Roles ────────────────────────────────────────────────────────────────────

export const accessRiskSchema = z.enum([
    'read',
    'write',
    'admin',
    'destructive',
    'reveal',
])

/** The scope a custom role is declared for; `global` is the platform level. */
export const accessRoleScopeSchema = z.enum([
    'global',
    'project',
    'group',
    'environment',
    'node',
])

export const accessPermissionSchema = z.object({
    key: z.string(),
    resource: z.string(),
    action: z.string(),
    label: z.string(),
    description: z.string(),
    risk: accessRiskSchema,
    /** The scopes a role may grant it at; the editor greys it out elsewhere. */
    scopes: z.array(accessRoleScopeSchema),
    /** The caller holds it and a custom role may carry it. */
    grantable: z.boolean(),
})
export type AccessPermission = z.output<typeof accessPermissionSchema>

export const accessPermissionGroupSchema = z.object({
    resource: z.string(),
    label: z.string(),
    permissions: z.array(accessPermissionSchema),
})
export type AccessPermissionGroup = z.output<typeof accessPermissionGroupSchema>

export const accessRoleBaseSchema = z.object({
    id: z.string(),
    name: z.string(),
    label: z.string(),
    description: z.string().nullable(),
    rank: z.number(),
    scope: accessRoleScopeSchema,
    /** One resource a role is bound to; `null` means assignable anywhere at its scope. */
    resourceId: z.string().nullable(),
    isSystem: z.boolean(),
    permissions: z.array(z.string()),
    /** Live custom assignments plus accounts holding a built-in role. */
    assignedCount: z.number().int().nonnegative(),
})
export type AccessRoleBase = z.output<typeof accessRoleBaseSchema>

export const accessRoleSchema = accessRoleBaseSchema.extend({
    /** How many accounts/assignments hold the role; `null` when it could not be counted. */
    holders: z.number().nullable(),
    /** The caller may assign this role (it ranks below their own, or they hold its capabilities). */
    grantable: z.boolean(),
})
export type AccessRole = z.output<typeof accessRoleSchema>

/** One live custom-role assignment, for the assignment table. */
export const accessRoleAssignmentSchema = z.object({
    id: z.string(),
    subjectType: z.enum(['user', 'organization']),
    subjectId: z.string(),
    /** The account's display name/email, when the identity read could supply it. */
    subjectLabel: z.string().nullable(),
    roleId: z.string(),
    roleName: z.string(),
    roleLabel: z.string(),
    roleScope: accessRoleScopeSchema,
    resourceId: z.string().nullable(),
    scope: accessRoleScopeSchema,
    scopeId: z.string().nullable(),
    /** The project/environment/node name, when the screen had one. */
    scopeLabel: z.string().nullable(),
    effect: z.enum(['allow', 'deny']),
    createdAt: z.string(),
})
export type AccessRoleAssignment = z.output<typeof accessRoleAssignmentSchema>

/** One choice for the scope picker. */
export const accessRoleScopeOptionSchema = z.object({
    id: z.string(),
    label: z.string(),
    scope: z.enum(['project', 'environment', 'node']),
    /** The owning project of an environment, so the editor can show where it sits. */
    parentId: z.string().nullable(),
})
export type AccessRoleScopeOption = z.output<typeof accessRoleScopeOptionSchema>

export const accessRoleScopeOptionsSchema = z.object({
    options: z.array(accessRoleScopeOptionSchema),
    notChecked: z.array(accessSourceSchema),
})
export type AccessRoleScopeOptions = z.output<
    typeof accessRoleScopeOptionsSchema
>

/** The effective permissions of one subject at one scope, with the grants that produced them. */
export const accessRoleEffectiveSchema = z.object({
    subjectId: z.string(),
    scope: accessRoleScopeSchema,
    scopeId: z.string().nullable(),
    builtIn: z.array(z.string()),
    custom: z.array(z.string()),
    permissions: z.array(z.string()),
    denied: z.array(z.string()),
    sources: z.array(z.string()),
})
export type AccessRoleEffective = z.output<typeof accessRoleEffectiveSchema>

export const accessRolesSchema = z.object({
    roles: z.array(accessRoleSchema),
    catalog: z.array(accessPermissionGroupSchema),
    /** Live assignments; empty with `roles` in `notChecked` when unreadable. */
    assignments: z.array(accessRoleAssignmentSchema),
    notChecked: z.array(accessSourceSchema),
})
export type AccessRoles = z.output<typeof accessRolesSchema>

// ── Invitations ──────────────────────────────────────────────────────────────

export const accessInvitationSchema = z.object({
    id: z.string(),
    email: z.string(),
    role: z.string(),
    roleLabel: z.string(),
    status: z.enum(['pending', 'used', 'expired', 'revoked']),
    createdAt: z.string(),
    expiresAt: z.string(),
    usedAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
})
export type AccessInvitation = z.output<typeof accessInvitationSchema>

export const accessInvitationsSchema = z.object({
    items: z.array(accessInvitationSchema),
    ttlHours: z.number(),
    grantableRoles: z.array(accessRoleOptionSchema),
    notChecked: z.array(accessSourceSchema),
})
export type AccessInvitations = z.output<typeof accessInvitationsSchema>

/**
 * What the public accept page shows before the recipient commits to anything. `state` is a word the
 * page can act on: only `pending` shows the form, the others say why the link no longer works.
 */
export const accessInvitationPreviewSchema = z.object({
    email: z.string(),
    role: z.string(),
    roleLabel: z.string(),
    /** The inviter's display name; `null` when that account no longer exists. */
    invitedBy: z.string().nullable(),
    expiresAt: z.string(),
    state: z.enum(['pending', 'expired', 'used', 'revoked']),
})
export type AccessInvitationPreview = z.output<
    typeof accessInvitationPreviewSchema
>

export const accessInvitationAcceptBodySchema = z.object({
    name: z.string().trim().min(1).max(120),
    password: z.string().min(8).max(200),
})

export const accessInvitationAcceptedSchema = z.object({
    ok: z.literal(true),
    /** Where the dashboard sends the new account next: the sign-in page. */
    redirectTo: z.string(),
})
export type AccessInvitationAccepted = z.output<
    typeof accessInvitationAcceptedSchema
>

// ── API keys ─────────────────────────────────────────────────────────────────

/** The project/environment a key was minted for; `platform` is the whole account. */
export const accessApiKeyScopeSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('platform') }),
    z.object({
        type: z.literal('project'),
        projectId: z.string().min(1),
    }),
    z.object({
        type: z.literal('environment'),
        projectId: z.string().min(1),
        environmentId: z.string().min(1),
    }),
])

export const accessApiKeySchema = z.object({
    id: z.string(),
    name: z.string(),
    /** The recognisable prefix; never the secret. */
    prefix: z.string().nullable(),
    role: z.string(),
    roleLabel: z.string(),
    permissions: z.array(z.string()),
    /** `platform`, or the project/environment the credential is for. */
    scope: z.object({
        type: z.enum(['platform', 'project', 'environment']),
        projectId: z.string().nullable(),
        environmentId: z.string().nullable(),
    }),
    /** Rotation lineage: the key this one replaced, and its replacement. */
    rotatedFromId: z.string().nullable(),
    rotatedToId: z.string().nullable(),
    /** End of the overlap; the old key refuses authentication after it. */
    rotationEndsAt: z.string().nullable(),
    state: z.enum(['active', 'expired', 'disabled']),
    expiresAt: z.string().nullable(),
    createdAt: z.string(),
    lastUsedAt: z.string().nullable(),
    /** Set by a soft revoke; shown as `disabled` and kept for the audit trail. */
    revokedAt: z.string().nullable(),
})
export type AccessApiKey = z.output<typeof accessApiKeySchema>

export const accessApiKeysSchema = z.object({
    items: z.array(accessApiKeySchema),
    grantableRoles: z.array(accessRoleOptionSchema),
    maxExpiryDays: z.number(),
    notChecked: z.array(accessSourceSchema),
})
export type AccessApiKeys = z.output<typeof accessApiKeysSchema>

// ── Audit log ────────────────────────────────────────────────────────────────

export const accessAuditEntrySchema = z.object({
    id: z.number(),
    action: z.string(),
    /** "User 8c2f1a90… changed the role of 77ab…": the log row as a sentence. */
    sentence: z.string(),
    actor: z.object({
        kind: z.enum(['user', 'mesh-member', 'system', 'none']),
        id: z.string().nullable(),
        label: z.string(),
    }),
    targetId: z.string().nullable(),
    result: z.enum(['success', 'refused']),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    /** One level of the recorded detail; a sensitive key is `redacted` and has no value. */
    detail: z.array(
        z.object({
            key: z.string(),
            value: z.string().nullable(),
            redacted: z.boolean(),
        })
    ),
    createdAt: z.string(),
})
export type AccessAuditEntry = z.output<typeof accessAuditEntrySchema>

export const accessAuditPageSchema = z.object({
    items: z.array(accessAuditEntrySchema),
    hasMore: z.boolean(),
    /** Pass as `beforeId` to read the next, older page. */
    nextBeforeId: z.number().nullable(),
})
export type AccessAuditPage = z.output<typeof accessAuditPageSchema>

export const accessAuditExportSchema = z.object({
    csv: z.string(),
    rows: z.number(),
    /** The export cap applied: narrow the filters for the rest. */
    truncated: z.boolean(),
})
export type AccessAuditExport = z.output<typeof accessAuditExportSchema>

// ── Mutation answers ─────────────────────────────────────────────────────────

const accessUserRoleChangedSchema = z.object({
    id: z.string(),
    role: z.string(),
})
const accessUserSuspensionSchema = z.object({
    id: z.string(),
    suspended: z.boolean(),
})
const accessInvitationIssuedSchema = z.object({
    invitation: accessInvitationSchema,
    /** Shown once; nothing can read it back. */
    token: z.string(),
})
const accessApiKeyMintedSchema = z.object({
    apiKey: accessApiKeySchema,
    /** Shown once; nothing can read it back. */
    key: z.string(),
})

// ── Procedures ───────────────────────────────────────────────────────────────

const idParams = z.object({ id: z.string().min(1) })

const overviewOps = standard.zod(accessOverviewSchema, 'accessOverview')
const usersOps = standard.zod(z.object({ id: z.string() }), 'accessUser')
const rolesOps = standard.zod(z.object({ id: z.string() }), 'accessRole')
const invitationOps = standard.zod(
    z.object({ id: z.string() }),
    'accessInvitation'
)
const keyOps = standard.zod(z.object({ id: z.string() }), 'accessApiKey')
const auditOps = standard.zod(z.object({ id: z.string() }), 'accessAudit')

export const accessOverviewContract = overviewOps
    .list()
    .path('/access')
    .input(z.object({}).optional())
    .output(accessOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const accessUsersListQuerySchema = z.object({
    q: z.string().optional(),
    role: z.string().optional(),
    status: z.enum(['all', 'suspended']).default('all'),
    sort: z.enum(['name', 'email', 'createdAt']).default('createdAt'),
    direction: z.enum(['asc', 'desc']).default('desc'),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
})

export const accessUsersListContract = usersOps
    .list()
    .path('/access/users')
    .input((b) => b.query(accessUsersListQuerySchema))
    .output(accessUsersSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const accessUsersGetContract = usersOps
    .read()
    .path('/access/users/{id}')
    .input((b) => b.params(idParams))
    .output(accessUserDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Change a person's platform role. A critical action: needs a recent passkey proof. */
export const accessUsersSetRoleContract = usersOps
    .create()
    .path('/access/users/{id}/role')
    .input((b) =>
        b.params(idParams).body(z.object({ role: z.string().min(2).max(32) }))
    )
    .output(accessUserRoleChangedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Suspend or reinstate a person. A critical action: needs a recent passkey proof. */
export const accessUsersSetSuspensionContract = usersOps
    .create()
    .path('/access/users/{id}/suspension')
    .input((b) => b.params(idParams).body(z.object({ suspended: z.boolean() })))
    .output(accessUserSuspensionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Set a temporary password and end every session of the person. A critical action. */
export const accessUsersSetPasswordContract = usersOps
    .create()
    .path('/access/users/{id}/password')
    .input((b) =>
        b
            .params(idParams)
            .body(z.object({ password: z.string().min(8).max(128) }))
    )
    .output(z.object({ updated: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** End one session of a person. A critical action. */
export const accessUsersRevokeSessionContract = usersOps
    .delete()
    .path('/access/users/{id}/sessions/{sessionId}')
    .input((b) =>
        b.params(
            z.object({ id: z.string().min(1), sessionId: z.string().min(1) })
        )
    )
    .output(z.object({ revoked: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Delete a person's account. A critical action. */
export const accessUsersDeleteContract = usersOps
    .delete()
    .path('/access/users/{id}')
    .input((b) => b.params(idParams))
    .output(z.object({ deleted: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const accessRolesListContract = rolesOps
    .list()
    .path('/access/roles')
    .input(z.object({}).optional())
    .output(accessRolesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const accessRoleBodySchema = z.object({
    name: z
        .string()
        .min(2)
        .max(32)
        .regex(/^[a-z][a-z0-9_-]*$/),
    label: z.string().min(2).max(64),
    rank: z.coerce.number().int().min(-1).max(10).default(0),
    description: z.string().max(280).nullable().default(null),
    scope: accessRoleScopeSchema.default('global'),
    resourceId: z.string().min(1).nullable().default(null),
    permissions: z.array(z.string().min(3)).max(200),
})

/** Create a custom platform role. A critical action. */
export const accessRolesCreateContract = rolesOps
    .create()
    .path('/access/roles')
    .input((b) => b.body(accessRoleBodySchema))
    .output(accessRoleBaseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Edit a custom role. The name cannot change. A critical action. */
export const accessRolesUpdateContract = rolesOps
    .patch()
    .path('/access/roles/{id}')
    .input((b) =>
        b
            .params(idParams)
            .body(accessRoleBodySchema.omit({ name: true }).partial())
    )
    .output(accessRoleBaseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Delete a custom role nobody holds or is assigned. A critical action. */
export const accessRolesDeleteContract = rolesOps
    .delete()
    .path('/access/roles/{id}')
    .input((b) => b.params(idParams))
    .output(z.object({ deleted: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const assignmentOps = standard.zod(
    accessRoleAssignmentSchema,
    'accessRoleAssignment'
)

/** Every live assignment, optionally narrowed to one subject or role. */
export const accessRolesAssignmentsContract = assignmentOps
    .list()
    .path('/access/roles/assignments')
    .input((b) =>
        b.query(
            z.object({
                subjectId: z.string().optional(),
                roleId: z.string().optional(),
            })
        )
    )
    .output(z.object({ assignments: z.array(accessRoleAssignmentSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Assign a custom role at a scope. A critical action. */
export const accessRolesAssignContract = assignmentOps
    .create()
    .path('/access/roles/assignments')
    .input((b) =>
        b.body(
            z.object({
                subjectType: z.enum(['user', 'organization']).default('user'),
                subjectId: z.string().min(1),
                roleId: z.string().min(1),
                scope: accessRoleScopeSchema,
                scopeId: z.string().min(1).nullable().default(null),
            })
        )
    )
    .output(accessRoleAssignmentSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Revoke an assignment. A critical action. */
export const accessRolesUnassignContract = assignmentOps
    .delete()
    .path('/access/roles/assignments/{id}')
    .input((b) => b.params(idParams))
    .output(z.object({ revoked: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The effective-permission preview for a person at a scope. */
export const accessRolesEffectiveContract = assignmentOps
    .list()
    .path('/access/roles/effective')
    .input((b) =>
        b.query(
            z.object({
                subjectId: z.string().min(1),
                scope: accessRoleScopeSchema,
                scopeId: z.string().optional(),
            })
        )
    )
    .output(accessRoleEffectiveSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Projects, environments and nodes the editor can bind a scoped role to. */
export const accessRolesScopeOptionsContract = assignmentOps
    .list()
    .path('/access/roles/scope-options')
    .input(z.object({}).optional())
    .output(accessRoleScopeOptionsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const accessInvitationsListContract = invitationOps
    .list()
    .path('/access/invitations')
    .input(z.object({}).optional())
    .output(accessInvitationsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const accessInvitationsCreateContract = invitationOps
    .create()
    .path('/access/invitations')
    .input((b) =>
        b.body(z.object({ email: z.email(), role: z.string().min(2).max(32) }))
    )
    .output(accessInvitationIssuedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const accessInvitationsRevokeContract = invitationOps
    .delete()
    .path('/access/invitations/{id}')
    .input((b) => b.params(idParams))
    .output(z.object({ revoked: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * PUBLIC. The recipient has no account yet, so nothing here needs a session: the single-use,
 * expiring token in the link is the credential. The answer names only what the accept page greets
 * the person with.
 */
export const accessInvitationPreviewContract = invitationOps
    .read()
    .path('/access/invitations/preview/{token}')
    .input((b) => b.params(z.object({ token: z.string().min(16).max(256) })))
    .output(accessInvitationPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** PUBLIC. Spend the token and create the account; the person then signs in with it. */
export const accessInvitationAcceptContract = invitationOps
    .create()
    .path('/access/invitations/accept')
    .input((b) =>
        b.body(
            accessInvitationAcceptBodySchema.extend({
                token: z.string().min(16).max(256),
            })
        )
    )
    .output(accessInvitationAcceptedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const accessKeysListContract = keyOps
    .list()
    .path('/access/keys')
    .input(z.object({}).optional())
    .output(accessApiKeysSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const accessKeysCreateContract = keyOps
    .create()
    .path('/access/keys')
    .input((b) =>
        b.body(
            z.object({
                name: z.string().min(1).max(80),
                role: z.string().min(2).max(32),
                // The identity service caps the lifetime at one year.
                expiresInDays: z.coerce.number().int().min(1).max(365),
                /**
                 * The resource the key is for. The identity service records it and
                 * the dashboard shows it; the role remains the capability ceiling.
                 */
                scope: accessApiKeyScopeSchema.optional(),
            })
        )
    )
    .output(accessApiKeyMintedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Rename one key. The secret, ceiling and lifetime are untouched. */
export const accessKeysRenameContract = keyOps
    .update({ idFieldName: 'id', idSchema: z.string().min(1) })
    .path('/access/keys/{id}')
    .input((b) =>
        b
            .params(idParams)
            .body(z.object({ name: z.string().trim().min(1).max(80) }))
    )
    .output(accessApiKeySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Replace a key with a new one (`AUTH-021`).
 *
 * Both keys authenticate until the overlap ends, so a CI secret can be swapped
 * without a failed pipeline. The answer carries the new key once.
 */
export const accessKeysRotateContract = keyOps
    .create()
    .path('/access/keys/{id}/rotate')
    .input((b) =>
        b.params(idParams).body(
            z
                .object({
                    expiresInDays: z.coerce
                        .number()
                        .int()
                        .min(1)
                        .max(365)
                        .optional(),
                    overlapHours: z.coerce
                        .number()
                        .int()
                        .min(1)
                        .max(72)
                        .optional(),
                })
                .optional()
        )
    )
    .output(accessApiKeyMintedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const accessKeysRevokeContract = keyOps
    .delete()
    .path('/access/keys/{id}')
    .input((b) => b.params(idParams))
    .output(z.object({ revoked: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The filters the log page and its export share. */
export const accessAuditFiltersSchema = z.object({
    action: z.string().optional(),
    actorId: z.string().optional(),
    targetId: z.string().optional(),
})

export const accessAuditListContract = auditOps
    .list()
    .path('/access/audit')
    .input((b) =>
        b.query(
            accessAuditFiltersSchema.extend({
                beforeId: z.coerce.number().int().positive().optional(),
                limit: z.coerce.number().int().min(1).max(200).default(50),
            })
        )
    )
    .output(accessAuditPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const accessAuditExportContract = auditOps
    .list()
    .path('/access/audit/export')
    .input((b) => b.query(accessAuditFiltersSchema))
    .output(accessAuditExportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const accessContract = oc.router({
    overview: accessOverviewContract,
    users: oc.router({
        list: accessUsersListContract,
        get: accessUsersGetContract,
        setRole: accessUsersSetRoleContract,
        setSuspension: accessUsersSetSuspensionContract,
        setPassword: accessUsersSetPasswordContract,
        revokeSession: accessUsersRevokeSessionContract,
        delete: accessUsersDeleteContract,
    }),
    roles: oc.router({
        list: accessRolesListContract,
        create: accessRolesCreateContract,
        update: accessRolesUpdateContract,
        delete: accessRolesDeleteContract,
        assignments: accessRolesAssignmentsContract,
        assign: accessRolesAssignContract,
        unassign: accessRolesUnassignContract,
        effective: accessRolesEffectiveContract,
        scopeOptions: accessRolesScopeOptionsContract,
    }),
    invitations: oc.router({
        list: accessInvitationsListContract,
        create: accessInvitationsCreateContract,
        revoke: accessInvitationsRevokeContract,
        preview: accessInvitationPreviewContract,
        accept: accessInvitationAcceptContract,
    }),
    keys: oc.router({
        list: accessKeysListContract,
        create: accessKeysCreateContract,
        rename: accessKeysRenameContract,
        rotate: accessKeysRotateContract,
        revoke: accessKeysRevokeContract,
    }),
    audit: oc.router({
        list: accessAuditListContract,
        export: accessAuditExportContract,
    }),
})
