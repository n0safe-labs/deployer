'use client'

/**
 * Account-security data layer.
 *
 * One module for every plugin-owned fact about the signed-in account, so pages
 * consume plain hooks instead of re-deriving each plugin's transport rules. The
 * plugins differ in ways that are not obvious from their names:
 *
 * | Plugin | How its data is read |
 * |---|---|
 * | passkey | No client method — `/passkey/list-user-passkeys` via `$fetch` |
 * | two-factor | `authClient.twoFactor.*`, enrolment state on the user |
 * | api-key | `authClient.apiKey.list({ query })`, returns `{ apiKeys }` |
 * | multi-session | `authClient.multiSession.listDeviceSessions()` |
 * | core session | `authClient.listSessions()` — devices, not just this browser |
 * | device-authorization | `/device/code` — pending CLI approvals |
 * | agent-auth | `/agent/list`, `/host/list` via `$fetch` |
 *
 * Each hook reports `{ data, error, isLoading, reload }`. Nothing swallows a
 * failure: an endpoint that 401s because a plugin is not enabled surfaces as an
 * error the UI can explain, rather than an empty list that looks like "none".
 */

import * as React from 'react'

import { logger } from '@n0safe-labs/logger'

import { authClient } from '@/lib/auth'
import { orpc } from '@/lib/orpc'

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

/** Every hook returns this, so call sites read identically. */
export interface AccountResource<T> {
    data: T | null
    error: string | null
    isLoading: boolean
    reload: () => Promise<void>
}

/** A passkey registered on this account. */
export interface PasskeySummary {
    id: string
    name?: string | null
    createdAt: Date | string
    deviceType?: string
    backedUp?: boolean
}

/** A device/session that can reach this account (core `/list-sessions`). */
export interface SessionSummary {
    id: string
    token: string
    ipAddress?: string | null
    userAgent?: string | null
    createdAt: Date | string
    expiresAt: Date | string
}

/** A key issued through the API Key plugin. */
export interface ApiKeySummary {
    id: string
    name: string | null
    start: string | null
    enabled: boolean
    expiresAt: Date | null
    lastRequest: Date | null
    remaining: number | null
    requestCount: number
}

/** An AI agent registered against this platform. */
export interface AgentSummary {
    id: string
    name: string
    hostId: string
    status: string
    mode: 'delegated' | 'autonomous'
    lastUsedAt: Date | null
    createdAt: Date
}

/** A machine that can host agents. */
export interface AgentHostSummary {
    id: string
    name: string | null
    defaultCapabilities: string[]
    status: string
    lastUsedAt: Date | null
    createdAt: Date
}

/**
 * Run a fetch-on-mount resource with reload.
 *
 * `loader` must be stable (wrap it in `useCallback` at the call site) — it is
 * the effect's dependency, so an unstable one re-fires on every render.
 */
function useAccountResource<T>(
    loader: () => Promise<{ data: T | null; error: string | null }>,
    label: string
): AccountResource<T> {
    const [data, setData] = React.useState<T | null>(null)
    const [error, setError] = React.useState<string | null>(null)
    const [isLoading, setIsLoading] = React.useState(true)

    // A promise chain (not async/await): the callbacks run after the loader
    // settles, so the effect below never sets state synchronously.
    const load = React.useCallback(
        () =>
            loader()
                .then((result) => {
                    setData(result.data)
                    setError(result.error)
                })
                .catch((err: unknown) => {
                    // A thrown error and a returned error mean the same thing to the
                    // caller, so normalise here rather than at every call site.
                    logger.error(`Failed to load ${label}`, { error: err })
                    setError(
                        err instanceof Error
                            ? err.message
                            : `Failed to load ${label}`
                    )
                })
                .finally(() => {
                    setIsLoading(false)
                }),
        [loader, label]
    )

    const run = React.useCallback(async () => {
        setIsLoading(true)
        setError(null)
        await load()
    }, [load])

    // The initial load must not set state synchronously inside the effect (the
    // state already starts as loading); when `loader`/`label` change, flip back
    // to loading while rendering, then let the effect fetch.
    const [loadKey, setLoadKey] = React.useState({ load })
    if (loadKey.load !== load) {
        setLoadKey({ load })
        setIsLoading(true)
        setError(null)
    }

    React.useEffect(() => {
        void load()
    }, [load])

    return { data, error, isLoading, reload: run }
}

