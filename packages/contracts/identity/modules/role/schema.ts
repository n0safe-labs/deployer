import z from 'zod/v4'

/**
 * The scopes a custom role can be declared for (`FEAT-112`).
 *
 * `global` is the platform level; the other four name the resource the grant is bounded to.
 */
export const roleScopeSchema = z.enum([
    'global',
    'project',
    'group',
    'environment',
    'node',
])

export type RoleScope = z.output<typeof roleScopeSchema>

/**
 * One role, as the tables store it.
 *
 * `permissions` are catalog strings (`"service:deploy"`): the vocabulary is code, a role is data.
 * `resourceId` binds a role to one project/environment/node; null means assignable anywhere at its
 * scope. `assignedCount` is the live custom assignments plus the accounts holding a built-in role.
 */
export const roleSchema = z.object({
    id: z.string(),
    name: z.string(),
    scope: roleScopeSchema,
    resourceId: z.string().nullable(),
    rank: z.number().int(),
    label: z.string(),
    description: z.string().nullable(),
    color: z.string().nullable(),
    isSystem: z.boolean(),
    /**
     * The slug of the template this role was cloned from at create time (provenance
     * only — `permissions` is the resolved set that was submitted), or null when the
     * role was built by hand. Create-time only: a patch never changes it.
     */
    template: z.string().nullable(),
    permissions: z.array(z.string()),
    assignedCount: z.number().int().nonnegative().default(0),
})

export type Role = z.infer<typeof roleSchema>

/**
 * Typed grant-condition kinds (`AUTHZ-002`, `AUTHZ-053`).
 *
 * Parameter shapes per kind (all evaluator-fail-closed when malformed):
 * - `owner`: `{ ownerId: string }`
 * - `environment`: `{ kind: string }`
 * - `time`: `{ notBefore?: ISO string, notAfter?: ISO string }`
 * - `ip`: `{ ip: string }`
 * - `cidr`: `{ cidr: string }` canonical IPv4/IPv6 network + prefix (host bits zero)
 * - `ip-range`: `{ from: string, to: string }` same-family inclusive IPv4/IPv6 range
 * - `weekday`: `{ days: number[] }` non-empty unique integers 0..6 (UTC, 0=Sunday)
 */
export const roleGrantConditionKindSchema = z.enum([
    'owner',
    'environment',
    'time',
    'ip',
    'cidr',
    'ip-range',
    'weekday',
])

/** A live assignment of a custom role to a user (or an organization subject). */
export const roleAssignmentSchema = z.object({
    id: z.string(),
    subjectType: z.enum(['user', 'organization']),
    subjectId: z.string(),
    roleId: z.string(),
    roleName: z.string(),
    roleLabel: z.string(),
    /** The role's declared scope; the assignment scope must match it. */
    roleScope: roleScopeSchema,
    /** The resource the role itself is bound to, when it is. */
    resourceId: z.string().nullable(),
    /** The scope the grant applies at. */
    scope: roleScopeSchema,
    scopeId: z.string().nullable(),
    effect: z.enum(['allow', 'deny']),
    /**
     * Grant lifetime and its typed condition, as the evaluator reads them. A deny
     * always carries a `reason` (the database requires a condition for a deny).
     */
    expiresAt: z.string().nullable(),
    notBefore: z.string().nullable(),
    condition: z
        .object({
            kind: roleGrantConditionKindSchema,
            params: z.record(z.string(), z.unknown()),
            summary: z.string(),
        })
        .nullable(),
    reason: z.string().nullable(),
    createdAt: z.string(),
})

export type RoleAssignment = z.infer<typeof roleAssignmentSchema>

/** What a subject can actually do at one scope, and which grants produced it. */
export const roleEffectiveSchema = z.object({
    subjectId: z.string(),
    scope: roleScopeSchema,
    scopeId: z.string().nullable(),
    builtIn: z.array(z.string()),
    custom: z.array(z.string()),
    permissions: z.array(z.string()),
    denied: z.array(z.string()),
    sources: z.array(z.string()),
})

export type RoleEffective = z.infer<typeof roleEffectiveSchema>
