import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    standardDomainErrorContracts,
    ZodPluginTransformer,
} from '@deployer/orpc-utils'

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
    /**
     * Whether the stored role may administer other accounts at all. This is the identity
     * service's own rule (`admin`/`superAdmin`), so a screen can say "you may not administer
     * accounts" instead of offering a list the server refuses.
     */
    administrator: z.boolean(),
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
    /** The role's catalogue rank, for the rank-aware action gate; `null` when unknown. */
    roleRank: z.number().nullable(),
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
    /**
     * The template the role was created from, provenance only; `permissions` are the resolved
     * set. `null` for a role nobody started from a template (or recorded before provenance was
     * stored); the editor may show "started from X" but must never re-derive grants from it.
     */
    template: z.string().nullable(),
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

/** The typed conditions a grant may carry. `params` is kind-specific and server-validated. */
export const accessGrantConditionKindSchema = z.enum([
    'owner',
    'environment',
    'time',
    'ip',
    'cidr',
    'ip-range',
    'weekday',
])
export type AccessGrantConditionKind = z.output<
    typeof accessGrantConditionKindSchema
>

/** What the stored grant returns: the evaluator's summary plus the params it read. */
export const accessGrantConditionSchema = z.object({
    kind: accessGrantConditionKindSchema,
    params: z.record(z.string(), z.unknown()),
    summary: z.string(),
})
export type AccessGrantCondition = z.output<typeof accessGrantConditionSchema>

/** What the editor sends; `params` defaults to an empty record like the identity contract. */
export const accessGrantConditionInputSchema = z.object({
    kind: accessGrantConditionKindSchema,
    params: z.record(z.string(), z.unknown()).default({}),
})
export type AccessGrantConditionInput = z.input<
    typeof accessGrantConditionInputSchema
>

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
    expiresAt: z.string().nullable(),
    notBefore: z.string().nullable(),
    condition: accessGrantConditionSchema.nullable(),
    /** A deny always records why; an allow may leave it null. */
    reason: z.string().nullable(),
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

// ── Role templates, effective explain, simulation and decisions ──────────────
//
// These mirror the identity service's role contract shapes deliberately: the BFF asks identity
// (the authority) for the template catalogue, the diff, the explanation, the simulation and the
// decision log, and only reshapes the answer for the editor and the preview panel. No rule is
// re-implemented here.

/** A system role a custom role can start from (or the database rows that extend one). */
export const accessRoleTemplateSchema = z.object({
    /** The stored role id; `null` for a code-seeded system template. */
    id: z.string().nullable(),
    slug: z.string(),
    name: z.string(),
    label: z.string(),
    description: z.string().nullable(),
    scope: accessRoleScopeSchema,
    /** The system role this template clones; `null` for a base role. */
    baseRole: z.string().nullable(),
    rank: z.number().int(),
    permissions: z.array(z.string()),
    system: z.boolean(),
    source: z.enum(['system', 'database']),
})
export type AccessRoleTemplate = z.output<typeof accessRoleTemplateSchema>

export const accessRoleTemplatesSchema = z.object({
    templates: z.array(accessRoleTemplateSchema),
})
export type AccessRoleTemplates = z.output<typeof accessRoleTemplatesSchema>

/** One template permission the server refused, with its public reason. Never hidden in the UI. */
export const accessRoleRefusedPermissionSchema = z.object({
    permission: z.string(),
    reason: z.string(),
})
export type AccessRoleRefusedPermission = z.output<
    typeof accessRoleRefusedPermissionSchema
>

/**
 * A template measured against a role's live permissions (`roleId` null for a new role).
 *
 * `current` is what the role holds now, `proposed` what the template would grant, and the three
 * lists are the same comparison the save applies. `refused` names what the actor may not grant.
 */
export const accessRoleCapabilityDiffSchema = z.object({
    templateSlug: z.string(),
    roleId: z.string().nullable(),
    current: z.array(z.string()),
    proposed: z.array(z.string()),
    added: z.array(z.string()),
    removed: z.array(z.string()),
    retained: z.array(z.string()),
    refused: z.array(accessRoleRefusedPermissionSchema),
})
export type AccessRoleCapabilityDiff = z.output<
    typeof accessRoleCapabilityDiffSchema
>

/** One grant that contributed to an effective permission set. */
export const accessRoleGrantExplanationSchema = z.object({
    id: z.string(),
    source: z.enum(['built-in', 'role', 'direct', 'group']),
    role: z.string().nullable(),
    permissions: z.array(z.string()),
    scope: accessRoleScopeSchema,
    scopeId: z.string().nullable(),
    effect: z.enum(['allow', 'deny']),
    expiresAt: z.string().nullable(),
    notBefore: z.string().nullable(),
    condition: z
        .object({
            kind: z.enum([
                'owner',
                'environment',
                'time',
                'ip',
                'cidr',
                'ip-range',
                'weekday',
                'unknown',
            ]),
            summary: z.string(),
        })
        .nullable(),
    /** Granted by a parent scope rather than directly here. */
    inherited: z.boolean(),
})
export type AccessRoleGrantExplanation = z.output<
    typeof accessRoleGrantExplanationSchema
