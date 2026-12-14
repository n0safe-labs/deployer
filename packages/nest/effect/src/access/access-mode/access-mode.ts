import type { Scope } from '@deployer/auth/authz'

import { redactReason, redactScope } from '../decision-log/decision-log'

/**
 * The rollout mode of the default-deny gate (`AUTHZ-010`, `AUTHZ-013`).
 *
 * There are exactly two:
 *
 * - `shadow` decides every request and never refuses: a would-be 403 is recorded (`wouldStatus: 403`, `enforced: false`)
 *   and the call proceeds. It is the migration mode and the kill-switch target (`AUTHZ-020`).
 * - `enforce` refuses. Production runs here by default, because the deployment that forgets `AUTHZ_MODE` must not be the
 *   one that runs without a gate.
 *
 * `off` is deliberately NOT a mode of this gate. It existed while the gate was being wired and it is the one value that
 * turns default-deny into default-allow; `AUTHZ_MODE=off` now resolves to the environment's default and the `reason` says
 * so. The legacy `AuthzMode` in `../authz` still carries `off` for the oRPC gate that predates this module.
 */
export type AccessMode = 'shadow' | 'enforce'

/** A resolved mode plus why: the line an operator reads when a process logs what it decided to be. */
export type AccessModeResolution = {
    readonly mode: AccessMode
    /** One clause, diagnostic only. Never carries the raw environment value: a mistyped `AUTHZ_MODE` may be a secret. */
    readonly reason: string
}

/** `production` in either variable means production. Both are set in the shipped images; a local run sets neither. */
function isProduction(env: Record<string, string | undefined>): boolean {
    const node = env.NODE_ENV?.trim().toLowerCase()
    const deployer = env.DEPLOYER_ENV?.trim().toLowerCase()
    return node === 'production' || deployer === 'production'
}

/**
 * `AUTHZ_MODE=shadow|enforce` (case-insensitive, trimmed), else the environment's default.
 *
 * - production (`NODE_ENV=production`, also `DEPLOYER_ENV=production`) defaults to `enforce`;
 * - everything else defaults to `shadow`;
 * - `AUTHZ_MODE=off` and an unrecognised value fall back to that default and say so. Neither can disable the gate.
 */
export function accessModeFromEnv(
    env: Record<string, string | undefined> = process.env
): AccessModeResolution {
    const production = isProduction(env)
    const fallback: AccessMode = production ? 'enforce' : 'shadow'
    const fallbackReason = production
        ? 'the production default is enforce'
        : 'a non-production process defaults to shadow'

    const raw = env.AUTHZ_MODE?.trim().toLowerCase()
    if (raw === 'shadow' || raw === 'enforce') {
        return { mode: raw, reason: `AUTHZ_MODE=${raw}` }
    }
    if (raw === 'off') {
        return {
            mode: fallback,
            reason: `AUTHZ_MODE=off no longer disables the gate; ${fallbackReason}`,
        }
    }
    if (raw !== undefined && raw !== '') {
        return {
            mode: fallback,
            reason: `AUTHZ_MODE is neither shadow nor enforce; ${fallbackReason}`,
        }
    }
    return { mode: fallback, reason: `AUTHZ_MODE is unset; ${fallbackReason}` }
}

/**
 * The rollout mode this process last DECIDED under.
 *
 * `accessRequired` reads the policy from the Effect context and notes it here; the declaration middlewares
 * (`accessPublic`, `accessSelf`, `accessDelegated`, `accessDeferred`) have no policy in their context on purpose — adding
 * it would widen every controller's requirements — so their log entries carry the last mode the gate ran under. Before any
 * decision the process is in `shadow`, which is the safe answer: "we have not enforced anything yet".
 */
let active: AccessMode = 'shadow'

/** Record the mode a decision ran under (called by every enforcement path, never by a caller). */
export function noteAccessMode(mode: AccessMode): void {
    active = mode
}

/** The mode declaration-only middlewares log under. */
export function activeAccessMode(): AccessMode {
    return active
}

/** The status a decision WOULD answer with: `200` for an allow, `403` for a refusal. */
export function wouldStatusOf(decision: {
    readonly allowed: boolean
}): 200 | 403 {
    return decision.allowed ? 200 : 403
}

/** The redacted 403 the gate answers with. The gate's own body; a shadow-mode would-deny records the same shape. */
export type ForbiddenLogBody = {
    readonly code: 'FORBIDDEN'
    readonly status: 403
    readonly permission: string
    readonly scope: { readonly kind: string; readonly id?: string }
    readonly reason: string
}

/**
 * The body of a refusal, redacted for the log.
 *
 * It is the same shape the transport answers with (`{ code: 'FORBIDDEN', status: 403, permission, scope, reason }`), so a
 * decision log line and a client's 403 line up — with the reason scrubbed by {@link redactReason} and the scope id by
 * {@link redactScope}, because a reason can quote a request (an email, a token) and the log outlives the request.
 */
export function forbiddenLogBody(
    decision: { readonly permission: string; readonly reason: string },
    scope: Scope
): ForbiddenLogBody {
    return {
        code: 'FORBIDDEN',
        status: 403,
        permission: decision.permission,
        scope: redactScope(scope),
        reason: redactReason(decision.reason),
    }
}