/** Normalise a Better Auth client result into `{ data, error }`. */
function fromClient<T>(
    result: { data?: T | null; error?: { message?: string } | null },
    fallback: string
): { data: T | null; error: string | null } {
    if (result.error) {
        return { data: null, error: result.error.message ?? fallback }
    }
    return { data: result.data ?? null, error: null }
}

/**
 * Turn a client-side mutation failure into a rejection.
 *
 * Better Auth's client returns `{ error }` instead of throwing, so a caller that
 * only `await`s the result treats a 401 as success. The write helpers below run
 * through this so their call sites' `catch` blocks actually fire.
 */
function throwOnError(
    result: { error?: { message?: string } | null },
    fallback: string
): void {
    if (result.error) {
        throw new Error(result.error.message ?? fallback)
    }
}

/** Read an array payload that may arrive bare or wrapped in a named key. */
function pickArray<T>(payload: unknown, key: string): T[] {
    if (Array.isArray(payload)) return payload as T[]
    if (payload && typeof payload === 'object') {
        const inner = (payload as Record<string, unknown>)[key]
        if (Array.isArray(inner)) return inner as T[]
    }
    return []
}

// ---------------------------------------------------------------------------
// Passkeys
// ---------------------------------------------------------------------------

/**
 * Passkeys enrolled on this account.
 *
 * There is no client method for this. The passkey plugin declares
 * `listPasskeys` on the SERVER api (`/passkey/list-user-passkeys`) but exposes
 * it to browsers only as a reactive atom created by `$store.atoms()` — a
 * function that issues its own unstoppable fetch. `$fetch` against the same
 * documented route is the honest equivalent.
 */
export function usePasskeys(): AccountResource<PasskeySummary[]> {
    const loader = React.useCallback(async () => {
        const result = await authClient.$fetch<PasskeySummary[]>(
            '/passkey/list-user-passkeys',
            { method: 'GET' }
        )
        const { data, error } = fromClient(result, 'Failed to load passkeys')
        return { data: pickArray<PasskeySummary>(data, 'passkeys'), error }
    }, [])

    return useAccountResource(loader, 'passkeys')
}

/** Remove a passkey. Rejects when the server refuses; callers reload afterwards. */
export async function deletePasskey(id: string): Promise<void> {
    throwOnError(
        await authClient.passkey.deletePasskey({ id }),
        'Failed to remove passkey'
    )
}

/** Start WebAuthn enrolment. Resolves once the browser prompt completes. */
export async function addPasskey(name?: string): Promise<void> {
    throwOnError(
        await authClient.passkey.addPasskey(name ? { name } : undefined),
        'Failed to register passkey'
    )
}

// ---------------------------------------------------------------------------
// Two-factor
// ---------------------------------------------------------------------------

export interface TwoFactorActions {
    /** Codes shown once, right after enabling or regenerating. */
    backupCodes: string[]
    /**
     * The `otpauth://` URI a QR code encodes, present between `enable` and `verify`.
     *
     * Shown as text rather than a QR image: the URI is what an authenticator app reads, and rendering it needs no
     * dependency, no network fetch and no image CDN — a QR component would be one more thing between the operator and
     * their second factor.
     */
    totpURI: string | null
    isBusy: boolean
    error: string | null
    /** Start enrolment. The password is required by Better Auth for a credential account. */
    enable: (password: string) => Promise<boolean>
    /** Confirm the first code from the app; only then is 2FA on. */
    verify: (code: string) => Promise<boolean>
    disable: () => Promise<boolean>
    regenerateBackupCodes: () => Promise<void>
    clearBackupCodes: () => void
}