>

/**
 * A typed fail-closed refusal reported by explain/simulate: a missing client IP, an unresolved node
 * selector, or a condition that did not hold/could not be evaluated. Mirrors identity's shape;
 * the BFF forwards it instead of hiding the missing dependency.
 */
export const accessRoleViolationSchema = z.object({
    code: z.enum([
        'client_ip_unavailable',
        'node_selector_unresolved',
        'condition_not_met',
        'unknown_condition',
        'missing_request_fact',
    ]),
    permission: z.string().nullable(),
    grantId: z.string().nullable(),
    dependency: z.string().nullable(),
    detail: z.string(),
})
export type AccessRoleViolation = z.output<typeof accessRoleViolationSchema>

/** The decision for one permission, as the gate would resolve it. */
export const accessEffectiveDecisionSchema = z.object({
    permission: z.string(),
    allowed: z.boolean(),
    reason: z.string(),
    grantId: z.string().nullable(),
    expiresAt: z.string().nullable(),
    conditions: z.array(z.string()),
    /** Why a condition blocked the decision; null when no condition refused it. */
    conditionRefusal: z
        .enum([
            'missing-request-fact',
            'client_ip_unavailable',
            'unknown-condition',
            'condition-not-met',
        ])
        .nullable(),
    /** Typed fail-closed refusals for this permission; empty when none applied. */
    violations: z.array(accessRoleViolationSchema).default([]),
})
export type AccessEffectiveDecision = z.output<
    typeof accessEffectiveDecisionSchema
>

/**
 * Why identity could not attribute a permission to a named grant.
 *
 * `group` is a group-derived permission with no single granting row to show, `undeclared` is a
 * permission no controller declares, and `unresolved-role` is a role the catalogue could not
 * resolve. The screen must surface these instead of implying the `grants` list is complete.
 */
export const accessUnattributedSourceSchema = z.enum([
    'group',
    'undeclared',
    'unresolved-role',
])
export type AccessUnattributedSource = z.output<
    typeof accessUnattributedSourceSchema
>

export const accessUnattributedAccessSchema = z.object({
    source: accessUnattributedSourceSchema,
    detail: z.string(),
    permissions: z.array(z.string()),
})
export type AccessUnattributedAccess = z.output<
    typeof accessUnattributedAccessSchema
>

/**
 * Why a subject's effective permissions are what they are.
 *
 * `allowed` is `null` when the query named no single permission; otherwise it is that
 * permission's verdict. `grants` and `decisions` are the sources and the per-permission reasoning.
 * `unattributed` carries access identity found but could not pin on a grant; empty when every
 * permission is attributed.
 */
export const accessEffectiveExplainSchema = z.object({
    subjectId: z.string(),
    scope: accessRoleScopeSchema,
    scopeId: z.string().nullable(),
    permission: z.string().nullable(),
    allowed: z.boolean().nullable(),
    builtIn: z.array(z.string()),
    custom: z.array(z.string()),
    permissions: z.array(z.string()),
    denied: z.array(z.string()),
    sources: z.array(z.string()),
    grants: z.array(accessRoleGrantExplanationSchema),
    decisions: z.array(accessEffectiveDecisionSchema),
    unattributed: z.array(accessUnattributedAccessSchema),
    /** Typed fail-closed refusals across every evaluated permission and unresolved grant. */
    violations: z.array(accessRoleViolationSchema).default([]),
})
export type AccessEffectiveExplain = z.output<
    typeof accessEffectiveExplainSchema
>

/** One hypothetical grant or revoke. `params` are condition-specific and server-validated. */
export const accessSimulateChangeSchema = z.object({
    kind: z.enum(['grant', 'revoke']),
    roleId: z.uuid().nullable(),
    permissions: z.array(z.string().min(3)).max(200),
    effect: z.enum(['allow', 'deny']),
    expiresAt: z.iso.datetime().nullable(),
    condition: z
        .object({
            kind: z.enum([
                'owner',
                'environment',
                'time',
                'ip',
                'cidr',
                'ip-range',
                'weekday',
            ]),
            params: z.record(z.string(), z.unknown()),
        })
        .nullable(),
})
export type AccessSimulateChange = z.output<typeof accessSimulateChangeSchema>

export const accessSimulateBodySchema = z.object({
    subjectId: z.string().min(1).max(128),
    scope: accessRoleScopeSchema,
    scopeId: z.string().min(1).max(128).optional(),
    requestIp: z.string().trim().min(1).max(128).optional(),
    requestEnvironmentKind: z.string().trim().min(1).max(64).optional(),
    change: accessSimulateChangeSchema,
})
export type AccessSimulateBody = z.input<typeof accessSimulateBodySchema>

/**
 * What a simulated change would do. `applied` is always `false`: this route previews and never
 * persists, so a screen can only ever show a proposal.
 */
