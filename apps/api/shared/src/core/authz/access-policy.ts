import {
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
import {
    effectivePermissionsAtScope,
    permissionsOfRole,
    roleCatalogueSnapshot,
} from './role-catalog'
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

/**
 * Whether this process proved that every controller it mounts declares access.
 *
 * `enforce` is only reachable from here (`SEC-083`): the boot audit arms the flag after a strict run with an empty ledger.
 * A settings row that asks for `enforce` before that is honoured as `shadow`, so a flip can never turn an undeclared
 * procedure into a denial — or, worse, into a lockout nobody can diagnose.
 */
let enforceCovered = false

/** The boot audit proved full coverage (strict, no undeclared procedure, empty ledger). Called once, by the host. */
export function armAuthzEnforce(covered: boolean): void {
    enforceCovered = covered
}

/** Whether an area may be flipped to `enforce` in this process. */
export function authzEnforceArmed(): boolean {
    return enforceCovered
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
 * PROJECT scope answers NOTHING on purpose (`SEC-059`): membership lives in `project_collaborators`, owned by the project
 * service, and this process cannot see it. A project-scoped declaration under `enforce` is therefore a denial — which is
 * the fail-closed direction and the reason project-scoped routes stay with their owning service, whose handlers check
 * membership against the data they actually have. Wiring a mesh call in here would put a network round-trip (and a second
 * authority) inside every request.
 */
export function roleTableStore(): PermissionStore {
    return {
        capabilities: (actor, scope) => {
            const builtIn =
                scope.kind === 'platform'
                    ? permissionsOfRole(actor.role)
                    : []
            const effective = effectivePermissionsAtScope(
                actor.id,
                scope,
                builtIn
            )
            const sources = [
                ...(scope.kind === 'platform' && builtIn.length > 0
                    ? [`role ${actor.role}`]
                    : []),
                ...effective.sources,
            ]
            return Promise.resolve({
                permissions: effective.permissions,
                sources,
            })
        },
        // The same snapshot the capabilities answer from, as the `PermissionStore` port carries it (`AUTHZ-019`).
        snapshot: () => Promise.resolve(roleCatalogueSnapshot()),
    }
}

/**
 * `AUTHZ_MODE=off|shadow|enforce`; anything else is `off` with one warning, so a typo cannot lock the platform out.
 *
 * The returned policy is LIVE: `modeFor` reads the area flags installed by the refresher, and the kill switch clamps
 * them. The gate is therefore installed once at boot even when the process starts in `off`; `off` only means "do not
 * decide", not "do not wire the gate" (`AUTHZ-020`).
 */
export function accessPolicy(): AuthzOptions {
    const raw = process.env.AUTHZ_MODE?.trim().toLowerCase()
    if (
        raw !== undefined &&
        raw !== '' &&
        raw !== 'off' &&
        raw !== 'shadow' &&
        raw !== 'enforce'
    ) {
        console.warn(
            `[authz] AUTHZ_MODE="${raw}" is not off|shadow|enforce; authorization stays off`
        )
    }
    const mode: AuthzMode = raw === 'enforce' || raw === 'shadow' ? raw : 'off'

    return {
        // The scoped sources answer for their own rows; `roleTableStore()` remains the platform (and fallback) answer.
        store: scopeCapabilityStore(roleTableStore(), () => scopeSources),
        mode,
        // `AUTHZ-020`: a per-area flip overrides the default, and the kill switch clamps every area back to shadow. A flip
        // to `enforce` is honoured only when the boot audit proved every mounted controller declares access (`SEC-083`).
        modeFor: (permission) => {
            const resolved = modeForArea(
                permission,
                areaModes,
                mode,
                killSwitch
            )
            return resolved === 'enforce' && !enforceCovered
                ? 'shadow'
                : resolved
        },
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
