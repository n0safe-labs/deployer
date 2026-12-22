import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** The scopes a role or assignment can apply at, matching `PermissionCatalogue` on the wire. */
export const authzCatalogueScopeSchema = z.enum([
    'platform',
    'project',
    'group',
    'environment',
    'service',
    'node',
])

/** One role and what it grants: the code vocabulary, stored as data. */
export const authzCatalogueRoleSchema = z.object({
    name: z.string(),
    permissions: z.array(z.string()),
    /** The scope the role was declared for; absent means platform (the legacy shape). */
    scope: authzCatalogueScopeSchema.optional(),
    /** A custom role bound to one resource; null/absent means assignable anywhere at its scope. */
    resourceId: z.string().nullable().optional(),
})

/** Typed grant condition, as the capability snapshot carries it (`AUTHZ-053`). */
export const authzCatalogueConditionSchema = z.union([
    z.object({ ownerOnly: z.literal(true) }).strict(),
    z
        .object({
            notEnvironment: z
                .array(z.enum(['production', 'staging', 'preview', 'dev']))
                .optional(),
        })
        .strict(),
    z.object({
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
        params: z.record(z.string(), z.unknown()),
    }),
])

/** One live custom-role assignment, as the capability snapshot carries it (`FEAT-112`). */
export const authzCatalogueAssignmentSchema = z.object({
    id: z.string(),
    subjectType: z.enum(['user', 'organization']),
    subjectId: z.string(),
    role: z.string(),
    scope: z.object({
        kind: authzCatalogueScopeSchema,
        id: z.string().optional(),
    }),
    effect: z.enum(['allow', 'deny']),
    /** Typed condition; absent means unconditional. */
    condition: authzCatalogueConditionSchema.optional(),
    /** Original `scope_selector` match for a node-selector assignment, when known. */
    scopeSelector: z.record(z.string(), z.string()).optional(),
})

/** A fail-closed refusal seen while reading the catalogue (for example an unresolved node selector). */
export const authzCatalogueViolationSchema = z.object({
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

/**
 * The organisation MFA requirement (`AUTH-064`), carried with the catalogue so a peer enforces the policy identity
 * enforces. `null` means "no policy", never "require nothing".
 */
export const authzCatalogueMfaPolicySchema = z.object({
    enabled: z.boolean(),
    factor: z.enum(['totp', 'passkey', 'either']),
    roles: z.array(z.string()),
    projects: z.array(z.string()),
    updatedAt: z.coerce.date().optional(),
    updatedBy: z.string().nullable().optional(),
})

/**
 * The authorization catalogue as identity serves it to a peer: what every role grants and the epoch it was read at.
 *
 * It is `PermissionCatalogue` from `@deployer/auth/permissions` on the wire. `assignments`, `scope`/`resourceId` and
 * `mfaPolicy` are carried, not dropped: omitting them would silently disable custom-role scope and MFA policy after a
 * split. `modes` and `killSwitch` stay optional because a reader that only needs the policy may ignore the rollout flags.
 */
export const authzCatalogueSnapshotSchema = z.object({
    epoch: z.number().int().min(0),
    roles: z.array(authzCatalogueRoleSchema),
    assignments: z.array(authzCatalogueAssignmentSchema).optional(),
    modes: z.record(z.string(), z.enum(['shadow', 'enforce'])).optional(),
    killSwitch: z.literal('shadow').nullable().optional(),
    mfaPolicy: authzCatalogueMfaPolicySchema.nullable().optional(),
    mfaOrganizationPolicies: z
        .record(z.string(), authzCatalogueMfaPolicySchema)
        .optional(),
    violations: z.array(authzCatalogueViolationSchema).optional(),
})

export type AuthzCatalogueSnapshot = z.infer<
    typeof authzCatalogueSnapshotSchema
>

const catalogueOps = standard.zod(
    authzCatalogueSnapshotSchema,
    'authzCatalogueSnapshot'
)

/**
 * The role catalogue and its epoch (database-per-service).
 *
 * INTERNAL: a peer service asks identity, the single writer of the authz tables, instead of reading them. The call arrives
 * as a SYSTEM actor whose signed claim is addressed to `identity` and expires within a minute, so a process that merely
 * reaches identity's port cannot read the catalogue. The permissions a role grants describe what an attacker gains by
 * stealing an account with it, which is why this is not a public read.
 *
 * Every other service refreshes from it on the 30 s tick of `RoleCatalogueRefresher` (`SEC-055`); the epoch on the answer is
 * how a reader refuses a lagging replica's older catalogue.
 */
export const authzCatalogueSnapshotContract = catalogueOps
    .read()
    .path('/authz/catalogue-snapshot')
    .input(z.object({}))
    .output(authzCatalogueSnapshotSchema)
    .tags('Authz')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The catalogue namespace identity serves to its peers.
 *
 * Deliberately NOT part of `identityContract`: that router is what the BFF delegates to the browser, and a peer-only
 * procedure has no business on the public edge. A peer binds THIS contract directly.
 */
export const authzCatalogueContract = oc.router({
    snapshot: authzCatalogueSnapshotContract,
})

export type AuthzCatalogueContract = typeof authzCatalogueContract
