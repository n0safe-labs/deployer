'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'
import { useCallback, useState } from 'react'

import {
    AuthRequestError,
    credentialErrorMessage,
} from '@/domains/identity-security/credential-errors'
import { authClient, SESSION_QUERY_KEY } from '@/lib/auth'
import {
    withInvalidationOnSuccess,
    wrapWithInvalidations,
} from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { settingsEndpoints } from './endpoints'
import { exportFileName } from './format'
import {
    settingsAuthInvalidationKeys,
    settingsAuthKeys,
    settingsInvalidations,
} from './invalidations'

/**
 * Everything the settings section reads and writes.
 *
 * Two kinds of source, on purpose:
 *  - the BFF (`orpc.settings…`): the profile, the step-up state, the node and the secrets, which
 *    services own and the BFF composes;
 *  - the auth client (Better Auth): passkeys, the password, two-factor and this person's
 *    sessions. They need a WebAuthn ceremony or the session token in the browser, and no
 *    service contract exposes them.
 */

/** What a Better Auth client call answers: a value or an error, never a throw. */
interface AuthResult {
    data?: unknown
    error?:
        | {
              message?: string | undefined
              code?: string | undefined
              status?: number | undefined
          }
        | null
        | undefined
}

/** Turn a Better Auth `{ error }` answer into a thrown error the toast can report. */
function unwrap(result: AuthResult | undefined, fallback: string): unknown {
    if (result?.error) {
        throw new AuthRequestError(result.error.message ?? fallback, {
            ...(result.error.code === undefined
                ? {}
                : { code: result.error.code }),
            ...(result.error.status === undefined
                ? {}
                : { status: result.error.status }),
        })
    }
    return result?.data
}

// ─── Account (BFF) ──────────────────────────────────────────────────────────

/** Whether the deployment has a mail transport (recovery / email change). */
export function useRecoveryStatus() {
    return useQuery({
        ...settingsEndpoints.recoveryStatus.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/** The profile and the step-up state in one call. */
export function useAccount() {
    return useQuery({
        ...settingsEndpoints.accountGet.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

/** The step-up state alone, for a screen that is not the account page. */
export function useStepUp() {
    return useQuery({
        ...settingsEndpoints.stepUpGet.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

/** Download everything the platform holds about this person as a JSON file. */
export function useExportAccount() {
    return useMutationToast({
        label: 'Download your data',
        success: 'Data downloaded',
        mutationFn: async () => {
            const document = await settingsEndpoints.accountExport.call()
            const blob = new Blob([JSON.stringify(document, null, 2)], {
                type: 'application/json',
            })
            const url = URL.createObjectURL(blob)
            const link = window.document.createElement('a')
            link.href = url
            link.download = exportFileName(new Date())
            link.click()
            URL.revokeObjectURL(url)
        },
    })
}

/** Delete this account. Identity needs a passkey proof from the last five minutes. */
export function useDeleteAccount() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        settingsEndpoints,
        settingsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...enhanced.accountDelete.mutationOptions({
            onSuccess: () => {
                // The session is gone with the account: leave the app instead of failing every read.
                window.location.assign('/signin')
            },
            onError: () => {
                // A refusal can carry fresh owned-resource counts; reread them before retrying.
                void queryClient.invalidateQueries({
                    queryKey: settingsEndpoints.accountGet.key(),
                })
            },
        }),
        label: 'Delete account',
        success: 'Account deleted',
    })
}

/**
 * Leave the impersonated account and restore the administrator's own session.
 *
 * The auth server parks the admin's session while impersonation is active; only its
 * endpoint can put it back. A reload is deliberate: the session, every capability and
 * every account-scoped query now belong to a different person.
 */
export function useStopImpersonating() {
    return useMutationToast({
        label: 'Stop impersonating',
        success: 'Back to your own account',
        mutationFn: async () => {
            unwrap(
                await authClient.stopImpersonating(),
                'The original session could not be restored'
            )
        },
        onSuccess: () => {
            window.location.assign('/settings/account')
        },
    })
}

/** Rename the account (Better Auth owns the user row). */
export function useUpdateProfile() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Save name',
        success: 'Name saved',
        mutationFn: async (name: string) => {
            unwrap(
                await authClient.updateUser({ name }),
                'The name could not be saved'
            )
        },
        onSuccess: withInvalidationOnSuccess(
            queryClient,
            settingsAuthInvalidationKeys.profile
        ),
    })
}

/** Ask for an email change: nothing changes until the link sent to the new address is followed. */
export function useChangeEmail() {
    return useMutationToast({
        label: 'Request email change',
        success: 'Confirmation sent',
        mutationFn: async (newEmail: string) => {
            unwrap(
                await authClient.changeEmail({
                    newEmail,
                    callbackURL: `${window.location.origin}/settings/account`,
                }),
                'The change could not be requested'
            )
        },
    })
}

export interface ChangePasswordInput {
    currentPassword: string
    newPassword: string
    revokeOtherSessions: boolean
}

export function useChangePassword() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Change password',
        success: 'Password changed',
        mutationFn: async (input: ChangePasswordInput) => {
            unwrap(
                await authClient.changePassword(input),
                'The password could not be changed'
            )
        },
        onSuccess: withInvalidationOnSuccess(
            queryClient,
            settingsAuthInvalidationKeys.sessions
        ),
    })
}

