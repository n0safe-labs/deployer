import { ForbiddenError, ValidationError } from '@n0safe-labs/errors'

import { collaboratorSchema, projectSchema } from '@deployer/contracts-entities'

import type { z } from 'zod/v4'

/**
 * The Project aggregate.
 *
 * ── WHY THE TYPES ARE INFERRED, NOT DECLARED ────────────────────────────────
 * `projectSchema` and `collaboratorSchema` (in `@deployer/contracts-entities`) are
 * the single source of truth for what a project and a collaborator ARE. An
 * equivalent `interface Project` here would be a second definition that drifts the
 * first time a column is added.
 */
export type Project = z.output<typeof projectSchema>
export type Collaborator = z.output<typeof collaboratorSchema>

/**
 * The role vocabulary, taken from the contract.
 *
 * ── WHY THIS IS DERIVED AND NOT A LOCAL UNION ───────────────────────────────
 * The role names are defined once, in the permission builder
 * (`@deployer/auth`, surfaced through `projectRoleSchema`). Spelling them out
 * again here is how the service layer came to check for `"admin"` and
 * `"developer"` — two names that exist in NEITHER the builder nor the database.
 * Because `allowedRoles.includes(collaborator.role)` simply never matched, every
 * non-owner collaborator was denied everything: `maintainer` and `deployer`
 * holders could not read a project they had been invited to.
 *
 * Deriving the union from the schema makes that class of bug impossible to write:
 * a role that is not in the contract does not type-check.
 */
export type ProjectRole = Collaborator['role']

/**
 * What a caller is trying to do, as a LEVEL rather than a list of roles.
 *
 * ── WHY LEVELS ─────────────────────────────────────────────────────────────
 * The service asked 32 questions of the form "is the caller one of
 * `["owner","admin","developer","member"]`?", repeating the role list at every
 * call site. That is the policy stated 32 times, and it drifted. A named level
 * says the intent ONCE ("this operation is a read"), so the matrix below is the
 * only place the answer lives — and a call site reads as what it means rather
 * than as a list a reader has to evaluate.
 */
export type ProjectAccess = 'read' | 'deploy' | 'manage' | 'admin'

/**
 * Who may do what.
 *
 * Derived from `projectBuilder` in `@deployer/auth` rather than invented here:
 * `owner` has all project permissions, `maintainer` has project read+update and
 * `manageCollaborators`, `deployer` has project read plus service/deployment
 * write, `viewer` has read everywhere. Each set below is that statement restated
 * as a lookup, so the two cannot disagree.
 */
const ACCESS_GRANTS: Readonly<Record<ProjectAccess, ReadonlySet<ProjectRole>>> =
    {
        /** Reading the project and its resources. */
        read: new Set<ProjectRole>([
            'owner',
            'maintainer',
            'deployer',
            'member',
        ]),
        /** Changing what runs: services, environments, deployments. */
        deploy: new Set<ProjectRole>(['owner', 'maintainer', 'deployer']),
        /** Changing how the project is configured. */
        manage: new Set<ProjectRole>(['owner', 'maintainer']),
        /** Membership: who else is in the project, and as what. */
        admin: new Set<ProjectRole>(['owner', 'maintainer']),
    }

/** The fields a collaborator record must never be able to grant itself. */
const RESERVED_ROLE: ProjectRole = 'owner'

/**
 * How many collaborator records a project may hold used to be a platform-wide
 * constant here. It is now derived from the project's plan (`entitlements.seats`
 * minus the owner's seat) by `collaboratorSeatLimit`, so a larger plan widens it
 * and a smaller plan narrows it without a code change. The atomic insert in
 * `ProjectStore.createCollaborator` still counts and inserts under the project
 * row lock, so two concurrent invites cannot both take the last seat.
 */

/**
 * Authority, ascending. Used only to stop a member from granting a role at or
 * above their own — the same list `PROJECT_ROLES` publishes, read as an order.
 */
const ROLE_RANK: Readonly<Record<ProjectRole, number>> = {
    member: 1,
    deployer: 2,
    maintainer: 3,
    owner: 4,
}

/**
 * The assertion as a standalone function, because `assertCanGrant` below calls
 * it: TypeScript refuses an assertion call through a property access whose
 * object has no explicit annotation (TS2775), and the method form would
 * duplicate the whole check.
 */
function assertKnownRole(role: string): asserts role is ProjectRole {
    if (!(projectRules.roles as readonly string[]).includes(role)) {
        throw new ValidationError(`${role} is not a project role`, [
            {
                path: 'role',
                code: 'invalid_enum_value',
                severity: 'error',
                message: `must be one of: ${projectRules.roles.join(', ')}`,
            },
        ])
    }
}

