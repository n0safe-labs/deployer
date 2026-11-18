import { PERMISSIONS, isPermission } from '@deployer/auth/authz'

import type { ControllerDeclaration } from '@deployer/nest-effect'

/**
 * A route whose name promises a read must be guarded by a read-risk permission (`SEC-065`).
 *
 * Heuristic on purpose: the declaration is what is under test, and a `get` that needs `delete` is either the wrong
 * permission or the wrong verb. `refresh` and `…Impact` cover the probe-shaped routes (`refreshCertificates`,
 * `deletionImpact`) that carry neither `get` nor `list` in the name.
 */
const READ_LIKE =
    /^(get|list|find|read|status|check|count|export|download|content|summary|refresh)|Impact$/u

/** The `{ path, permission }` pairs of the declarations that name a capability: the deferred/self ones name none. */
export function requiredPermissions(
    declarations: readonly ControllerDeclaration[]
): readonly { readonly path: string; readonly permission: string }[] {
    return declarations.flatMap(({ path, descriptor }) =>
        descriptor.kind === 'required'
            ? descriptor.requirements.map((requirement) => ({
                  path,
                  permission: requirement.permission,
              }))
            : []
    )
}

/** The routes that read but require a mutating capability, as text so a failure names the route and the permission. */
export function readDeclarationViolations(
    entries: readonly { readonly path: string; readonly permission: string }[]
): readonly string[] {
    return entries.flatMap(({ path, permission }) => {
        const verb = path.slice(path.indexOf('.') + 1)
        if (!READ_LIKE.test(verb) || !isPermission(permission)) return []
        const { risk } = PERMISSIONS[permission]
        return risk === 'read'
            ? []
            : [`${path} reads but requires ${permission} (${risk})`]
    })
}