// ─── Passkeys and step-up (Better Auth) ─────────────────────────────────────

export interface PasskeyRow {
    id: string
    name?: string | null
    createdAt: Date | string
    deviceType?: string
    backedUp?: boolean
}

/** Accept a bare array or one wrapped under `key`: the plugin has answered both. */
function pickArray<T>(payload: unknown, key: string): T[] {
    if (Array.isArray(payload)) return payload as T[]
    if (payload && typeof payload === 'object') {
        const inner = (payload as Record<string, unknown>)[key]
        if (Array.isArray(inner)) return inner as T[]
    }
    return []
}

/**
 * The passkeys on this account.
 *
 * The passkey plugin has no client method for this, so it is the documented route through
 * `$fetch`. A failure throws: a list that could not be read is not an empty list.
 */
export function usePasskeys() {
    return useQuery({
        queryKey: settingsAuthKeys.passkeys,
        queryFn: async (): Promise<PasskeyRow[]> => {
            const result = await authClient.$fetch<unknown>(
                '/passkey/list-user-passkeys',
                { method: 'GET' }
            )
            return pickArray<PasskeyRow>(
                unwrap(result, 'Passkeys could not be read'),
                'passkeys'
            )
        },
        placeholderData: keepPreviousData,
    })
}

export function useAddPasskey() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Add passkey',
        success: 'Passkey added',
        mutationFn: async (name: string) => {
            const result = (await authClient.passkey.addPasskey(
                name === '' ? undefined : { name }
            )) as AuthResult | undefined
            unwrap(result, 'The passkey was not registered')
        },
        onSuccess: withInvalidationOnSuccess(
            queryClient,
            settingsAuthInvalidationKeys.passkeys
        ),
    })
}

export function useDeletePasskey() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Remove passkey',
        success: 'Passkey removed',
        mutationFn: async (id: string) => {
            const result = (await authClient.passkey.deletePasskey({
                id,
            })) as AuthResult | undefined
            unwrap(result, 'The passkey was not removed')
        },
        onSuccess: withInvalidationOnSuccess(
            queryClient,
            settingsAuthInvalidationKeys.passkeys
        ),
    })
}

/**
 * Prove it is you with a passkey, in place.
 *
 * Critical actions (deleting the account, rotating a secret) ask for a proof from the last five
 * minutes. The server answers whether the window is open; this only opens it, then every settings
 * read refetches so the page shows what the server now says.
 */
export function useVerifyWithPasskey() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Verify with a passkey',
        success: 'Verified. Critical actions are unlocked for five minutes',
        mutationFn: async () => {
            const result = (await authClient.signIn.passkey()) as
                AuthResult | undefined
            unwrap(result, 'The passkey check did not complete')
        },
        onSuccess: withInvalidationOnSuccess(
            queryClient,
            settingsAuthInvalidationKeys.settings
        ),
    })
}

// ─── Sessions (Better Auth) ─────────────────────────────────────────────────

export interface SessionRow {
    id: string
    token: string
    ipAddress?: string | null
    userAgent?: string | null
    createdAt: Date | string
    expiresAt: Date | string
}

