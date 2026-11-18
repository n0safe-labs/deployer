import {
    resolveAuthzMode,
    scopeCapabilityStore,
    type ScopeCapabilitySource,
} from '@deployer/nest-effect'
import {
    type AuthzMode,
    type AuthzOptions,
    type DecisionEvent,
    type PermissionStore,
} from '@deployer/nest-effect/authz'

import {
    killSwitchFrom,
    modeForArea,
    parseAuthzModeRows,
    type AuthzAreaModes,
} from './area-modes'
import { permissionsOfRole, roleCatalogueSnapshot } from './role-catalog'
import { recordShadowDecision } from './shadow-report'

/** The rollout settings the process last read: an area's mode and the kill switch. Mutable so a flip is live (`AUTHZ-020`). */
let areaModes: AuthzAreaModes = {}
let killSwitch: AuthzMode | null = null

/**
 * The capability sources scopes this process owns (`SEC-059`).
 *
 * Installed by the tier that reads the rows (project membership), at module construction, so both the oRPC gate and
 * `AccessPolicy` see it without threading a policy instance through every call. The platform store stays the fallback
 * and the only answer for `platform` scope.
 */
let scopeSources: readonly ScopeCapabilitySource[] = []

export function installScopeCapabilitySource(
    source: ScopeCapabilitySource
): void {
    scopeSources = [...scopeSources.filter((known) => known !== source), source]
}

/** Drop installed sources; a spec's teardown, never a boot path. */
export function clearScopeCapabilitySources(): void {
    scopeSources = []
}

/** Install the `authz.mode.<area>` rows; the refresher calls this on the same tick as the catalogue. */
export function installAuthzSettings(
    modes: AuthzAreaModes,
    nextKillSwitch: AuthzMode | null = null
): void {
    areaModes = modes
    killSwitch = nextKillSwitch === 'shadow' ? 'shadow' : null
}

/** What was installed, for a spec and for `deployer authz` output. */
export function authzAreaSettings(): {
    readonly modes: AuthzAreaModes
    readonly killSwitch: AuthzMode | null
} {
    return { modes: areaModes, killSwitch }
}

/**
 * Where the gate's capabilities come from.
 *
 * PLATFORM scope reads the process snapshot (`SEC-055`), which is the `roles` TABLE — so a custom role works, and a role
 * deleted while its holders still carry the name grants nothing.
 *
 * PROJECT scope is answered by an installed `ScopeCapabilitySource` (`scopeCapabilityStore`), not by this store:
 * membership lives in `projects.owner_id` + `project_collaborators`, and the process that reads those rows (svc-project,
 * and the BFF which composes the same declarations) installs the source at boot. This store remains the `platform`
 * answer and the fallback for any scope no source claims, so a platform `superAdmin` keeps its permissions.
 */
export function roleTableStore(): PermissionStore {
    return {
        capabilities: (actor, scope) =>
            Promise.resolve(
                scope.kind === 'platform'
                    ? {
                          permissions: permissionsOfRole(actor.role),
                          sources: [`role ${actor.role}`],
                      }
                    : { permissions: [], sources: [] }
            ),
        // The same snapshot the capabilities answer from, as the `PermissionStore` port carries it (`AUTHZ-019`).
        snapshot: () => Promise.resolve(roleCatalogueSnapshot()),
    }
}

/**
 * `AUTHZ_MODE=off|shadow|enforce`. Compose ships `enforce`; `shadow` decides and logs without refusing, and the
 * per-area flags can clamp back to it.
 *
 * `off` is a DEVELOPMENT-ONLY bypass: no decision is made, every check reports `allowed: false` with an explicit
 * reason, and each one logs a warning; it is refused in production, and an unrecognised value falls back to `shadow`,
 * never `off` (`resolveAuthzMode`).
 *
 * The returned policy is LIVE: `modeFor` reads the area flags installed by the refresher, and the kill switch clamps
 * them. The gate is therefore installed once at boot even when the process starts in `off`; `off` only means "do not
 * decide", not "do not wire the gate" (`AUTHZ-020`).
 */
export function accessPolicy(): AuthzOptions {
    const mode = resolveAuthzMode(process.env.AUTHZ_MODE, process.env.NODE_ENV)

    return {
        // The scoped sources answer for their own rows; `roleTableStore()` remains the platform (and fallback) answer.
        store: scopeCapabilityStore(roleTableStore(), () => scopeSources),
        mode,
        // `AUTHZ-020`: a per-area flip overrides the default, and the kill switch clamps every area back to shadow.
        modeFor: (permission) =>
            modeForArea(permission, areaModes, mode, killSwitch),
        // Shadow mode is only useful if the would-denies are visible: one line per refusal, no payload.
        onDecision: (event: DecisionEvent) => {
            // The bounded per-area report (`AUTHZ-013`): the exit criterion for flipping an area to `enforce`.
            recordShadowDecision(event)
            if (event.decision.allowed) return
            console.debug(
                `[authz] would deny ${event.decision.permission} on ${event.decision.scope.kind}` +
                    (event.decision.scope.id === undefined
                        ? ''
                        : `:${event.decision.scope.id}`) +
                    ` for ${event.actor?.id ?? 'anonymous'} (${event.decision.reason})${event.mode === 'enforce' ? '' : ' [shadow]'}`
            )
        },
    }
}

/** The legacy entry point: the gate itself, or `null` when the process starts in `off` and no area is flipped. */
export function authzFromEnv(): AuthzOptions | null {
    const policy = accessPolicy()
    return policy.mode === 'off' && Object.keys(areaModes).length === 0
        ? null
        : policy
}

/** Parse `authz.mode.<area>` rows; the refresher installs the result. Kept here so the loader and a spec share it. */
export { parseAuthzModeRows, killSwitchFrom }
export type { AuthzAreaModes }