/**
 * Two-factor enrolment state and the actions that change it.
 *
 * `enabled` is read from the session's user (`twoFactorEnabled`), which the
 * two-factor plugin adds as an additional field. That is why the declared user
 * fields in the auth factory include the ban-related columns — the same
 * mechanism carries this one.
 */
export function useTwoFactor(_enabledFromSession: boolean): TwoFactorActions {
    const [backupCodes, setBackupCodes] = React.useState<string[]>([])
    const [totpURI, setTotpURI] = React.useState<string | null>(null)
    const [isBusy, setIsBusy] = React.useState(false)
    const [error, setError] = React.useState<string | null>(null)

    const run = React.useCallback(
        async (
            action: () => Promise<{
                data?: unknown
                error?: { message?: string } | null
            }>,
            onSuccess?: (data: unknown) => void
        ) => {
            setIsBusy(true)
            setError(null)
            try {
                const result = await action()
                if (result.error) {
                    setError(result.error.message ?? 'Request failed')
                    return
                }
                onSuccess?.(result.data)
            } catch (err) {
                logger.error('Two-factor action failed', { error: err })
                setError(err instanceof Error ? err.message : 'Request failed')
            } finally {
                setIsBusy(false)
            }
        },
        []
    )

    // `enable` returns `false` when the server refused, so the caller can keep the password field from clearing.
    const enable = React.useCallback(
        async (password: string): Promise<boolean> => {
            let started = false
            await run(
                () => authClient.twoFactor.enable({ password }),
                (data) => {
                    const payload = data as {
                        totpURI?: string
                        backupCodes?: string[]
                    } | null
                    if (payload?.totpURI) {
                        setTotpURI(payload.totpURI)
                        started = true
                    }
                    if (payload?.backupCodes?.length)
                        setBackupCodes(payload.backupCodes)
                }
            )
            return started
        },
        [run]
    )

    /**
     * Confirm the first code.
     *
     * Better Auth turns the factor ON when this succeeds (and only then), which is why enrolment is a two-step flow:
     * a mis-scanned secret must never lock the account out.
     */
    const verify = React.useCallback(
        async (code: string): Promise<boolean> => {
            let confirmed = false
            await run(
                // `verifyTotp` is the enrolment confirmation; the sign-in challenge uses `verifyTotp` too, but through
                // the auth client's sign-in state, not this hook.
                () => authClient.twoFactor.verifyTotp({ code }),
                () => {
                    confirmed = true
                    setTotpURI(null)
                }
            )
            return confirmed
        },
        [run]
    )

    const disable = React.useCallback(async (): Promise<boolean> => {
        let disabled = false
        await run(
            () => authClient.twoFactor.disable({}),
            () => {
                disabled = true
                setBackupCodes([])
            }
        )
        return disabled
    }, [run])

    const regenerateBackupCodes = React.useCallback(
        () =>
            run(
                () => authClient.twoFactor.generateBackupCodes({}),
                (data) => {
                    const codes = (data as { backupCodes?: string[] } | null)
                        ?.backupCodes
                    setBackupCodes(codes ?? [])
                }
            ),
        [run]
    )

    const clearBackupCodes = React.useCallback(() => {
        setBackupCodes([])
        setTotpURI(null)
    }, [])

    // `_enabledFromSession` is accepted but unused here: the caller already holds
    // the session, so reading it again would double the requests for one boolean.

    return {
        backupCodes,
        totpURI,
        isBusy,
        error,
        enable,
        verify,
        disable,
        regenerateBackupCodes,
        clearBackupCodes,
    }
}

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

/** API keys owned by the signed-in account. */
export function useApiKeys(): AccountResource<ApiKeySummary[]> {
    const loader = React.useCallback(async () => {
        const result = await authClient.apiKey.list({
            query: { limit: 50, offset: 0 },
        })
        const { data, error } = fromClient(result, 'Failed to load API keys')
        return { data: pickArray<ApiKeySummary>(data, 'apiKeys'), error }
    }, [])

    return useAccountResource(loader, 'API keys')
}

