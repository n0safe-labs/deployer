import { describe, expect, it } from 'vitest'

import {
    PERMISSIONS,
    SYSTEM_ROLES_TABLE,
    capabilitiesOfRole,
    decide,
    isPermission,
    type Permission,
} from '@deployer/auth/authz'
import { accessOfProcedure, type AccessDescriptor } from '@deployer/nest-effect'

import { AnalyticsController } from '@identity/modules/analytics/controllers/analytics.controller'
import { ApprovalController } from '@identity/modules/approval/controllers/approval.controller'
import { AuditController } from '@identity/modules/audit/controllers/audit.controller'
import { PushController } from '@identity/modules/push/controllers/push.controller'
import { RoleController } from '@identity/modules/role/controllers/role.controller'
import { InvitationController } from '@identity/modules/role/invitations/controllers/invitation.controller'
import { UserController } from '@identity/modules/user/controllers/user.controller'

/**
 * The CI guards for the gate's declaration (`SEC-065`).
 *
 * `authz-declarations.spec.ts` answers "does every procedure declare something". These checks answer the harder
 * questions that a declaration can still get wrong:
 *
 * - the permission it names must exist in the catalog (a typo is refused by the descriptor parser, but a permission
 *   REMOVED from the catalog while a controller still names it would silently become undeclared);
 * - a read-like route must not be guarded by a mutating capability (a `get` that needs `user:delete` is either the wrong
 *   declaration or the wrong verb);
 * - the anonymous surface is a SNAPSHOT: adding or removing `accessPublic` fails until someone reviews it;
 * - every permission a system role holds must exist in the catalog, or the role grants a capability nothing enforces.
 */

type Declared = {
    readonly path: string
    readonly descriptor: AccessDescriptor
}

const CONTROLLERS: readonly [object, string][] = [
    [new UserController(), 'user'],
    [new AuditController(), 'audit'],
    [new ApprovalController(), 'approval'],
    [new InvitationController(), 'invitation'],
    [new RoleController(), 'role'],
    [new AnalyticsController(), 'analytics'],
    [new PushController(), 'push'],
]

/** Call every controller method: each returns the mounted procedure, whose chain carries the declaration. */
function declarations(): Declared[] {
    const found: Declared[] = []
    for (const [instance, prefix] of CONTROLLERS) {
        let proto = Reflect.getPrototypeOf(instance)
        while (proto !== null && proto !== Object.prototype) {
            for (const name of Object.getOwnPropertyNames(proto)) {
                if (name === 'constructor') continue
                const member: unknown = Reflect.get(instance, name)
                if (typeof member !== 'function') continue
                const result: unknown = Reflect.apply(member, instance, [])
                const descriptor = accessOfProcedure(result)
                if (descriptor !== undefined) {
                    found.push({ path: `${prefix}.${name}`, descriptor })
                }
            }
            proto = Reflect.getPrototypeOf(proto)
        }
    }
    return found
}

const declarationsOf = declarations()

/** A route whose name promises a read must be guarded by a read-risk permission. */
const READ_LIKE =
    /^(get|list|find|read|status|check|count|export|download|content|summary)/u

const reasonOf = (descriptor: AccessDescriptor): string =>
    'reason' in descriptor ? descriptor.reason : ''

/**
 * The guard itself, as a function so a failing fixture proves it refuses rather than merely observing today's code.
 *
 * A route whose name promises a read must be guarded by a read-risk permission; anything else is either the wrong
 * declaration or the wrong verb.
 */
export function readLikeViolations(
    entries: readonly { path: string; permission: string }[]
): string[] {
    return entries.flatMap(({ path, permission }) => {
        const verb = path.slice(path.indexOf('.') + 1)
        if (!READ_LIKE.test(verb)) return []
        if (!isPermission(permission)) return []
        const risk = PERMISSIONS[permission].risk
        return risk !== 'read'
            ? [`${path} reads but requires ${permission} (${risk})`]
            : []
    })
}

/** One row of the generated 403 matrix (`SEC-038`): a non-read declaration and what each role would get. */
export type MatrixRow = {
    readonly path: string
    readonly permissions: readonly string[]
    readonly viewerAllowed: boolean
    readonly userAllowed: boolean
}

const allows = (role: string, permission: Permission): boolean =>
    decide({
        permission,
        scope: { kind: 'platform' },
        capabilities: {
            permissions: capabilitiesOfRole(role),
            sources: [`role ${role}`],
        },
        facts: { actorId: `matrix-${role}`, now: 0 },
    }).allowed

/**
 * The generated authorization matrix (`SEC-038`).
 *
 * A non-read declaration must refuse `viewer` and `user`: those are the two roles every signed-in account can hold, so
 * a mutation they can reach is an open write. The decision is the real `decide`, not a name comparison, so the matrix
 * cannot disagree with the gate.
 */
