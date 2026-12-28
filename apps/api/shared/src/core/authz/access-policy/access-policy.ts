import { Effect } from 'effect'

import {
    effectiveCredentialPermissions,
    mfaPolicyApplies,
    mfaSatisfies,
    PERMISSIONS,
    type CapabilitySet,
    type MfaPolicy,
    type Scope,
    type Actor,
} from '@deployer/auth/authz'
import { accessModeFromEnv, recordDecisionEvent } from '@deployer/nest-effect'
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
} from '../area-modes'
import {
    effectivePermissionsAtScope,
    permissionsOfRole,
    roleCatalogueSnapshot,
} from '../role-catalog/role-catalog'
import { recordShadowDecision } from '../shadow-report/shadow-report'

import type { EffectScopeCapabilitySource } from '../scope-capability-source'

const AUTHZ_INIT_LOG_KEY = Symbol.for('deployer.authz.access-policy.init-log')

function logAuthzInitOnce(log: () => void): void {
    const store = globalThis as unknown as Record<
        symbol,
        { logged: boolean } | undefined
    >
    const state = store[AUTHZ_INIT_LOG_KEY] ?? { logged: false }
    store[AUTHZ_INIT_LOG_KEY] = state
    if (state.logged) return
    state.logged = true
    log()
}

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
let scopeSources: readonly EffectScopeCapabilitySource[] = []

export function installScopeCapabilitySource(
    source: EffectScopeCapabilitySource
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

/**
 * The organisation MFA policy this process last read (`AUTH-064`).
 *
 * Installed by the catalogue refresher, on the same tick as the roles: a policy read against a stale catalogue would
 * enforce a requirement for a role that no longer exists. `null` means "no policy", never "require nothing" — a read
 * failure keeps the previous value (the refresher's catch), which is the safe direction.
 */
let mfaPolicy: MfaPolicy | null = null

export function installMfaPolicy(policy: MfaPolicy | null): void {
    mfaPolicy = policy
}

export function installedMfaPolicy(): MfaPolicy | null {
    return mfaPolicy
}

/** What was installed, for a spec and for `deployer authz` output. */
export function authzAreaSettings(): {
    readonly modes: AuthzAreaModes
    readonly killSwitch: AuthzMode | null
} {
    return { modes: areaModes, killSwitch }
}

/**
 * The synchronous platform capability answer from the installed role snapshot.
 *
 * Shared by the Effect-native permission stores, so `platform` answers one policy wherever it is read
 * (`SEC-055`, `FEAT-112`, `AUTH-056`, `AUTH-064`).
 */
export function roleTableCapabilities(
    actor: Actor,
    scope: Scope
): CapabilitySet {
    const builtIn =
        scope.kind === 'platform' ? permissionsOfRole(actor.role) : []
    const effective = effectivePermissionsAtScope(actor.id, scope, builtIn)

    const sources = [
        ...(scope.kind === 'platform' && builtIn.length > 0
            ? [`role ${actor.role}`]
            : []),
        ...effective.sources,
    ]
    return constrainCapabilities(actor, scope, {
        permissions: effective.permissions,
        sources,
    })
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
        capabilities: (actor, scope) =>
            Effect.succeed(roleTableCapabilities(actor, scope)),
        // The same snapshot the capabilities answer from, as the `PermissionStore` port carries it (`AUTHZ-019`).
        snapshot: () => Effect.succeed(roleCatalogueSnapshot()),
    }
}

/** Apply the credential ceiling and the MFA policy to a capability set, whatever store produced it. */
function constrainCapabilities(
    actor: Actor,
    scope: Scope,
    capabilities: CapabilitySet
): CapabilitySet {
    const permitted = effectiveCredentialPermissions({
        permissions: capabilities.permissions,
        ...(actor.credential === undefined
            ? {}
            : { credential: actor.credential }),
        scope,
    })
    const policy = mfaPolicy
    const policyApplies =
        policy !== null &&
        mfaPolicyApplies(policy, {
            role: actor.role,
            ...(scope.kind === 'project' && scope.id !== undefined
                ? { projectId: scope.id }
                : {}),
        })
    const mfaOutstanding = policyApplies && !mfaSatisfies(policy, actor.mfa)
    return {
        permissions: mfaOutstanding
            ? permitted.filter(
                  (permission) => PERMISSIONS[permission].risk === 'read'
              )
            : permitted,
        sources: [
            ...capabilities.sources,
            ...(actor.credential === undefined ? [] : ['credential ceiling']),
            ...(mfaOutstanding ? ['mfa policy'] : []),
        ],
    }
}