/** Options for minting a key. */
export interface CreateApiKeyOptions {
    name: string
    /** Seconds until expiry. Omitted means the key never expires. */
    expiresIn?: number
    metadata?: Record<string, string>
}

/** Mint a key. Returns the raw key ONCE — it is never retrievable again. */
export async function createApiKey(
    options: CreateApiKeyOptions
): Promise<{ key: string | null; error: string | null }> {
    const result = await authClient.apiKey.create({
        name: options.name,
        ...(options.expiresIn !== undefined
            ? { expiresIn: options.expiresIn }
            : {}),
        ...(options.metadata ? { metadata: options.metadata } : {}),
    })

    if (result.error) {
        return {
            key: null,
            error: result.error.message ?? 'Failed to create API key',
        }
    }

    const created = result.data as { key?: string } | null
    if (!created?.key) {
        return { key: null, error: 'The server returned no key value' }
    }
    return { key: created.key, error: null }
}

/**
 * Revoke a key: the row is deleted, so the key stops authenticating immediately.
 *
 * The card said "disable, record kept", which is not what `apiKey.delete` does — and `apiKey.update({ enabled: false })`,
 * which would keep the record, is a different operation the UI does not offer. The honest name and the comment match
 * the call: revoking is final, and an audit trail of past keys is not something this store keeps (AUTH-021).
 */
export async function revokeApiKey(keyId: string): Promise<void> {
    throwOnError(
        await authClient.apiKey.delete({ keyId }),
        'Failed to revoke API key'
    )
}

// ---------------------------------------------------------------------------
// Sessions (devices that can reach this account)
// ---------------------------------------------------------------------------

/**
 * Every session that can reach this account, not just this browser.
 *
 * Distinct from multi-session: that lists the accounts retained *in this
 * browser*; this lists the *devices* holding a session for this user.
 */
export function useActiveSessions(): AccountResource<SessionSummary[]> {
    const loader = React.useCallback(async () => {
        const result = await authClient.listSessions()
        const { data, error } = fromClient(result, 'Failed to load sessions')
        return { data: (data as SessionSummary[] | null) ?? [], error }
    }, [])

    return useAccountResource(loader, 'sessions')
}

/** Revoke one session by token. */
export async function revokeSession(token: string): Promise<void> {
    throwOnError(
        await authClient.revokeSession({ token }),
        'Failed to revoke session'
    )
}

/** Revoke every session except the current one. */
export async function revokeOtherSessions(): Promise<void> {
    throwOnError(
        await authClient.revokeOtherSessions(),
        'Failed to revoke other sessions'
    )
}

// ---------------------------------------------------------------------------
// Connected accounts (OAuth providers)
// ---------------------------------------------------------------------------

/** An external identity linked to this account. */
export interface LinkedAccount {
    id: string
    providerId: string
    accountId: string
    createdAt?: Date | string
    scope?: string | null
}

/**
 * OAuth providers linked to this account.
 *
 * `/list-accounts` is a core endpoint. A user who signed up with a password has
 * zero linked accounts; one who signed in with GitHub has one. Showing this is
 * what makes account linking visible rather than invisible state.
 */
export function useLinkedAccounts(): AccountResource<LinkedAccount[]> {
    const loader = React.useCallback(async () => {
        const result = await authClient.listAccounts()
        const { data, error } = fromClient(
            result,
            'Failed to load connected accounts'
        )
        return { data: (data as LinkedAccount[] | null) ?? [], error }
    }, [])

    return useAccountResource(loader, 'connected accounts')
}

// ---------------------------------------------------------------------------
// Agent Auth
// ---------------------------------------------------------------------------