export const accessSimulationSchema = z.object({
    subjectId: z.string(),
    scope: accessRoleScopeSchema,
    scopeId: z.string().nullable(),
    applied: z.literal(false),
    before: z.array(z.string()),
    after: z.array(z.string()),
    added: z.array(z.string()),
    removed: z.array(z.string()),
    denied: z.array(z.string()),
    decisions: z.array(accessEffectiveDecisionSchema),
    /** Access identity found but could not pin on a grant; empty when every permission is attributed. */
    unattributed: z.array(accessUnattributedAccessSchema),
    /** Typed fail-closed refusals in the post-change state. */
    violations: z.array(accessRoleViolationSchema).default([]),
})
export type AccessSimulation = z.output<typeof accessSimulationSchema>

/** One recorded gate decision (shadow or enforce), for the decision log. */
export const accessDecisionSchema = z.object({
    id: z.number().int().nonnegative(),
    at: z.string(),
    actorId: z.string(),
    actorRole: z.string().nullable(),
    actorKind: z.string(),
    permission: z.string(),
    resource: z.string(),
    action: z.string(),
    scope: accessRoleScopeSchema,
    scopeId: z.string().nullable(),
    decision: z.enum(['allow', 'deny']),
    mode: z.enum(['shadow', 'enforce']),
    enforced: z.boolean(),
    wouldStatus: z.number().int(),
    reason: z.string(),
    /** The request named a permission no controller declares. */
    undeclared: z.boolean(),
    correlationId: z.string().nullable(),
})
export type AccessDecision = z.output<typeof accessDecisionSchema>

export const accessDecisionPageSchema = z.object({
    items: z.array(accessDecisionSchema),
    /** The retention ceiling the writer enforces: "short" and "pruned" stay distinguishable. */
    bounded: z.number().int().positive(),
})
export type AccessDecisionPage = z.output<typeof accessDecisionPageSchema>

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
    /** The inviter's display name; `null` when the account was deleted or the read had no name. */
    invitedBy: z.string().nullable(),
    /**
     * The last recorded delivery answer for this invitation. `true` only when SMTP accepted it,
     * `false` only when a delivery attempt is recorded as failed, and `null` when no result was
     * recorded or the outbox has not finished trying (pending/sending).
     */
    emailDelivered: z.boolean().nullable(),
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
    /** Canonical CIDR allowlist; empty means no IP restriction. */
    ipAllowlist: z.array(z.string()),
    /** `platform`, or the project/environment the credential is for. */
    scope: z.object({
        type: z.enum(['platform', 'project', 'environment']),
        projectId: z.string().nullable(),
        environmentId: z.string().nullable(),
        /** Resolved names when the screen's read could supply them; never invented. */
        projectName: z.string().nullable(),
        environmentName: z.string().nullable(),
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
    correlationId: z.string().nullable(),
    requestId: z.string().nullable(),
    traceparent: z.string().nullable(),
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
    /** True when SMTP accepted the message during this request. */
    emailDelivered: z.boolean(),
    /** Why it was not mailed, safe to show; null when delivered. */
    emailReason: z.string().nullable(),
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

/** End every session and API key of a person. A critical action. */
export const accessUsersRevokeAllSessionsContract = usersOps
    .create()
    .path('/access/users/{id}/sessions/revoke-all')
    .input((b) => b.params(idParams).body(z.object({})))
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
    /**
     * The template the editor started from. The BFF forwards it to identity on create only, and
     * identity stores it as provenance on the role; permissions are still derived from
     * `permissions` alone, so a forged slug changes no grant, only the recorded origin.
     */
    template: z.string().min(1).max(64).nullable().optional(),
})