/**
 * Union the platform store with every installed Effect-native scope source.
 *
 * `platform` goes straight to the base store; every other scope asks each
 * source in order and unions every non-`null` answer with the platform answer and the base store's scoped answer.
 */
export function scopeCapabilityStore(
    base: PermissionStore,
    sources: () => readonly EffectScopeCapabilitySource[]
): PermissionStore {
    const snapshot = base.snapshot
    return {
        capabilities: (actor, scope) =>
            Effect.gen(function* () {
                const platform = yield* base.capabilities(actor, {
                    kind: 'platform',
                })
                if (scope.kind === 'platform') return platform

                // The base store may still contribute at a resource scope: the role snapshot answers
                // the caller's custom assignments there (`FEAT-112`). Union it with the owning
                // service's answer instead of replacing one with the other.
                const scopedBase = yield* base.capabilities(actor, scope)
                const resolved: CapabilitySet[] = []
                for (const source of sources()) {
                    const answer = yield* source.capabilities({
                        actorId: actor.id,
                        scope,
                    })
                    if (answer !== null) resolved.push(answer)
                }
                return {
                    permissions: [
                        ...new Set([
                            ...platform.permissions,
                            ...scopedBase.permissions,
                            ...resolved.flatMap((answer) => answer.permissions),
                        ]),
                    ],
                    sources: [
                        ...platform.sources,
                        ...scopedBase.sources,
                        ...resolved.flatMap((answer) => answer.sources),
                    ],
                }
            }),
        // The port's snapshot is optional; forwarding it must stay optional too.
        ...(snapshot === undefined
            ? {}
            : {
                  snapshot: (() => {
                      const captured = snapshot
                      return () => captured.call(base)
                  })(),
              }),
    }
}

/**
 * Enforce the caller-specific limits over ANY store answer.
 *
 * `scopeCapabilityStore` UNIONS the platform capabilities, the scoped base and every installed scope source. The
 * store that owns the rows (project membership) knows nothing about an API key's scope or an account's enrolled
 * factors, so the limit has to be applied to the union — otherwise a project-scoped key could inherit a project
 * source's capabilities outside its project.
 */
export function actorCeilingStore(inner: PermissionStore): PermissionStore {
    const snapshot = inner.snapshot
    return {
        capabilities: (actor, scope) =>
            Effect.map(inner.capabilities(actor, scope), (capabilities) =>
                constrainCapabilities(actor, scope, capabilities)
            ),
        ...(snapshot === undefined
            ? {}
            : { snapshot: () => snapshot.call(inner) }),
    }
}

/**
 * `AUTHZ_MODE=shadow|enforce`; production defaults to `enforce`, everything else to `shadow`, and `off` no longer
 * disables the gate: it falls back to the environment default and the reason says so.
 *
 * The returned policy is LIVE: `modeFor` reads the area flags installed by the refresher, and the kill switch clamps
 * them. The gate is therefore always installed at boot; `shadow` logs the decision it would make without blocking.
 */
export function accessPolicy(): AuthzOptions {
    const resolved = accessModeFromEnv()
    const raw = process.env.AUTHZ_MODE?.trim().toLowerCase()
    logAuthzInitOnce(() => {
        if (
            raw !== undefined &&
            raw !== '' &&
            raw !== 'shadow' &&
            raw !== 'enforce'
        ) {
            console.warn(`[authz] ${resolved.reason}`)
        } else {
            console.debug(`[authz] mode ${resolved.mode} (${resolved.reason})`)
        }
    })
    const mode: AuthzMode = resolved.mode

    return {
        // The scoped sources answer for their own rows; `roleTableStore()` remains the platform (and fallback) answer.
        // `actorCeilingStore` is applied LAST: a scope source's union must still respect the key's scope and the MFA
        // policy (`AUTH-056`, `AUTH-064`).
        store: actorCeilingStore(
            scopeCapabilityStore(roleTableStore(), () => scopeSources)
        ),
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
            // The oRPC gate's own path (a procedure with no access middleware) joins the same bounded decision log.
            recordDecisionEvent(event)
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