/** AI agents registered against this platform. */
export function useAgents(): AccountResource<AgentSummary[]> {
    const loader = React.useCallback(async () => {
        const result = await authClient.$fetch<unknown>('/agent/list', {
            method: 'GET',
        })
        const { data, error } = fromClient(result, 'Failed to load agents')
        return { data: pickArray<AgentSummary>(data, 'agents'), error }
    }, [])

    return useAccountResource(loader, 'agents')
}

/** Hosts that can run agents. */
export function useAgentHosts(): AccountResource<AgentHostSummary[]> {
    const loader = React.useCallback(async () => {
        const result = await authClient.$fetch<unknown>('/host/list', {
            method: 'GET',
        })
        const { data, error } = fromClient(result, 'Failed to load agent hosts')
        return { data: pickArray<AgentHostSummary>(data, 'hosts'), error }
    }, [])

    return useAccountResource(loader, 'agent hosts')
}

// ---------------------------------------------------------------------------
// Formatting helpers (shared by every surface that renders these resources)
// ---------------------------------------------------------------------------

/** Human-readable "3 minutes ago", or `fallback` for absent/invalid values. */
export function relativeTime(
    value: Date | string | null | undefined,
    fallback = 'never'
): string {
    if (!value) return fallback
    const date = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(date.getTime())) return fallback

    const diffMs = date.getTime() - Date.now()
    const abs = Math.abs(diffMs)
    const minute = 60_000
    const hour = 60 * minute
    const day = 24 * hour

    const fmt = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
    if (abs < minute) return fmt.format(Math.round(diffMs / 1000), 'second')
    if (abs < hour) return fmt.format(Math.round(diffMs / minute), 'minute')
    if (abs < day) return fmt.format(Math.round(diffMs / hour), 'hour')
    return fmt.format(Math.round(diffMs / day), 'day')
}

/** True when the value is a date in the past. */
export function isExpired(value: Date | string | null | undefined): boolean {
    if (!value) return false
    const date = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(date.getTime())) return false
    return date.getTime() <= Date.now()
}

/**
 * Describe a user agent in one short line.
 *
 * Deliberately coarse: the goal is "which of my logins is this", not analytics.
 * A full UA parser would be a dependency for a string nobody reads twice.
 */
export function describeUserAgent(
    userAgent: string | null | undefined
): string {
    if (!userAgent) return 'Unknown device'
    const ua = userAgent.toLowerCase()

    const browser = ua.includes('edg/')
        ? 'Edge'
        : ua.includes('opr/') || ua.includes('opera')
          ? 'Opera'
          : ua.includes('firefox')
            ? 'Firefox'
            : ua.includes('chrome')
              ? 'Chrome'
              : ua.includes('safari')
                ? 'Safari'
                : 'Browser'

    const os = ua.includes('windows')
        ? 'Windows'
        : ua.includes('android')
          ? 'Android'
          : ua.includes('iphone') || ua.includes('ipad')
            ? 'iOS'
            : ua.includes('mac os')
              ? 'macOS'
              : ua.includes('linux')
                ? 'Linux'
                : ''

    return os ? `${browser} on ${os}` : browser
}

// ---------------------------------------------------------------------------
// Step-up (`AUTH-062`)
// ---------------------------------------------------------------------------

/** What the caller's session proved, and when it stops counting (`GET /authz/step-up`). */
export interface StepUpStatus {
    steppedUp: boolean
    critical: boolean
    method: 'passkey' | 'totp' | null
    verifiedAt: Date | null
    expiresAt: Date | null
    windowSeconds: number
}

/**
 * The step-up state of the CALLER'S SESSION.
 *
 * Read, not a gate: critical actions re-answer server-side. The card uses it to show whether the five-minute window is
 * open and what it would take to open it.
 */
export function useStepUpStatus(): AccountResource<StepUpStatus> {
    const loader = React.useCallback(async () => {
        const status = await orpc.stepUp.status.call({})
        return { data: status, error: null }
    }, [])

    return useAccountResource(loader, 'step-up status')
}
