import { Effect } from 'effect'

import {
    decide,
    type Decision,
    type Permission,
    type ScopeKind,
} from '@deployer/auth/authz'

import { AccessDenied } from './errors'
import { AccessPolicy } from './policy'

import type { AuthzMode } from '../authz'
import type { AccessEntry } from './middleware'
import type { RequirementSpec } from './resource'
import type { ScopeNotFound, ScopeRef } from './scope'

export const PLATFORM: ScopeRef = { kind: 'platform' }

/** The scope a requirement names. A platform requirement has none: its id, when present, is a subject, not a scope. */
export function scopeOf(
    spec: RequirementSpec,
    id: string | undefined
): ScopeRef {
    return spec.scope === 'platform' || id === undefined
        ? { kind: spec.scope }
        : { kind: spec.scope, id }
}

/** Where a scope sits: itself, then each ancestor (the platform is appended by the decision). */
export type LineageOf<R> = (
    id: string
) => Effect.Effect<readonly ScopeRef[], ScopeNotFound, R>

/** What the decision needs to know about the caller: who they are, and the role the legacy capability store reads. */
export type Caller = { readonly id: string; readonly role: string }

/**
 * `AUTHZ_MODE` -> the process mode. Compose ships `enforce`; the unset default here stays `shadow`, because a
 * process that has not installed a scope source (a spec, a local run outside compose) must not refuse work it cannot
 * resolve.
 *
 * `enforce` refuses a decision the catalogue did not grant. Project scope resolves because svc-project and the BFF
 * install a `ScopeCapabilitySource` over `project_collaborators`; the platform store remains the fallback. `off` is
 * dev-only and refused when `NODE_ENV=production`; an unrecognised value falls back to `shadow`, never `off`, so a
 * typo cannot unprotect a process.
 */
export function resolveAuthzMode(
    raw: string | undefined,
    nodeEnv: string | undefined
): AuthzMode {
    const value = raw?.trim().toLowerCase()
    if (value === 'shadow' || value === 'enforce') return value
    if (value === undefined || value === '') return 'shadow'
    if (value === 'off') {
        if (nodeEnv === 'production') {
            console.error(
                '[authz] AUTHZ_MODE=off is dev-only and refused in production; shadowing.'
            )
            return 'shadow'
        }
        return 'off'
    }
    console.error(
        `[authz] AUTHZ_MODE="${value}" is not off|shadow|enforce; shadowing (never off).`
    )
    return 'shadow'
}

/**
 * The one decision, used by the middleware and by `Resource.require(...)`.
 *
 * `off` (dev-only) records an explicit bypass and logs it; `shadow` decides and logs but never refuses; `enforce`
 * refuses with `AccessDenied`. A scope that does not exist fails with `ScopeNotFound`, which reads as a 404.
 */
export function evaluate<R>(
    spec: RequirementSpec,
    id: string | undefined,
    caller: Caller,
    lineageOf: LineageOf<R>
): Effect.Effect<
    AccessEntry<Permission, ScopeKind>,
    AccessDenied | ScopeNotFound,
    R | AccessPolicy
> {
    return Effect.gen(function* () {
        const options = yield* AccessPolicy
        const mode = options.modeFor?.(spec.permission) ?? options.mode
        const base = { permission: spec.permission, id }

        if (spec.orSelf && id !== undefined && id === caller.id) {
            return {
                ...base,
                scope: scopeOf(spec, id),
                via: 'self',
                allowed: true,
                decision: null,
            } as const
        }
        if (mode === 'off') {
            // No decision was made, so this is NOT a pass: `allowed` is false and every caller that reads the result
            // sees the bypass. Development only; production config refuses `off` (`resolveAuthzMode`).
            const reason =
                'authorization is off (AUTHZ_MODE=off, dev-only): no decision was made'
            console.warn(
                `[authz] ${spec.permission}: ALLOWED WITHOUT A DECISION (AUTHZ_MODE=off, dev-only). Set AUTHZ_MODE=enforce.`
            )
            return {
                ...base,
                scope: scopeOf(spec, id),
                via: 'off',
                allowed: false,
                decision: null,
                reason,
            } as const
        }

        const lineage: readonly ScopeRef[] =
            spec.scope === 'platform' || id === undefined
                ? [PLATFORM]
                : [...(yield* lineageOf(id)), PLATFORM]
        const scope = lineage[0] ?? PLATFORM
        const capabilities = yield* Effect.promise(() =>
            Promise.all(
                lineage.map((ref) => options.store.capabilities(caller, ref))
            )
        )
        const decision: Decision = decide({
            permission: spec.permission,
            scope,
            capabilities: {
                permissions: [
                    ...new Set(capabilities.flatMap((c) => c.permissions)),
                ],
                sources: capabilities.flatMap((c) => c.sources),
            },
            facts: { actorId: caller.id, now: Date.now() },
        })
        options.onDecision?.({
            decision,
            actor: caller,
            mode,
            enforced: mode === 'enforce',
            undeclared: false,
        })
        if (!decision.allowed && mode === 'enforce') {
            return yield* new AccessDenied({
                permission: spec.permission,
                scope,
                reason: decision.reason,
            })
        }
        if (decision.allowed) {
            return {
                ...base,
                scope,
                via: 'permission',
                allowed: true,
                decision,
            } as const
        }
        return {
            ...base,
            scope,
            via: 'permission',
            allowed: false,
            decision,
            reason: decision.reason,
        } as const
    })
}