/** Create a custom platform role. A critical action. */
export const accessRolesCreateContract = rolesOps
    .create()
    .path('/access/roles')
    .input((b) => b.body(accessRoleBodySchema))
    .output(accessRoleBaseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The update body: every field optional and NO defaults.
 *
 * `.partial()` on the create body would keep its `.default()` wrappers, and Zod
 * applies a default to an absent optional field. A label-only PATCH would then
 * silently write `rank: 0`, `scope: 'global'` and `description: null`, demoting
 * or un-scoping the role. Keep this schema explicit; the identity contract has
 * the same shape for the same reason.
 */
export const accessRolePatchSchema = z.object({
    label: z.string().min(2).max(64).optional(),
    rank: z.coerce.number().int().min(-1).max(10).optional(),
    description: z.string().max(280).nullable().optional(),
    scope: accessRoleScopeSchema.optional(),
    resourceId: z.string().min(1).nullable().optional(),
    permissions: z.array(z.string().min(3)).max(200).optional(),
})

/** Edit a custom role. The name cannot change. A critical action. */
export const accessRolesUpdateContract = rolesOps
    .patch()
    .path('/access/roles/{id}')
    .input((b) => b.params(idParams).body(accessRolePatchSchema))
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
                // Mirrors the identity contract: an explicit deny needs a reason and may not
                // outlive a year; any grant may carry an expiry and a typed condition.
                effect: z.enum(['allow', 'deny']).default('allow'),
                expiresAt: z.iso.datetime().nullable().default(null),
                condition: accessGrantConditionInputSchema
                    .nullable()
                    .default(null),
                reason: z.string().trim().max(280).nullable().default(null),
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

const templateOps = standard.zod(
    accessRoleTemplatesSchema,
    'accessRoleTemplates'
)
const templateDiffOps = standard.zod(
    accessRoleCapabilityDiffSchema,
    'accessRoleCapabilityDiff'
)
const explainOps = standard.zod(
    accessEffectiveExplainSchema,
    'accessEffectiveExplain'
)
const simulationOps = standard.zod(accessSimulationSchema, 'accessSimulation')
const decisionOps = standard.zod(accessDecisionSchema, 'accessDecision')

/** The templates a new custom role can start from, optionally narrowed to one scope. */
export const accessRoleTemplatesContract = templateOps
    .list()
    .path('/access/role-templates')
    .input((b) =>
        b.query(z.object({ scope: accessRoleScopeSchema.optional() }))
    )
    .output(accessRoleTemplatesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** What one template would add to and remove from a role; `roleId` absent measures a new role. */
export const accessRoleTemplateDiffContract = templateDiffOps
    .read()
    .path('/access/role-templates/{slug}/diff')
    .input((b) =>
        b
            .params(z.object({ slug: z.string().min(1).max(64) }))
            .query(z.object({ roleId: z.uuid().optional() }))
    )
    .output(accessRoleCapabilityDiffSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Why a subject holds (or is refused) a permission at one scope, with its grants. */
export const accessEffectiveContract = explainOps
    .list()
    .path('/access/effective')
    .input((b) =>
        b.query(
            z.object({
                subjectId: z.string().min(1).max(128),
                scope: accessRoleScopeSchema,
                scopeId: z.string().min(1).max(128).optional(),
                permission: z.string().min(3).optional(),
                requestIp: z.string().trim().min(1).max(128).optional(),
                requestEnvironmentKind: z
                    .string()
                    .trim()
                    .min(1)
                    .max(64)
                    .optional(),
            })
        )
    )
    .output(accessEffectiveExplainSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Preview a grant or revoke. POST because the change is typed, never persisted (`applied: false`). */
export const accessSimulateContract = simulationOps
    .create()
    .path('/access/simulate')
    .input((b) => b.body(accessSimulateBodySchema))
    .output(accessSimulationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The gate's recorded decisions, newest first. Read-only: the log is written by the gate. */
export const accessDecisionLogContract = decisionOps
    .list()
    .path('/access/decision-log')
    .input((b) =>
        b.query(
            z.object({
                limit: z.coerce.number().int().min(1).max(200).default(50),
            })
        )
    )
    .output(accessDecisionPageSchema)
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

/** Rotate the token and extend a pending or expired invitation. The new token is shown once. */
export const accessInvitationsResendContract = invitationOps
    .create()
    .path('/access/invitations/{id}/resend')
    .input((b) => b.params(idParams).body(z.object({})))
    .output(accessInvitationIssuedSchema)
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
                 *
                 * Required here on purpose: the UI must choose a scope explicitly,
                 * so an omitted field can never silently become a platform key.
                 */
                scope: accessApiKeyScopeSchema,
                /** Optional source IP/CIDR allowlist; absent or empty means no restriction. */
                ipAllowlist: z.array(z.string()).optional(),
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
                    /**
                     * Optional allowlist override for the replacement. Absent keeps the old key's
                     * allowlist; `[]` clears it on the replacement.
                     */
                    ipAllowlist: z.array(z.string()).optional(),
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
export const accessAuditFiltersSchema = z
    .object({
        action: z.string().optional(),
        actorId: z.string().optional(),
        targetId: z.string().optional(),
        group: z
            .enum(['sign-in', 'created', 'changed', 'removed', 'other'])
            .optional(),
        resource: z
            .enum([
                'people',
                'roles',
                'invitations',
                'keys',
                'sessions',
                'other',
            ])
            .optional(),
        outcome: z.enum(['success', 'refused']).optional(),
        from: z.iso.datetime().optional(),
        to: z.iso.datetime().optional(),
        correlationId: z.string().trim().max(200).optional(),
        requestId: z.string().trim().max(200).optional(),
        traceparent: z.string().trim().max(200).optional(),
    })
    .superRefine((value, context) => {
        if (
            value.from !== undefined &&
            value.to !== undefined &&
            new Date(value.to).getTime() < new Date(value.from).getTime()
        ) {
            context.addIssue({
                code: 'custom',
                message: 'to must be on or after from',
                path: ['to'],
            })
        }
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

// ── Access review (recertification) ─────────────────────────────────────────
//
// A review is a persisted campaign over REAL grants, not a browser list. The screen composes the
// campaign, the frozen snapshot and the decisions; the server owns the snapshot, the apply step
// and the audit evidence. Every write is a server fact: a decision that was not stored did not
// happen, and a revoke that identity refused is an `applyError` the completion panel must show.
//
// `grantRef` is the only part the apply step reads. `grantSnapshot` is what the reviewer saw and
// what the export carries; it is allowed to contain the person's name and email (the grant already
// holds them) and nothing else.

export const accessReviewStatusSchema = z.enum([
    'draft',
    'active',
    'completed',
    'cancelled',
])
export type AccessReviewStatus = z.output<typeof accessReviewStatusSchema>

export const accessReviewScopeSchema = z.enum([
    'organization',
    'project',
    'role',
])
export type AccessReviewScope = z.output<typeof accessReviewScopeSchema>

export const accessReviewRecurrenceSchema = z.enum([
    'none',
    'monthly',
    'quarterly',
    'annual',
])
export type AccessReviewRecurrence = z.output<
    typeof accessReviewRecurrenceSchema
>

export const accessReviewDecisionSchema = z.enum(['keep', 'revoke', 'flag'])
export type AccessReviewDecision = z.output<typeof accessReviewDecisionSchema>

export const accessReviewGrantKindSchema = z.enum([
    'organization_member',
    'role_grant',
    /** A person whose `user.role` is the platform role; it has no revocable grant row. */
    'platform_role',
    /** A legacy project membership row (`project_collaborators`). */
    'project_collaborator',
    /** A grant on the project's group subtree (`group_grants`). */
    'group_grant',
])
export type AccessReviewGrantKind = z.output<typeof accessReviewGrantKindSchema>

/** The exact identifiers the apply step needs. `grantId` is null for a membership row. */
export const accessReviewGrantRefSchema = z
    .object({
        organizationId: z.string(),
        role: z.string(),
        scopeType: z.enum([
            'organization',
            'platform',
            'project',
            'group',
            'environment',
            'service',
        ]),
        scopeId: z.string().nullable(),
        grantId: z.string().nullable(),
    })
    .strict()
export type AccessReviewGrantRef = z.output<typeof accessReviewGrantRefSchema>

/**
 * What the reviewer saw, frozen at snapshot time.
 *
 * One flat shape rather than a discriminated union: the two grant kinds differ only in which
 * fields are populated, and a single object survives a jsonb round-trip without a second tag to
 * keep in step. `email` is the only contact detail; nothing else about the account is copied.
 */
export const accessReviewGrantSnapshotSchema = z
    .object({
        kind: accessReviewGrantKindSchema,
        role: z.string(),
        roleLabel: z.string().nullable(),
        name: z.string(),
        email: z.string().nullable(),
        scope: z
            .enum([
                'organization',
                'platform',
                'project',
                'group',
                'environment',
                'service',
            ])
            .nullable(),
        scopeId: z.string().nullable(),
        /** The group's name for a `group_grant`; null for every other kind. */
        groupName: z.string().nullable(),
        effect: z.enum(['allow', 'deny']).nullable(),
        source: z.string().nullable(),
        /**
         * ISO instant of the holder's most recent platform-audit event, frozen at snapshot
         * time. `null` when the audit store has no event for them: the UI must say "no recorded
         * activity", not "never active".
         */
        lastUsedAt: z.string().nullable(),
        /** Whether this review can revoke the grant through identity. */
        revocable: z.boolean(),
        /** Why not, in words for the reviewer; non-null exactly when `revocable` is false. */
        revokeBlockedReason: z.string().nullable(),
    })
    .strict()
export type AccessReviewGrantSnapshot = z.output<
    typeof accessReviewGrantSnapshotSchema
>

/** One active-organization member the create form can name as reviewer. Read model, never evidence. */
export const accessReviewReviewerSchema = z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    role: z.string(),
    roleLabel: z.string(),
    /** Whether this member's live organization role may act as a reviewer (owner or admin). */
    canReview: z.boolean(),
    /** Why this member cannot act as a reviewer; null exactly when `canReview` is true. */
    reviewBlockedReason: z.string().nullable(),
})
export type AccessReviewReviewer = z.output<typeof accessReviewReviewerSchema>

export const accessReviewReviewersSchema = z.object({
    organizationId: z.string().nullable(),
    reviewers: z.array(accessReviewReviewerSchema),
})
export type AccessReviewReviewers = z.output<typeof accessReviewReviewersSchema>

/** The counters the campaign list and the progress bar share. All counts are real rows. */
export const accessReviewCountsSchema = z.object({
    total: z.number().int().nonnegative(),
    decided: z.number().int().nonnegative(),
    keep: z.number().int().nonnegative(),
    revoke: z.number().int().nonnegative(),
    flag: z.number().int().nonnegative(),
    undecided: z.number().int().nonnegative(),
    /** Revokes identity confirmed. */
    applied: z.number().int().nonnegative(),
    /** Revokes that were attempted and refused (or are waiting for a retry). */
    failed: z.number().int().nonnegative(),
})
export type AccessReviewCounts = z.output<typeof accessReviewCountsSchema>

export const accessReviewCampaignSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    name: z.string(),
    scope: accessReviewScopeSchema,
    projectId: z.string().nullable(),
    /** The role a `role` campaign reviews; `null` for organization/project campaigns. */
    roleId: z.string().nullable(),
    /** The role's slug at snapshot-plan time, for display when the catalogue row is later gone. */
    roleName: z.string().nullable(),
    status: accessReviewStatusSchema,
    recurrence: accessReviewRecurrenceSchema,
    dueAt: z.string().nullable(),
    reviewerUserIds: z.array(z.string()),
    createdBy: z.string(),
    startedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    previousCampaignId: z.string().nullable(),
    nextDueAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    /** Derived from `dueAt < now` and a still-open status; never stored. */
    overdue: z.boolean(),
    counts: accessReviewCountsSchema,
})
export type AccessReviewCampaign = z.output<typeof accessReviewCampaignSchema>

export const accessReviewItemSchema = z.object({
    id: z.string(),
    campaignId: z.string(),
    subjectUserId: z.string(),
    subjectLabel: z.string(),
    grantKind: accessReviewGrantKindSchema,
    grantRef: accessReviewGrantRefSchema,
    grantSnapshot: accessReviewGrantSnapshotSchema,
    grantKey: z.string(),
    decision: accessReviewDecisionSchema.nullable(),
    decidedBy: z.string().nullable(),
    decidedAt: z.string().nullable(),
    note: z.string().nullable(),
    appliedAt: z.string().nullable(),
    applyError: z.string().nullable(),
    createdAt: z.string(),
})
export type AccessReviewItem = z.output<typeof accessReviewItemSchema>

export const accessReviewDetailSchema = z.object({
    campaign: accessReviewCampaignSchema,
    /** Deterministic: subject label, then grant key. */
    items: z.array(accessReviewItemSchema),
})
export type AccessReviewDetail = z.output<typeof accessReviewDetailSchema>

export const accessReviewPageSchema = z.object({
    items: z.array(accessReviewCampaignSchema),
    /** Present when another page exists; send it back as `beforeId`. */
    nextBeforeId: z.string().nullable(),
})
export type AccessReviewPage = z.output<typeof accessReviewPageSchema>

export const accessReviewCreateBodySchema = z
    .object({
        name: z.string().trim().min(1).max(120),
        scope: accessReviewScopeSchema,
        projectId: z.string().min(1).max(128).nullable().optional(),
        /** The role a `role` campaign reviews; required there, ignored/null elsewhere. */
        roleId: z.string().min(1).max(128).nullable().optional(),
        recurrence: accessReviewRecurrenceSchema.default('none'),
        /** The deadline for this cycle. A recurring campaign defaults it from `now`. */
        dueAt: z.iso.datetime().nullable().optional(),
        /** At least one reviewer is required; the server validates every id against the directory. */
        reviewerUserIds: z.array(z.string().min(1).max(128)).min(1).max(50),
    })
    .refine((body) => body.scope !== 'project' || body.projectId != null, {
        message: 'a project review needs projectId',
        path: ['projectId'],
    })
    .refine((body) => body.scope !== 'role' || body.roleId != null, {
        message: 'a role review needs roleId',
        path: ['roleId'],
    })
    .refine((body) => body.scope !== 'role' || body.projectId == null, {
        message: 'a role review cannot also name a projectId',
        path: ['projectId'],
    })
export type AccessReviewCreateBody = z.input<
    typeof accessReviewCreateBodySchema
>

export const accessReviewDecisionBodySchema = z.object({
    decision: accessReviewDecisionSchema,
    note: z.string().trim().max(500).nullable().optional(),
})
export type AccessReviewDecisionBody = z.input<
    typeof accessReviewDecisionBodySchema
>

/** One revoke identity refused; the panel shows the subject and the service's words. */
export const accessReviewFailedRevokeSchema = z.object({
    itemId: z.string(),
    subjectLabel: z.string(),
    error: z.string(),
})
export type AccessReviewFailedRevoke = z.output<
    typeof accessReviewFailedRevokeSchema
>

/**
 * The honest completion answer.
 *
 * `partial` means at least one revoke did not apply: the campaign stays `active`, the failed
 * items remain listed, and the caller may retry. `completed` is never returned for a partial run.
 */
export const accessReviewApplyResultSchema = z.object({
    outcome: z.enum(['completed', 'partial']),
    revoked: z.number().int().nonnegative(),
    failed: z.array(accessReviewFailedRevokeSchema),
    campaign: accessReviewCampaignSchema,
    /** The successor created by a recurrence, when this run created (or found) one. */
    nextCampaignId: z.string().nullable(),
})
export type AccessReviewApplyResult = z.output<
    typeof accessReviewApplyResultSchema
>

export const accessReviewExportQuerySchema = z.object({
    format: z.enum(['json', 'csv']).default('json'),
})
export type AccessReviewExportQuery = z.output<
    typeof accessReviewExportQuerySchema
>

export const accessReviewExportSchema = z.object({
    format: z.enum(['json', 'csv']),
    filename: z.string(),
    /** The file body. JSON is pretty canonical JSON; CSV is one row per item. */
    content: z.string(),
    /** SHA-256 over the canonical JSON of the evidence body (campaign + items). */
    contentHash: z.string(),
    generatedAt: z.string(),
    campaignId: z.string(),
    itemCount: z.number().int().nonnegative(),
})
export type AccessReviewExport = z.output<typeof accessReviewExportSchema>

export const accessReviewReminderStatusSchema = z.enum(['sent', 'refused'])
export type AccessReviewReminderStatus = z.output<
    typeof accessReviewReminderStatusSchema
>

/**
 * One persisted reminder attempt for a campaign.
 *
 * A refusal records why no reminder was sent: `dependency` names the missing channel or
 * configuration and `reason` is the operator-facing sentence. `sent` is impossible until a
 * mail transport actually accepts the message.
 */
export const accessReviewReminderSchema = z.object({
    id: z.string(),
    campaignId: z.string(),
    requestedBy: z.string(),
    status: accessReviewReminderStatusSchema,
    dependency: z.string().nullable(),
    reason: z.string(),
    createdAt: z.string(),
})
export type AccessReviewReminder = z.output<typeof accessReviewReminderSchema>

/** The persisted reminder attempts for one campaign, oldest first. */
export const accessReviewRemindersSchema = z.object({
    items: z.array(accessReviewReminderSchema),
})
export type AccessReviewReminders = z.output<typeof accessReviewRemindersSchema>

/** The optional reminder note; the BFF records the attempt but has no transport to send it. */
export const accessReviewReminderRequestSchema = z.object({
    message: z.string().trim().max(1000).optional(),
})
export type AccessReviewReminderRequest = z.input<
    typeof accessReviewReminderRequestSchema
>

const reviewCampaignOps = standard.zod(
    accessReviewCampaignSchema,
    'accessReviewCampaign'
)
const reviewItemOps = standard.zod(accessReviewItemSchema, 'accessReviewItem')
const reviewReviewerOps = standard.zod(
    accessReviewReviewersSchema,
    'accessReviewReviewers'
)
const reviewReminderOps = standard.zod(
    accessReviewReminderSchema,
    'accessReviewReminder'
)
const reviewIdParams = z.object({ id: z.uuid() })
const reviewItemParams = z.object({
    id: z.uuid(),
    itemId: z.uuid(),
})

const reviewErrors = (
    e: Parameters<typeof standardDomainErrorContracts>[0]
) => [...standardDomainErrorContracts(e)]

/** One organization's campaigns, newest first. `beforeId` is the keyset cursor. */
export const accessReviewListQuerySchema = z.object({
    status: accessReviewStatusSchema.optional(),
    scope: accessReviewScopeSchema.optional(),
    roleId: z.uuid().optional(),
    beforeId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
})
export type AccessReviewListQuery = z.output<typeof accessReviewListQuerySchema>

export const accessReviewListContract = reviewCampaignOps
    .list()
    .path('/access/review')
    .input((b) => b.query(accessReviewListQuerySchema))
    .output(accessReviewPageSchema)
    .tags('Access review')
    .errors(reviewErrors)
    .build()

/**
 * The active organization's members who may be named reviewers.
 *
 * A read model only: reviewers are stored on the campaign as ids, so the directory can change
 * names/roles without rewriting frozen evidence. No active organization answers an explicit null
 * organization and an empty list, never an error.
 */
export const accessReviewReviewersContract = reviewReviewerOps
    .list()
    .path('/access/reviewers')
    .input((b) => b.query(z.object({})))
    .output(accessReviewReviewersSchema)
    .tags('Access review')
    .errors(reviewErrors)
    .build()

/** One campaign with its frozen items and counters. */
export const accessReviewGetContract = reviewCampaignOps
    .read({ idFieldName: 'id' })
    .path('/access/review/{id}')
    .input((b) => b.params(reviewIdParams))
    .output(accessReviewDetailSchema)
    .tags('Access review')
    .errors(reviewErrors)
    .build()

/** Compose a draft. The snapshot itself is taken by `start`, so a draft never claims stale grants. */
export const accessReviewCreateContract = reviewCampaignOps
    .create()
    .path('/access/review')
    .input((b) => b.body(accessReviewCreateBodySchema))
    .output(accessReviewDetailSchema)
    .tags('Access review')
    .errors(reviewErrors)
    .build()

/**
 * Freeze the current grants into items and open the campaign.
 *
 * Idempotent while active: a second start returns the same snapshot instead of re-reading
 * identity and inserting a second item per grant.
 */
export const accessReviewStartContract = new RouteBuilder({
    method: 'POST',
    path: '/access/review/{id}/start',
    use: new ZodPluginTransformer(),
    input: z.undefined(),
})
    .input((b) => b.params(reviewIdParams))
    .output(accessReviewDetailSchema)
    .tags('Access review')
    .errors(reviewErrors)
    .build()

/** Keep, revoke or flag one grant. Re-deciding before completion replaces the decision. */
export const accessReviewDecideContract = reviewItemOps
    .update({ idFieldName: 'itemId', idSchema: z.uuid() })
    .method('POST')
    .path('/access/review/{id}/items/{itemId}/decision')
    .input((b) =>
        b.params(reviewItemParams).body(accessReviewDecisionBodySchema)
    )
    .output(accessReviewItemSchema)
    .tags('Access review')
    .errors(reviewErrors)
    .build()

/**
 * Apply the revokes and complete the campaign.
 *
 * Every item must be decided; the route refuses with `CONFLICT` and the undecided count rather
 * than inventing a default. A failed identity write leaves the campaign active and returns
 * `outcome: 'partial'` with the failing items.
 */
export const accessReviewCompleteContract = new RouteBuilder({
    method: 'POST',
    path: '/access/review/{id}/complete',
    use: new ZodPluginTransformer(),
    input: z.undefined(),
})
    .input((b) => b.params(reviewIdParams))
    .output(accessReviewApplyResultSchema)
    .tags('Access review')
    .errors(reviewErrors)
    .build()

/** Re-attempt only the revokes that have not applied yet. Never re-applies a kept or flagged item. */
export const accessReviewRetryContract = new RouteBuilder({
    method: 'POST',
    path: '/access/review/{id}/retry',
    use: new ZodPluginTransformer(),
    input: z.undefined(),
})
    .input((b) => b.params(reviewIdParams))
    .output(accessReviewApplyResultSchema)
    .tags('Access review')
    .errors(reviewErrors)
    .build()

/** Stop an open campaign. Decisions already applied stay applied; nothing is rolled back. */
export const accessReviewCancelContract = new RouteBuilder({
    method: 'POST',
    path: '/access/review/{id}/cancel',
    use: new ZodPluginTransformer(),
    input: z.undefined(),
})
    .input((b) => b.params(reviewIdParams))
    .output(accessReviewCampaignSchema)
    .tags('Access review')
    .errors(reviewErrors)
    .build()

/** Deterministic evidence: campaign metadata plus every item, with a SHA-256 content hash. */
export const accessReviewExportContract = reviewCampaignOps
    .list()
    .path('/access/review/{id}/export')
    .input((b) => b.params(reviewIdParams).query(accessReviewExportQuerySchema))
    .output(accessReviewExportSchema)
    .tags('Access review')
    .errors(reviewErrors)
    .build()

/** Reminder attempts persisted for a campaign, oldest first. Refusals name the missing dependency. */
export const accessReviewRemindersContract = reviewReminderOps
    .list()
    .path('/access/review/{id}/reminders')
    .input((b) => b.params(reviewIdParams))
    .output(accessReviewRemindersSchema)
    .tags('Access review')
    .errors(reviewErrors)
    .build()

/**
 * Ask for a reminder to be sent to the campaign's reviewers.
 *
 * The BFF has no mail transport: the attempt is persisted as `refused` with dependency
 * `mail_transport_missing` and the route fails with a typed refusal carrying the same reason.
 * A `sent` reminder is impossible until a transport exists.
 */
export const accessReviewRemindContract = reviewReminderOps
    .create()
    .path('/access/review/{id}/remind')
    .input((b) =>
        b.params(reviewIdParams).body(accessReviewReminderRequestSchema)
    )
    .output(accessReviewReminderSchema)
    .tags('Access review')
    .errors(reviewErrors)
    .build()

export const accessReviewContract = oc.router({
    list: accessReviewListContract,
    reviewers: accessReviewReviewersContract,
    get: accessReviewGetContract,
    create: accessReviewCreateContract,
    start: accessReviewStartContract,
    decide: accessReviewDecideContract,
    complete: accessReviewCompleteContract,
    retry: accessReviewRetryContract,
    cancel: accessReviewCancelContract,
    export: accessReviewExportContract,
    reminders: accessReviewRemindersContract,
    remind: accessReviewRemindContract,
})
export type AccessReviewContract = typeof accessReviewContract

export const accessContract = oc.router({
    overview: accessOverviewContract,
    users: oc.router({
        list: accessUsersListContract,
        get: accessUsersGetContract,
        setRole: accessUsersSetRoleContract,
        setSuspension: accessUsersSetSuspensionContract,
        setPassword: accessUsersSetPasswordContract,
        revokeSession: accessUsersRevokeSessionContract,
        revokeAllSessions: accessUsersRevokeAllSessionsContract,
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
        templates: accessRoleTemplatesContract,
        templateDiff: accessRoleTemplateDiffContract,
    }),
    effective: accessEffectiveContract,
    simulate: accessSimulateContract,
    decisionLog: accessDecisionLogContract,
    invitations: oc.router({
        list: accessInvitationsListContract,
        create: accessInvitationsCreateContract,
        revoke: accessInvitationsRevokeContract,
        resend: accessInvitationsResendContract,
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
    review: accessReviewContract,
})