/** Every device that holds a session for this account, not just this browser. */
export function useSessions() {
    return useQuery({
        queryKey: settingsAuthKeys.sessions,
        queryFn: async (): Promise<SessionRow[]> => {
            const result = (await authClient.listSessions()) as AuthResult
            const data = unwrap(result, 'Sessions could not be read')
            return Array.isArray(data) ? (data as SessionRow[]) : []
        },
        placeholderData: keepPreviousData,
    })
}

export function useRevokeSession() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Sign out device',
        success: 'Device signed out',
        mutationFn: async (token: string) => {
            unwrap(
                await authClient.revokeSession({ token }),
                'The device was not signed out'
            )
        },
        onSuccess: withInvalidationOnSuccess(
            queryClient,
            settingsAuthInvalidationKeys.sessions
        ),
    })
}

export function useRevokeOtherSessions() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Sign out other devices',
        success: 'Other devices signed out',
        mutationFn: async () => {
            unwrap(
                await authClient.revokeOtherSessions(),
                'The other devices were not signed out'
            )
        },
        onSuccess: withInvalidationOnSuccess(
            queryClient,
            settingsAuthInvalidationKeys.sessions
        ),
    })
}

// ─── Two-factor (Better Auth) ───────────────────────────────────────────────

export interface TwoFactor {
    /** The `otpauth://` address an authenticator app reads, present between start and confirm. */
    totpUri: string | null
    /** Codes shown once, right after turning it on or asking for new ones. */
    backupCodes: string[]
    busy: boolean
    error: string | null
    /** Start enrolment. Better Auth needs the password for a credential account. */
    start: (password: string) => Promise<boolean>
    /** Confirm the first code from the app: only then is it on. */
    confirm: (code: string) => Promise<boolean>
    /** Better Auth requires the current password; the server also requires fresh passkey step-up. */
    turnOff: (password: string) => Promise<boolean>
    newBackupCodes: (password: string) => Promise<boolean>
    clear: () => void
}

/**
 * Two-factor enrolment and the actions that change it.
 *
 * A two-step flow on purpose: Better Auth turns the factor on only when the first code
 * verifies, so a mis-scanned secret cannot lock the account out. Each action answers `true` when
 * the server accepted it, so a form keeps what was typed when it did not.
 */
export function useTwoFactor(): TwoFactor {
    const queryClient = useQueryClient()
    const [totpUri, setTotpUri] = useState<string | null>(null)
    const [backupCodes, setBackupCodes] = useState<string[]>([])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const run = useCallback(
        async (
            action: () => Promise<unknown>,
            onData: (data: unknown) => void
        ): Promise<boolean> => {
            setBusy(true)
            setError(null)
            try {
                const result = (await action()) as AuthResult | undefined
                onData(unwrap(result, 'The request failed'))
                return true
            } catch (caught) {
                setError(credentialErrorMessage(caught))
                return false
            } finally {
                setBusy(false)
            }
        },
        []
    )

    const refreshSession = useCallback(() => {
        void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY })
    }, [queryClient])

    return {
        totpUri,
        backupCodes,
        busy,
        error,
        start: (password) =>
            run(
                () => authClient.twoFactor.enable({ password }),
                (data) => {
                    const payload = data as {
                        totpURI?: string
                        backupCodes?: string[]
                    } | null
                    if (payload?.totpURI) setTotpUri(payload.totpURI)
                    if (payload?.backupCodes?.length)
                        setBackupCodes(payload.backupCodes)
                }
            ),
        confirm: (code) =>
            run(
                () => authClient.twoFactor.verifyTotp({ code }),
                () => {
                    setTotpUri(null)
                    refreshSession()
                }
            ),
        turnOff: (password) =>
            run(
                () => authClient.twoFactor.disable({ password }),
                () => {
                    setBackupCodes([])
                    refreshSession()
                }
            ),
        newBackupCodes: (password) =>
            run(
                () => authClient.twoFactor.generateBackupCodes({ password }),
                (data) => {
                    const codes = (data as { backupCodes?: string[] } | null)
                        ?.backupCodes
                    setBackupCodes(codes ?? [])
                }
            ),
        clear: () => {
            setTotpUri(null)
            setBackupCodes([])
            setError(null)
        },
    }
}

