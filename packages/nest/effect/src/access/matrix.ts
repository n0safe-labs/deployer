import {
    PERMISSIONS,
    capabilitiesOfRole,
    decide,
    type Permission,
} from '@deployer/auth/authz'

import { accessOfProcedure } from './audit'

import type { AccessDescriptor } from './descriptor'

/**
 * The generated controller authorization matrix (`SEC-038`, `SEC-066`).
 *
 * One row per MUTATING declaration — a declaration guarded by at least one permission whose catalog risk is not `read` —
 * evaluated through the real `decide`, so the matrix cannot disagree with the gate. The baseline roles (`viewer`, `user`
 * by default) are the ones every signed-in account may hold: a mutation they can reach is an open write.
 *
 * Everything here is read-only inspection of a mounted procedure: it calls the controller's factories, never a handler,
 * so it works without a database, a session or a transport.
 */

/** One controller method and the declaration it mounted. */
export type ControllerDeclaration = {
    readonly path: string
    readonly descriptor: AccessDescriptor
}

/**
 * Every declaration a controller mounts.
 *
 * Walks the prototype chain, so a method inherited from a base controller is not silently missed, and calls each member
 * as a factory (`procedure(...)` builds the mounted value). A member that is not a factory is skipped.
 */
export function controllerDeclarations(
    instance: object,
    prefix: string
): ControllerDeclaration[] {
    const found: ControllerDeclaration[] = []
    let proto = Reflect.getPrototypeOf(instance)
    while (proto !== null && proto !== Object.prototype) {
        for (const name of Object.getOwnPropertyNames(proto)) {
            if (name === 'constructor') continue
            const member: unknown = Reflect.get(instance, name)
            if (typeof member !== 'function') continue
            let result: unknown
            try {
                result = Reflect.apply(member, instance, [])
            } catch {
                // A member that needs an argument is not a procedure factory; the access audit is not its caller.
                continue
            }
            const descriptor = accessOfProcedure(result)
            if (descriptor !== undefined) {
                found.push({ path: `${prefix}.${name}`, descriptor })
            }
        }
        proto = Reflect.getPrototypeOf(proto)
    }
    return found
}

export type MatrixRow = {
    readonly path: string
    readonly permissions: readonly Permission[]
    /** The baseline roles the declaration lets through — empty is the only acceptable answer. */
    readonly reachableBy: readonly string[]
}

/** Whether a role reaches `permission`, through the real decision and the real catalog capabilities. */
export function roleReaches(role: string, permission: Permission): boolean {
    return decide({
        permission,
        scope: { kind: 'platform' },
        capabilities: {
            permissions: capabilitiesOfRole(role),
            sources: [`role ${role}`],
        },
        facts: { actorId: `matrix-${role}`, now: 0 },
    }).allowed
}

/**
 * The mutating rows of the matrix.
 *
 * A `required` declaration whose permissions are ALL read-risk is a read and is excluded; the role definition is the
 * oracle, not a guess from the method's name.
 */
export function authorizationMatrix(
    entries: readonly ControllerDeclaration[],
    baselineRoles: readonly string[] = ['viewer', 'user']
): MatrixRow[] {
    return entries.flatMap(({ path, descriptor }) => {
        if (descriptor.kind !== 'required') return []
        const permissions = descriptor.requirements.map(
            (requirement) => requirement.permission
        )
        if (
            permissions.every(
                (permission) => PERMISSIONS[permission].risk === 'read'
            )
        ) {
            return []
        }
        return [
            {
                path,
                permissions,
                reachableBy: baselineRoles.filter((role) =>
                    permissions.some((permission) =>
                        roleReaches(role, permission)
                    )
                ),
            },
        ]
    })
}

/** The rows that break the rule, as text so a failure names the route, the role and the permission that opened it. */
export function matrixViolations(rows: readonly MatrixRow[]): string[] {
    return rows.flatMap((row) =>
        row.reachableBy.length === 0
            ? []
            : [
                  `${row.path} is reachable by ${row.reachableBy.join(', ')} via ${row.permissions.join(', ')}`,
              ]
    )
}

/** `accessDeferred` routes in the same dump, so an area cannot grow an unaudited surface silently. */
export function deferredPaths(
    entries: readonly ControllerDeclaration[]
): readonly string[] {
    return entries
        .filter(({ descriptor }) => descriptor.kind === 'deferred')
        .map(({ path }) => path)
        .sort((a, b) => a.localeCompare(b))
}