export function authorizationMatrix(
    entries: readonly { path: string; descriptor: AccessDescriptor }[]
): MatrixRow[] {
    return entries.flatMap(({ path, descriptor }) => {
        const verb = path.slice(path.indexOf('.') + 1)
        if (READ_LIKE.test(verb)) return []
        if (descriptor.kind !== 'required') return []
        const permissions = descriptor.requirements
            .map((requirement) => requirement.permission)
            .filter(isPermission)
        return [
            {
                path,
                permissions,
                viewerAllowed: permissions.some((permission) =>
                    allows('viewer', permission)
                ),
                userAllowed: permissions.some((permission) =>
                    allows('user', permission)
                ),
            },
        ]
    })
}

/** The rows that break the rule, as text so a failure names the route and the permission that opened it. */
export function matrixViolations(rows: readonly MatrixRow[]): string[] {
    return rows.flatMap((row) => {
        const who = [
            ...(row.viewerAllowed ? ['viewer'] : []),
            ...(row.userAllowed ? ['user'] : []),
        ]
        return who.length === 0
            ? []
            : [
                  `${row.path} is reachable by ${who.join(', ')} via ${row.permissions.join(', ')}`,
              ]
    })
}

/**
 * Areas whose controllers are not audited here yet. They are NOT enforced (`authz.mode.<area>` stays `shadow`), because
 * an area without declarations would have to lock users out to be safe.
 */
export const AWAITING_DECLARATIONS: readonly string[] = ['runtime', 'bff']

describe('authorization declarations (SEC-065)', () => {
    it('finds declarations to check', () => {
        expect(declarationsOf.length).toBeGreaterThan(30)
    })

    it('names only permissions the catalog declares', () => {
        const unknown = declarationsOf.flatMap(({ path, descriptor }) =>
            descriptor.kind === 'required'
                ? descriptor.requirements
                      .filter(
                          (requirement) => !isPermission(requirement.permission)
                      )
                      .map(
                          (requirement) =>
                              `${path} -> ${requirement.permission}`
                      )
                : []
        )
        expect(unknown).toEqual([])
    })

    it('never guards a read-like route with a mutating permission', () => {
        const violations = readLikeViolations(
            declarationsOf.flatMap(({ path, descriptor }) =>
                descriptor.kind === 'required'
                    ? descriptor.requirements.map((requirement) => ({
                          path,
                          permission: requirement.permission,
                      }))
                    : []
            )
        )
        expect(violations).toEqual([])
    })

    it('the read-like guard fails a fixture instead of passing everything', () => {
        expect(
            readLikeViolations([
                { path: 'user.get', permission: 'user:delete' },
                { path: 'user.update', permission: 'user:delete' },
            ])
        ).toEqual(['user.get reads but requires user:delete (destructive)'])
        expect(
            readLikeViolations([{ path: 'user.get', permission: 'user:get' }])
        ).toEqual([])
    })

    it('review the public allowlist as a snapshot', () => {
        const actual = declarationsOf
            .filter(({ descriptor }) => descriptor.kind === 'public')
            .map(({ path, descriptor }) => ({
                path,
                reason: reasonOf(descriptor),
            }))
            .sort((a, b) => a.path.localeCompare(b.path))

        // Adding an anonymous route means changing this list in the same pull request, which is the review.
        expect(actual).toEqual([
            {
                path: 'invitation.accept',
                reason: 'invitation acceptance: the hashed, single-use, expiring token is the credential',
            },
            {
                path: 'user.checkEmail',
                reason: 'pre-signup email availability probe: anonymous and rate-limited',
            },
        ])
    })

    it('keeps every system role permission inside the catalog', () => {
        const unknown = Object.values(SYSTEM_ROLES_TABLE).flatMap((role) =>
            role.permissions
                .filter((permission) => !isPermission(permission))
                .map((permission) => `${role.name} -> ${permission}`)
        )
        expect(unknown).toEqual([])
    })

    it('generates a 403 row for every non-read controller declaration (SEC-038)', () => {
        const rows = authorizationMatrix(declarationsOf)
        expect(rows.length).toBeGreaterThan(10)
        expect(matrixViolations(rows)).toEqual([])
    })

    it('viewer and user hold no mutating capability, so the gate refuses them by construction', () => {
        // The matrix is only meaningful if the baseline roles really are read-only/none: a role edit must revisit it.
        expect(
            capabilitiesOfRole('viewer').filter(
                (permission) => PERMISSIONS[permission].risk !== 'read'
            )
        ).toEqual([])
        expect(capabilitiesOfRole('user')).toEqual([])
    })

    it('the matrix guard fails a fixture that lets a viewer mutate, instead of passing everything', () => {
        expect(
            matrixViolations([
                {
                    path: 'user.delete',
                    permissions: ['user:delete'],
                    viewerAllowed: true,
                    userAllowed: false,
                },
            ])
        ).toEqual(['user.delete is reachable by viewer via user:delete'])
    })
})