// ─── Node (BFF) ─────────────────────────────────────────────────────────────

/** The managed web app, the mesh agent, the app instances and the node configuration. */
export function useNode() {
    return useQuery({
        ...settingsEndpoints.nodeGet.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

/** Turn the managed web app on or off: `mutate({})`. */
export function useToggleManagedWeb() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        settingsEndpoints,
        settingsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.managedWebToggle.mutationOptions(),
        label: 'Switch the managed web app',
        success: (state) =>
            state.enabled
                ? 'Managed web app turned on'
                : 'Managed web app turned off',
    })
}

/** Restart the managed web container: `mutate({})`. */
export function useRestartManagedWeb() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        settingsEndpoints,
        settingsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.managedWebRestart.mutationOptions(),
        label: 'Restart the managed web app',
        success: 'Managed web app restarting',
    })
}

/** Set or clear the custom origin: `mutate({ origin })`, `origin: null` clears. */
export function useSetManagedWebOrigin() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        settingsEndpoints,
        settingsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.managedWebOrigin.mutationOptions(),
        label: 'Save custom origin',
        success: (state) =>
            state.customOrigin === null
                ? 'Custom origin cleared'
                : 'Custom origin saved',
    })
}

/** Create the web app's own tunnel: `mutate({ hostname })`. */
export function useEnableManagedWebTunnel() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        settingsEndpoints,
        settingsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.managedWebTunnelEnable.mutationOptions(),
        label: 'Create tunnel',
        success: 'Tunnel created',
    })
}

/** Remove the web app's own tunnel: `mutate({})`. */
export function useDisableManagedWebTunnel() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        settingsEndpoints,
        settingsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.managedWebTunnelDisable.mutationOptions(),
        label: 'Remove tunnel',
        success: 'Tunnel removed',
    })
}

/** Revoke a registered web app instance: `mutate({ instanceId })`. */
export function useRevokeAppInstance() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        settingsEndpoints,
        settingsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.appInstanceRevoke.mutationOptions(),
        label: 'Revoke instance',
        success: 'Instance revoked',
    })
}

/** Write the configuration file. The running service keeps its values until it restarts. */
export function useUpdateNodeConfig() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        settingsEndpoints,
        settingsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.nodeConfigUpdate.mutationOptions(),
        label: 'Save configuration',
        success:
            'Configuration saved. Restart the service from the host to apply it',
    })
}

/**
 * Probe a database URL without saving it: `mutate({ databaseUrl })`.
 *
 * No toast of its own: "could not connect" is the answer of a test that ran, and the panel
 * shows it next to the field. Only a failure of the test itself is reported.
 */
export function useTestDatabase() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        settingsEndpoints,
        settingsInvalidations,
        qc
    )
    return useMutation({
        ...enhanced.databaseTest.mutationOptions(),
    })
}

// ─── Secrets (BFF) ──────────────────────────────────────────────────────────

/** Which node holds which secret, by fingerprint. */
export function useSecrets() {
    return useQuery({
        ...settingsEndpoints.secretsGet.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

/** How many stored values sit under each generation. Counts every encrypted column: ask only when needed. */
export function useStoredSecrets(enabled: boolean) {
    return useQuery({
        ...settingsEndpoints.secretsStored.queryOptions(),
        enabled,
        staleTime: 0,
    })
}

/** Make a new generation current: `mutate({})`. */
export function useRotatePlatformSecret() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        settingsEndpoints,
        settingsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.secretsRotate.mutationOptions(),
        label: 'Rotate platform secret',
        success: (result) =>
            `Generation ${String(result.generation)} is current. Nodes take it in on their next round`,
    })
}

/** Stop accepting an earlier generation: `mutate({ generation })`. */
export function useRetirePlatformSecret() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        settingsEndpoints,
        settingsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.secretsRetire.mutationOptions(),
        label: 'Retire generation',
        success: (result, variables) =>
            result.unreachable.length === 0
                ? `Generation ${String(variables.generation)} retired on ${String(result.reached.length)} nodes`
                : `Generation ${String(variables.generation)} retired. Not reached: ${result.unreachable.join(', ')}`,
    })
}
