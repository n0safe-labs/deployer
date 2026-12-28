import { cappedApiKeyRole } from '../authz/api-key-ceiling/api-key-ceiling'
import { isPermission } from '../authz/definition'

import type { CredentialConstraint } from '../authz/actor/actor'
import type { Permission } from '../authz/definition'

/**
 * The credential facts a resolved session carries (`AUTH-054`, `AUTH-056`, `AUTH-064`).
 *
 * ── WHY THE SESSION, NOT ONLY THE CLAIM ─────────────────────────────────────
 * Better Auth's api-key plugin mints a session for the key's OWNER, so the raw session says "superAdmin" for a viewer
 * key. The resolver is the one place that can read the key row and rewrite the session before any handler sees it. The
 * same read also carries the resource scope and the permission set the key recorded, because a role string cannot say
 * "only inside project P".
 *
 * `mfa` is the account's ENROLLED factors, not what this request used: the organisation policy (`AUTH-064`) is about
 * whether the person has a second factor at all, and a password session for an enrolled account still satisfies it.
 */
export interface SessionCredentialFacts {
    /** Present only when the request authenticated with an API key. */
    readonly apiKey?: CredentialConstraint
    /** Enrolled second factors. Absent means unknown, which the policy treats as unsatisfied. */
    readonly mfa?: {
        readonly totp: boolean
        readonly passkey: boolean
    }
    /**
     * Authoritative effective organization: the key's org for API-key requests, the session row's
     * `activeOrganizationId` for browser sessions. Absent means unknown (leave the session as-is).
     */
    readonly organizationId?: string | null
}

/** The subset of a Better Auth session this module rewrites; structural so the package stays free of the app's types. */
export interface SessionLike {
    readonly session: {
        readonly id: string
        readonly activeOrganizationId?: string | null
        readonly organizationId?: string | null
    }
    readonly user: {
        readonly role?: string | null
        readonly twoFactorEnabled?: boolean | null
        readonly organizationId?: unknown
        readonly [key: string]: unknown
    }
}

/** Same opaque id shape as tenant-context: a letter or digit first, then `_`/`-`, at most 64 chars. */
const ORGANIZATION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

function normalizedOrganizationId(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return ORGANIZATION_ID_PATTERN.test(trimmed) ? trimmed : null
}

/** The effective organization on a session-like value: `activeOrganizationId` first, then `organizationId`. */
export function sessionOrganizationIdOf(
    value:
        | {
              readonly session?: {
                  readonly activeOrganizationId?: unknown
                  readonly organizationId?: unknown
              } | null
          }
        | null
        | undefined
): string | null {
    const session = value?.session
    if (session === null || session === undefined) return null
    return (
        normalizedOrganizationId(session.activeOrganizationId) ??
        normalizedOrganizationId(session.organizationId)
    )
}

/** The `user.credential` a resolved API-key session carries. Never the secret. */
export interface SessionApiKeyCredential {
    readonly role: string | null
    readonly scope: CredentialConstraint['scope']
    readonly permissions: readonly Permission[]
}

/** The enrolled factors from a session, falling back to Better Auth's own `twoFactorEnabled` column. */
export function mfaMethodsOf(session: SessionLike): {
    readonly totp: boolean
    readonly passkey: boolean
} {
    const recorded = session.user.mfa
    if (typeof recorded === 'object' && recorded !== null) {
        const methods = recorded as { totp?: unknown; passkey?: unknown }
        return {
            totp: methods.totp === true,
            passkey: methods.passkey === true,
        }
    }
    return { totp: session.user.twoFactorEnabled === true, passkey: false }
}

/** The API-key credential a resolved session carries, or null for a browser session. */
export function apiKeyCredentialOfSession(
    session: SessionLike
): SessionApiKeyCredential | null {
    const credential = session.user.credential
    if (typeof credential !== 'object' || credential === null) return null
    const value = credential as {
        role?: unknown
        scope?: unknown
        permissions?: unknown
    }
    if (typeof value.scope !== 'object' || value.scope === null) return null
    const permissions = Array.isArray(value.permissions)
        ? value.permissions.filter(
              (permission): permission is Permission =>
                  typeof permission === 'string' && isPermission(permission)
          )
        : []
    return {
        role: typeof value.role === 'string' ? value.role : null,
        scope: value.scope as SessionApiKeyCredential['scope'],
        permissions,
    }
}

/**
 * Rewrite a resolved session with its credential ceiling.
 *
 * The role is capped exactly as before (`cappedApiKeyRole`); the scope and recorded permissions ride along so the
 * access-policy seam can enforce them. A session without an API-key credential is returned unchanged: a browser session
 * has no ceiling, and `mfa` is still attached so the policy can see the account's enrolled factors.
 */
export function applySessionCredential<T extends SessionLike>(
    session: T,
    facts: SessionCredentialFacts | null
): T {
    if (facts === null) return session

    const user: Record<string, unknown> = { ...session.user }
    if (facts.mfa !== undefined) user.mfa = facts.mfa
    const apiKey = facts.apiKey
    if (apiKey !== undefined) {
        const capped = cappedApiKeyRole(session.user.role ?? null, apiKey.role)
        if (capped !== null) user.role = capped
        user.credential = {
            role: apiKey.role,
            scope: apiKey.scope,
            permissions: apiKey.permissions ?? [],
        } satisfies SessionApiKeyCredential
    }
    const nextSession =
        facts.organizationId === undefined
            ? session.session
            : {
                  ...session.session,
                  activeOrganizationId: normalizedOrganizationId(
                      facts.organizationId
                  ),
              }
    return { ...session, user, session: nextSession }
}

/**
 * The facts for a session the host resolved WITHOUT the credential reader.
 *
 * A host that has not wired the `apikey` table gets the account's `twoFactorEnabled` as its MFA answer and no API-key
 * ceiling (there is no row to read). The resolver's own fallback for a KEY request whose row could not be read is
 * stricter: it caps at the default role with no permissions.
 */
export function fallbackSessionFacts(
    session: SessionLike
): SessionCredentialFacts {
    const organizationId = normalizedOrganizationId(
        session.session.activeOrganizationId
    )
    return {
        mfa: {
            totp: session.user.twoFactorEnabled === true,
            passkey: false,
        },
        ...(organizationId === null ? {} : { organizationId }),
    }
}