/**
 * The rules about a PROJECT — as opposed to a row's shape.
 *
 * Kept pure: no database, no Nest container, no HTTP, and no `@nestjs/common`
 * import. That is what lets a service, a worker and a test all enforce the same
 * policy, and it is why the errors thrown here are `@n0safe-labs/errors` domain
 * errors — the transport maps them (`transformAppErrorToORPCError`), so the
 * domain never has to know it is being reached over HTTP.
 */
export const projectRules = {
    /** The complete role vocabulary, for callers that need to validate input. */
    roles: Object.freeze([
        'owner',
        'maintainer',
        'deployer',
        'member',
    ] as const satisfies readonly ProjectRole[]),

    /** Is `role` a role the platform actually defines? */
    isRole(value: string): value is ProjectRole {
        return (projectRules.roles as readonly string[]).includes(value)
    },

    /** May `role` perform `access`? */
    allows(role: ProjectRole, access: ProjectAccess): boolean {
        return ACCESS_GRANTS[access].has(role)
    },

    /**
     * The roles that may perform `access`, for an error message that says what
     * WOULD have worked instead of only refusing.
     */
    rolesFor(access: ProjectAccess): readonly ProjectRole[] {
        return [...ACCESS_GRANTS[access]]
    },

    /**
     * Reject a write that names a role the platform does not define.
     *
     * ── WHY THIS IS CHECKED AT ALL ──────────────────────────────────────────
     * The contract's `projectRoleSchema` already constrains the enum, so this
     * fires only when a caller reaches the service WITHOUT contract validation —
     * an internal caller, a script, or a test. It exists because the failure it
     * prevents is silent: an unknown role stores fine and then matches no
     * `allows()` check, producing a collaborator who can do nothing and an error
     * message that blames their permissions rather than their role name.
     */
    assertRoleIsAssignable(role: string): asserts role is ProjectRole {
        assertKnownRole(role)
    },

    /**
     * The caller's effective role on a project.
     *
     * The owner is `owner` by definition of the row, whether or not a collaborator
     * record was ever written for them — ownership is set at creation, so a missing
     * record must not read as "no access".
     */
    resolveRole(
        project: Pick<Project, 'ownerId'>,
        actorId: string,
        collaborator: Pick<Collaborator, 'role'> | null
    ): ProjectRole | null {
        if (project.ownerId === actorId) return RESERVED_ROLE
        return collaborator?.role ?? null
    },

    /**
     * Assert the caller may perform `access`, and answer the role they did it as.
     *
     * Returns rather than only throwing so a caller that needs the role (to decide
     * whether to include owner-only fields, say) does not have to re-derive it.
     */
    assertAccess(
        project: Pick<Project, 'ownerId' | 'id'>,
        actorId: string,
        collaborator: Pick<Collaborator, 'role'> | null,
        access: ProjectAccess
    ): ProjectRole {
        const role = projectRules.resolveRole(project, actorId, collaborator)
        if (role === null || !projectRules.allows(role, access)) {
            throw new ForbiddenError(
                `This project requires ${access} access`,
                access,
                `project:${project.id}`
            )
        }
        return role
    },

    /**
     * Deleting a project is the OWNER's alone.
     *
     * Not an access level: it is not a stronger `admin`, because `maintainer` is
     * defined as "project management WITHOUT deletion capabilities" and collapsing
     * the two would silently widen that role.
     */
    assertCanDelete(
        project: Pick<Project, 'ownerId' | 'id'>,
        actorId: string
    ): void {
        if (project.ownerId !== actorId) {
            throw new ForbiddenError(
                'Only the project owner can delete the project',
                'delete',
                `project:${project.id}`
            )
        }
    },

    /**
     * Transferring ownership is the OWNER's alone.
     *
     * Same reason as {@link projectRules.assertCanDelete}: `maintainer` administers
     * membership but does not own the project, and a hand-over moves the `ownerId`
     * column itself. The target must already be a member, so a transfer never adds
     * an unrelated account to the project.
     */
    assertCanTransfer(
        project: Pick<Project, 'ownerId' | 'id'>,
        actorId: string
    ): void {
        if (project.ownerId !== actorId) {
            throw new ForbiddenError(
                'Only the project owner can transfer ownership',
                'transfer',
                `project:${project.id}`
            )
        }
    },

    /**
     * Archiving and restoring are the OWNER's alone, for the same reason as
     * {@link projectRules.assertCanDelete}: a maintainer administers the
     * project but may not hide it (`metadata.archivedAt`) from every default
     * list or bring it back.
     */
    assertCanArchive(
        project: Pick<Project, 'ownerId' | 'id'>,
        actorId: string
    ): void {
        if (project.ownerId !== actorId) {
            throw new ForbiddenError(
                'Only the project owner can archive or restore the project',
                'archive',
                `project:${project.id}`
            )
        }
    },

    /**
     * Authority rank of a role (`member` < `deployer` < `maintainer` <
     * `owner`): the `maintainer` floor an ownership-transfer target must
     * meet is stated against this order, not a re-typed role list.
     */
    roleRank(role: ProjectRole): number {
        return ROLE_RANK[role]
    },

    /**
     * The target IS the project's owner, checked before any row is loaded.
     *
     * {@link projectRules.assertNotOwnerMembership} needs a stored row, so an
     * owner with no collaborator record (the normal case) would otherwise answer
     * "not found" instead of "the owner cannot be removed". This is also the
     * last-owner rule: the project row always names exactly one owner, and no
     * membership operation may demote or delete that identity.
     */
    assertNotOwner(
        ownerId: string,
        targetUserId: string,
        action: string
    ): void {
        if (targetUserId === ownerId) {
            throw new ForbiddenError(
                `Cannot ${action} the project owner's membership; transfer ownership instead`,
                action,
                'collaborator'
            )
        }
    },

    /**
     * The project's owner membership is immutable through the collaborator API.
     *
     * ── WHY ─────────────────────────────────────────────────────────────────
     * Ownership is a property of the PROJECT row, so editing a collaborator record
     * with `role: "owner"` would create a second, contradictory source of truth —
     * and demoting the owner's record would leave the project owned by somebody
     * with no member entry. Transferring ownership is a separate operation that
     * must move both facts together; until it exists, the honest answer is refusal.
     */
    assertNotOwnerMembership(
        target: Pick<Collaborator, 'role' | 'userId'>,
        ownerId: string,
        action: string
    ): void {
        // The owner is identified by the PROJECT row. A stored membership whose
        // `role` says `owner`, or whose user IS the project's owner, is the same
        // contradiction even when a legacy invite wrote a lower role.
        if (target.role === RESERVED_ROLE || target.userId === ownerId) {
            throw new ForbiddenError(
                `Cannot ${action} the project owner's membership; transfer ownership instead`,
                action,
                'collaborator'
            )
        }
    },

    /**
     * A collaborator may not be promoted to `owner` through the membership API.
     *
     * See {@link projectRules.assertNotOwnerMembership} — this closes the other
     * half, where the role arrives in the PATCH body rather than on the row.
     */
    assertNotOwnerGrant(role: string | undefined): void {
        if (role === RESERVED_ROLE) {
            throw new ForbiddenError(
                'Cannot grant ownership through the collaborator API; transfer ownership instead',
                'grant',
                'collaborator'
            )
        }
    },

    /**
     * Can `actor` give somebody `next`?
     *
     * ── WHY A RANK, AND WHY AT-OR-ABOVE IS REFUSED ──────────────────────────
     * `admin` access (invite/update) is held by `owner` AND `maintainer`, so an
     * unchecked cast let a maintainer invite a second maintainer — or, before
     * the caller was checked, themselves as `owner`. Granting a role at or above
     * your own is a promotion you were not given: authority may only be handed
     * DOWN. Combined with {@link projectRules.assertNotOwnerGrant}, that means a
     * maintainer can invite deployers and viewers, and only the owner can invite
     * maintainers.
     */
    assertCanGrant(actor: ProjectRole, next: string): ProjectRole {
        assertKnownRole(next)
        projectRules.assertNotOwnerGrant(next)
        if (ROLE_RANK[next] >= ROLE_RANK[actor]) {
            throw new ForbiddenError(
                `A ${actor} cannot grant the ${next} role; it is at or above their own`,
                'grant',
                'collaborator'
            )
        }
        return next
    },

    /**
     * May `actor` modify or remove a membership held at `target.role`?
     *
     * The same ceiling as {@link projectRules.assertCanGrant}, applied to the
     * ROW being changed: authority flows down, so a maintainer cannot demote,
     * edit or remove another maintainer (nor the owner — that half is
     * {@link projectRules.assertNotOwnerMembership}).
     */
    assertOutranks(
        actor: ProjectRole,
        target: Pick<Collaborator, 'role'>,
        action: string
    ): void {
        if (ROLE_RANK[target.role] >= ROLE_RANK[actor]) {
            throw new ForbiddenError(
                `A ${actor} cannot ${action} a ${target.role}; it is at or above their own`,
                action,
                'collaborator'
            )
        }
    },
}
