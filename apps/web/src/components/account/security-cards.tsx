'use client'

/**
 * Security surfaces shared by the profile page and the account page.
 *
 * Both pages need the same three answers — "what can get into this account?",
 * "how is it protected?", "what is connected to it?" — so the cards live here
 * and each page composes the subset it owns. Rendering them twice would mean
 * two places to fix every label.
 *
 * Every card reads through `@/domains/account/hooks`, so none of them touches
 * Better Auth's transport directly.
 */

import {
    AlertTriangle,
    Bot,
    Check,
    Copy,
    Fingerprint,
    KeyRound,
    Link2,
    Loader2,
    MonitorSmartphone,
    Plus,
    RefreshCw,
    Server,
    ShieldCheck,
    ShieldOff,
    Trash2,
} from 'lucide-react'
import * as React from 'react'
import { toast } from 'sonner'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { ExpiryBadge } from '@/components/dashboard/expiry-badge'
import { Time } from '@/components/dashboard/relative-time'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { DecisionDialog, FormSheet } from '@/components/forms'
import {
    addPasskey,
    createApiKey,
    deletePasskey,
    describeUserAgent,
    isExpired,
    revokeApiKey,
    revokeOtherSessions,
    revokeSession,
    useActiveSessions,
    useAgentHosts,
    useAgents,
    useApiKeys,
    useLinkedAccounts,
    usePasskeys,
    useTwoFactor,
} from '@/domains/account/hooks'
import { useRoles } from '@/domains/role/hooks'
import { useSession } from '@/lib/auth'

/** Shown when a plugin endpoint fails, with the server's own explanation. */
function ResourceError({
    title,
    message,
    onRetry,
}: {
    title: string
    message: string
    onRetry: () => Promise<void>
}) {
    const [retrying, setRetrying] = React.useState(false)
    const retry = async () => {
        setRetrying(true)
        try {
            await onRetry()
        } finally {
            setRetrying(false)
        }
    }
    return (
        <Alert variant="destructive">
            <AlertTriangle aria-hidden className="size-4" />
            <AlertTitle>{title}</AlertTitle>
            <AlertDescription>
                <p>{message}</p>
                <Button
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    disabled={retrying}
                    onClick={() => void retry()}
                >
                    {retrying ? (
                        <Loader2 aria-hidden className="size-4 animate-spin" />
                    ) : (
                        <RefreshCw aria-hidden className="size-4" />
                    )}
                    <span className="ml-2">Retry</span>
                </Button>
            </AlertDescription>
        </Alert>
    )
}

/** Row of skeleton bars sized like the list it stands in for. */
function ListSkeleton({ rows = 3 }: { rows?: number }) {
    return (
        <div className="space-y-2">
            {Array.from({ length: rows }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
            ))}
        </div>
    )
}

// ---------------------------------------------------------------------------
// Passkeys
// ---------------------------------------------------------------------------

/**
 * Passkeys enrolled on this account.
 *
 * Carries an explicit warning when empty, because the consequence is not
 * obvious from the list: Agent Auth requires WebAuthn for mutating
 * capabilities, so an account with no passkey cannot approve an agent's write
 * request.
 */
export function PasskeysCard() {
    const { data, error, isLoading, reload } = usePasskeys()
    const [busy, setBusy] = React.useState<string | null>(null)
    const [adding, setAdding] = React.useState(false)
    const [removeTarget, setRemoveTarget] = React.useState<{
        id: string
        name: string
    } | null>(null)

    const passkeys = data ?? []

    const handleAdd = async () => {
        setAdding(true)
        try {
            await addPasskey()
            toast.success('Passkey registered')
            await reload()
        } catch (err) {
            // A cancelled WebAuthn prompt is the common case here and is not an
            // error worth shouting about — the browser already told the user.
            const message =
                err instanceof Error ? err.message : 'Registration failed'
            if (!/cancel|abort/i.test(message)) {
                toast.error('Could not register passkey', {
                    description: message,
                })
            }
        } finally {
            setAdding(false)
        }
    }

    const handleDelete = async (id: string, name: string) => {
        setBusy(id)
        try {
            await deletePasskey(id)
            toast.success(`Removed ${name}`)
            await reload()
        } finally {
            setBusy(null)
        }
    }

    const columns: readonly DataTableColumn<(typeof passkeys)[number]>[] = [
        {
            id: 'name',
            header: 'Name',
            priority: 1,
            cell: (pk) => (
                <span className="font-medium">{pk.name ?? 'Unnamed'}</span>
            ),
        },
        {
            id: 'type',
            header: 'Type',
            priority: 2,
            cell: (pk) => (
                <Badge variant="outline">{pk.deviceType ?? 'unknown'}</Badge>
            ),
        },
        {
            id: 'synced',
            header: 'Synced',
            priority: 3,
            cell: (pk) =>
                pk.backedUp ? (
                    <Badge variant="secondary">synced</Badge>
                ) : (
                    <span className="text-muted-foreground text-xs">
                        this device
                    </span>
                ),
        },
        {
            id: 'added',
            header: 'Added',
            priority: 4,
            cell: (pk) => (
                <span className="text-xs">
                    <Time iso={pk.createdAt} fallback="—" />
                </span>
            ),
        },
    ]

    return (
        <Card>
            <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <CardTitle className="flex items-center gap-2">
                            <Fingerprint aria-hidden className="size-5" />
                            Passkeys
                        </CardTitle>
                        <CardDescription>
                            Sign in without a password using your device
                            biometrics.
                        </CardDescription>
                    </div>
                    <Button
                        size="sm"
                        onClick={() => void handleAdd()}
                        disabled={adding}
                    >
                        {adding ? (
                            <Loader2 aria-hidden className="size-4 animate-spin" />
                        ) : (
                            <Plus aria-hidden className="size-4" />
                        )}
                        <span className="ml-2">Add passkey</span>
                    </Button>
                </div>
            </CardHeader>
            <CardContent className="space-y-3">
                {isLoading && <ListSkeleton rows={2} />}

                {error && !isLoading && (
                    <ResourceError
                        title="Could not load passkeys"
                        message={error}
                        onRetry={reload}
                    />
                )}

                {!isLoading && !error && (
                    <DataTableShell
                        label="Passkeys"
                        caption="Passkeys enrolled on this account, with the device type and when each was added."
                        rows={passkeys}
                        columns={columns}
                        rowKey={(pk) => pk.id}
                        mobileFamily="A"
                        rowActionsHeader={null}
                        empty={
                            <Alert>
                                <AlertTriangle aria-hidden className="size-4" />
                                <AlertTitle>No passkeys yet</AlertTitle>
                                <AlertDescription>
                                    Agents cannot perform write actions on your
                                    behalf until at least one passkey exists —
                                    those approvals require a hardware-backed
                                    confirmation.
                                </AlertDescription>
                            </Alert>
                        }
                        rowActions={(pk) => (
                            <Button
                                size="sm"
                                variant="ghost"
                                disabled={busy === pk.id}
                                aria-label={`Remove ${pk.name ?? 'passkey'}`}
                                onClick={() => {
                                    setRemoveTarget({
                                        id: pk.id,
                                        name: pk.name ?? 'Unnamed passkey',
                                    })
                                }}
                            >
                                {busy === pk.id ? (
                                    <Loader2 aria-hidden className="size-4 animate-spin" />
                                ) : (
                                    <Trash2 aria-hidden className="size-4" />
                                )}
                            </Button>
                        )}
                    />
                )}
            </CardContent>
            <DecisionDialog
                open={removeTarget !== null}
                level="consequence"
                title="Remove this passkey?"
                objectName={removeTarget?.name ?? ''}
                confirmLabel="Remove passkey"
                consequence="this device can no longer approve write actions for your account. If it is your last passkey, agents cannot perform write actions until you enrol another."
                pending={busy !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoveTarget(null)
                }}
                onConfirm={async () => {
                    if (removeTarget === null) return
                    await handleDelete(removeTarget.id, removeTarget.name)
                    setRemoveTarget(null)
                }}
            />
        </Card>
    )
}

// ---------------------------------------------------------------------------
// Active sessions
// ---------------------------------------------------------------------------

/** Every device that can reach this account, with per-device revocation. */
export function ActiveSessionsCard() {
    const { data, error, isLoading, reload } = useActiveSessions()
    const { data: session } = useSession()
    const currentSessionId = session?.session.id
    const [busy, setBusy] = React.useState<string | null>(null)
    const [revokingOthers, setRevokingOthers] = React.useState(false)
    const [revokeTarget, setRevokeTarget] = React.useState<{
        token: string
        label: string
    } | null>(null)
    const [signOutOthersOpen, setSignOutOthersOpen] = React.useState(false)

    const sessions = data ?? []

    const handleRevoke = async (token: string) => {
        setBusy(token)
        try {
            await revokeSession(token)
            toast.success('Device signed out')
            await reload()
        } finally {
            setBusy(null)
        }
    }

    const handleRevokeOthers = async () => {
        setRevokingOthers(true)
        try {
            await revokeOtherSessions()
            toast.success('Signed out everywhere else')
            await reload()
        } finally {
            setRevokingOthers(false)
        }
    }

    const columns: readonly DataTableColumn<(typeof sessions)[number]>[] = [
        {
            id: 'device',
            header: 'Device',
            priority: 1,
            cell: (s) => (
                <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                        {describeUserAgent(s.userAgent)}
                    </span>
                    {s.id === currentSessionId ? (
                        <Badge variant="secondary">This device</Badge>
                    ) : null}
                </div>
            ),
        },
        {
            id: 'ip',
            header: 'IP',
            priority: 2,
            cell: (s) => (
                <span className="font-mono text-xs">{s.ipAddress ?? '—'}</span>
            ),
        },
        {
            id: 'signed-in',
            header: 'Signed in',
            priority: 3,
            cell: (s) => (
                <span className="text-xs">
                    <Time iso={s.createdAt} fallback="—" />
                </span>
            ),
        },
        {
            id: 'expires',
            header: 'Expires',
            priority: 4,
            cell: (s) => (
                <span className="text-xs">
                    <ExpiryBadge at={s.expiresAt} fallback="—" />
                </span>
            ),
        },
    ]

    return (
        <Card>
            <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <CardTitle className="flex items-center gap-2">
                            <MonitorSmartphone aria-hidden className="size-5" />
                            Devices with access
                        </CardTitle>
                        <CardDescription>
                            Every browser and device holding a session for this
                            account.
                        </CardDescription>
                    </div>
                    {sessions.length > 1 && (
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={revokingOthers}
                            onClick={() => {
                                setSignOutOthersOpen(true)
                            }}
                        >
                            {revokingOthers && (
                                <Loader2 aria-hidden className="size-4 animate-spin" />
                            )}
                            <span className="ml-2">
                                Sign out everywhere else
                            </span>
                        </Button>
                    )}
                </div>
            </CardHeader>
            <CardContent className="space-y-3">
                {isLoading && <ListSkeleton rows={2} />}

                {error && !isLoading && (
                    <ResourceError
                        title="Could not load devices"
                        message={error}
                        onRetry={reload}
                    />
                )}

                {!isLoading && !error && (
                    <DataTableShell
                        label="Devices with access"
                        caption="Sessions holding access to this account, with the address, sign-in time and expiry of each."
                        rows={sessions}
                        columns={columns}
                        rowKey={(s) => s.id}
                        mobileFamily="A"
                        rowActionsHeader={null}
                        empty={
                            <p className="text-muted-foreground text-sm">
                                No session information available.
                            </p>
                        }
                        rowActions={(s) => {
                            const isCurrent = s.id === currentSessionId
                            return (
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={isCurrent || busy === s.token}
                                    title={
                                        isCurrent
                                            ? 'You are signed in on this device. Sign out from here instead.'
                                            : undefined
                                    }
                                    aria-label={
                                        isCurrent
                                            ? 'This device — sign out from the account menu instead'
                                            : 'Sign out this device'
                                    }
                                    onClick={() => {
                                        setRevokeTarget({
                                            token: s.token,
                                            label: describeUserAgent(
                                                s.userAgent
                                            ),
                                        })
                                    }}
                                >
                                    {busy === s.token ? (
                                        <Loader2 aria-hidden className="size-4 animate-spin" />
                                    ) : (
                                        <ShieldOff aria-hidden className="size-4" />
                                    )}
                                </Button>
                            )
                        }}
                    />
                )}
            </CardContent>
            <DecisionDialog
                open={revokeTarget !== null}
                level="consequence"
                title="Sign out this device?"
                objectName={revokeTarget?.label ?? ''}
                confirmLabel="Sign out device"
                consequence="its session ends now. The device must sign in again; nothing else about the account changes."
                pending={busy !== null}
                onOpenChange={(open) => {
                    if (!open) setRevokeTarget(null)
                }}
                onConfirm={async () => {
                    if (revokeTarget === null) return
                    await handleRevoke(revokeTarget.token)
                    setRevokeTarget(null)
                }}
            />
            <DecisionDialog
                open={signOutOthersOpen}
                level="consequence"
                title="Sign out every other device?"
                objectName={
                    sessions.length - 1 === 1
                        ? '1 other device'
                        : `${String(sessions.length - 1)} other devices`
                }
                confirmLabel="Sign out everywhere else"
                consequence="each one is signed out now and must sign in again. This device stays signed in."
                pending={revokingOthers}
                onOpenChange={(open) => {
                    if (!open) setSignOutOthersOpen(false)
                }}
                onConfirm={async () => {
                    await handleRevokeOthers()
                    setSignOutOthersOpen(false)
                }}
            />
        </Card>
    )
}

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

/**
 * One state per key, in the order that matters to a reader about to trust it:
 * an expired key is not usable even if it is still enabled, and an enabled key
 * that expired is never "active". Revocation deletes the record, so a revoked
 * key has no row to label.
 */
type ApiKeyState = 'expired' | 'disabled' | 'active'

function apiKeyState(key: {
    enabled: boolean
    expiresAt: Date | string | null
}): ApiKeyState {
    if (isExpired(key.expiresAt)) return 'expired'
    if (!key.enabled) return 'disabled'
    return 'active'
}

/** The lifetimes an operator can pick. Anything shorter than a day would be a session, not a key. */
const API_KEY_EXPIRY_CHOICES = [
    { days: 7, label: '7 days' },
    { days: 30, label: '30 days' },
    { days: 90, label: '90 days' },
    { days: 365, label: '365 days' },
] as const

/** Mask a one-shot secret: the first characters stay so the operator can tell keys apart. */
function maskSecret(value: string): string {
    const visible = Math.min(10, value.length)
    return `${value.slice(0, visible)}${'•'.repeat(Math.max(8, value.length - visible))}`
}

/**
 * API keys owned by this account (`AUTH-021`).
 *
 * A key is not a session: the API resolves it to this account CAPPED to the platform role chosen here, so a CI key
 * cannot read every service variable or rotate the platform secret. The lifetime is chosen, never "forever", and the
 * raw value is shown exactly once in a copy-once dialog because neither the database nor the API can return it again.
 */
export function ApiKeysCard() {
    const { data, error, isLoading, reload } = useApiKeys()
    const { data: session } = useSession()
    const roleQuery = useRoles('platform')
    const scopeRoles = roleQuery.data?.data ?? []
    const [name, setName] = React.useState('')
    const [role, setRole] = React.useState('')
    const [expiryDays, setExpiryDays] =
        React.useState<(typeof API_KEY_EXPIRY_CHOICES)[number]['days']>(90)
    const [creating, setCreating] = React.useState(false)
    const [busy, setBusy] = React.useState<string | null>(null)
    const [freshKey, setFreshKey] = React.useState<{
        readonly key: string
        readonly name: string
    } | null>(null)
    const [revealed, setRevealed] = React.useState(false)
    const [revokeTarget, setRevokeTarget] = React.useState<{
        readonly id: string
        readonly name: string
    } | null>(null)

    const keys = data ?? []
    const ownRank =
        scopeRoles.find((candidate) => candidate.name === session?.user.role)
            ?.rank ?? Number.NEGATIVE_INFINITY
    // A key may never be minted at or above the account's own role; the API enforces the same rule.
    const ceilings = scopeRoles.filter(
        (candidate) =>
            candidate.rank < ownRank && candidate.name !== 'superAdmin'
    )
    const effectiveRole =
        role !== '' && ceilings.some((candidate) => candidate.name === role)
            ? role
            : (ceilings[0]?.name ?? '')
    const selected = ceilings.find(
        (candidate) => candidate.name === effectiveRole
    )

    const handleCreate = async () => {
        const trimmed = name.trim()
        if (!trimmed) {
            toast.error('Give the key a name so you can identify it later')
            return
        }
        if (effectiveRole === '') {
            toast.error('No role is available to cap this key below your own')
            return
        }

        setCreating(true)
        try {
            const { key, error: createError } = await createApiKey({
                name: trimmed,
                role: effectiveRole,
                expiresInDays: expiryDays,
            })
            if (createError || !key) {
                toast.error('Could not create key', {
                    description: createError ?? undefined,
                })
                return
            }
            setFreshKey({ key, name: trimmed })
            setRevealed(false)
            setName('')
            await reload()
        } finally {
            setCreating(false)
        }
    }

    const handleRevoke = async (id: string, keyName: string) => {
        setBusy(id)
        try {
            await revokeApiKey(id)
            toast.success(`Revoked ${keyName}`)
            await reload()
        } finally {
            setBusy(null)
        }
    }

    const copyKey = async () => {
        if (freshKey === null) return
        try {
            await navigator.clipboard.writeText(freshKey.key)
            toast.success('Key copied')
        } catch {
            toast.error('Could not copy — reveal it and copy manually')
        }
    }

    const columns: readonly DataTableColumn<(typeof keys)[number]>[] = [
        {
            id: 'name',
            header: 'Name',
            priority: 1,
            cell: (k) => <span className="font-medium">{k.name}</span>,
        },
        {
            id: 'prefix',
            header: 'Prefix',
            priority: 2,
            cell: (k) => (
                <span className="font-mono text-xs">
                    {k.start ? `${k.start}…` : '—'}
                </span>
            ),
        },
        {
            id: 'capability',
            header: 'Capability',
            priority: 3,
            cell: (k) => <span className="text-xs">{k.role}</span>,
        },
        {
            id: 'status',
            header: 'Status',
            priority: 4,
            cell: (k) => {
                const state = apiKeyState(k)
                return state === 'expired' ? (
                    <Badge variant="destructive">expired</Badge>
                ) : state === 'disabled' ? (
                    <Badge variant="secondary">disabled</Badge>
                ) : (
                    <Badge>active</Badge>
                )
            },
        },
        {
            id: 'expires',
            header: 'Expires',
            priority: 5,
            cell: (k) => (
                <span className="text-xs">
                    {k.expiresAt ? (
                        <ExpiryBadge at={k.expiresAt} />
                    ) : (
                        <span className="text-muted-foreground">never</span>
                    )}
                </span>
            ),
        },
        {
            id: 'last-used',
            header: 'Last used',
            priority: 6,
            cell: (k) => (
                <span className="text-xs">
                    <Time iso={k.lastUsedAt} fallback="never" />
                </span>
            ),
        },
    ]

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <KeyRound aria-hidden className="size-5" />
                    API keys
                </CardTitle>
                <CardDescription>
                    Credentials for the CLI, scripts and CI. Each key is capped
                    to a role below yours and expires on the date you choose.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-48 flex-1 space-y-1">
                        <Label htmlFor="api-key-name">New key name</Label>
                        <Input
                            id="api-key-name"
                            value={name}
                            placeholder="ci-deploy"
                            onChange={(e) => {
                                setName(e.target.value)
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') void handleCreate()
                            }}
                        />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="api-key-role">Capability</Label>
                        <Select value={effectiveRole} onValueChange={setRole}>
                            <SelectTrigger
                                id="api-key-role"
                                className="w-48"
                                disabled={ceilings.length === 0}
                            >
                                <SelectValue placeholder="No cap available" />
                            </SelectTrigger>
                            <SelectContent>
                                {ceilings.map((candidate) => (
                                    <SelectItem
                                        key={candidate.name}
                                        value={candidate.name}
                                    >
                                        {candidate.label} (
                                        {candidate.permissions.length})
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="api-key-expiry">Expires</Label>
                        <Select
                            value={String(expiryDays)}
                            onValueChange={(value) => {
                                const choice = API_KEY_EXPIRY_CHOICES.find(
                                    (candidate) =>
                                        String(candidate.days) === value
                                )
                                if (choice !== undefined)
                                    setExpiryDays(choice.days)
                            }}
                        >
                            <SelectTrigger id="api-key-expiry" className="w-32">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {API_KEY_EXPIRY_CHOICES.map((choice) => (
                                    <SelectItem
                                        key={choice.days}
                                        value={String(choice.days)}
                                    >
                                        {choice.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                    <Button
                        onClick={() => void handleCreate()}
                        disabled={creating || ceilings.length === 0}
                    >
                        {creating ? (
                            <Loader2 aria-hidden className="size-4 animate-spin" />
                        ) : (
                            <Plus aria-hidden className="size-4" />
                        )}
                        <span className="ml-2">Create key</span>
                    </Button>
                </div>
                {selected !== undefined && (
                    <p className="text-muted-foreground text-xs">
                        This key can do what the {selected.label} role grants (
                        {selected.permissions.length} permissions) and nothing
                        more. The API checks that ceiling on every request.
                    </p>
                )}

                {isLoading && <ListSkeleton rows={2} />}

                {error && !isLoading && (
                    <ResourceError
                        title="Could not load API keys"
                        message={error}
                        onRetry={reload}
                    />
                )}

                {!isLoading && !error && (
                    <DataTableShell
                        label="API keys"
                        caption="Keys issued for the CLI, scripts and CI, the role each is capped to, and when it expires."
                        rows={keys}
                        columns={columns}
                        rowKey={(k) => k.id}
                        mobileFamily="A"
                        rowActionsHeader={null}
                        empty={
                            <p className="text-muted-foreground text-sm">
                                No API keys yet.
                            </p>
                        }
                        rowActions={(k) => (
                            <Button
                                size="sm"
                                variant="ghost"
                                disabled={!k.enabled || busy === k.id}
                                aria-label={`Revoke ${k.name}`}
                                onClick={() => {
                                    setRevokeTarget({
                                        id: k.id,
                                        name: k.name,
                                    })
                                }}
                            >
                                {busy === k.id ? (
                                    <Loader2 aria-hidden className="size-4 animate-spin" />
                                ) : (
                                    <Trash2 aria-hidden className="size-4" />
                                )}
                            </Button>
                        )}
                    />
                )}
            </CardContent>

            <FormSheet
                open={freshKey !== null}
                onOpenChange={(open) => {
                    // Closing discards the only copy of the secret; the row keeps a digest, not the key.
                    if (!open) {
                        setFreshKey(null)
                        setRevealed(false)
                    }
                }}
                title={`Copy “${freshKey?.name ?? ''}” now`}
                description="This is the only time the key is shown. Closing this sheet discards it, and only a digest remains."
                footer={
                    <Button
                        type="button"
                        onClick={() => {
                            setFreshKey(null)
                            setRevealed(false)
                        }}
                    >
                        Done — discard
                    </Button>
                }
            >
                <div className="flex items-center gap-2">
                    <code className="bg-muted min-w-0 flex-1 overflow-x-auto rounded px-2 py-1 font-mono text-xs">
                        {freshKey === null
                            ? ''
                            : revealed
                              ? freshKey.key
                              : maskSecret(freshKey.key)}
                    </code>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-pressed={revealed}
                        onClick={() => {
                            setRevealed((current) => !current)
                        }}
                    >
                        {revealed ? 'Hide' : 'Reveal'}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void copyKey()}
                    >
                        <Copy aria-hidden className="size-4" />
                        Copy
                    </Button>
                </div>
                <p className="text-muted-foreground mt-2 text-xs">
                    Anything using this key authenticates as you, limited to the
                    capability you chose.
                </p>
            </FormSheet>

            <DecisionDialog
                open={revokeTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setRevokeTarget(null)
                }}
                level="consequence"
                title={`Revoke ${revokeTarget?.name ?? 'this key'}?`}
                objectName={revokeTarget?.name ?? ''}
                consequence="anything using this key — CI, scripts, the CLI — stops authenticating immediately. The key cannot be recovered; issue a new one instead."
                confirmLabel="Revoke key"
                cancelLabel="Keep key"
                pending={busy !== null}
                onConfirm={async () => {
                    if (revokeTarget === null) return
                    await handleRevoke(revokeTarget.id, revokeTarget.name)
                    setRevokeTarget(null)
                }}
            />
        </Card>
    )
}
// ---------------------------------------------------------------------------
// Connected accounts
// ---------------------------------------------------------------------------

/**
 * External identities linked to this account.
 *
 * This is the "connections" view: which OAuth providers can get in. A
 * password-only account has none, which is itself worth showing — it makes the
 * difference between "no connections" and "not loaded" visible.
 */
export function ConnectedAccountsCard() {
    const { data, error, isLoading, reload } = useLinkedAccounts()

    const accounts = data ?? []

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <Link2 aria-hidden className="size-5" />
                    Connected accounts
                </CardTitle>
                <CardDescription>
                    Identity providers linked to this account.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                {isLoading && <ListSkeleton rows={2} />}

                {error && !isLoading && (
                    <ResourceError
                        title="Could not load connections"
                        message={error}
                        onRetry={reload}
                    />
                )}

                {!isLoading && !error && accounts.length === 0 && (
                    <p className="text-muted-foreground text-sm">
                        No external accounts linked. You sign in with a
                        password.
                    </p>
                )}

                {accounts.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                        {accounts.map((a) => (
                            <Badge
                                key={a.id}
                                variant="outline"
                                className="gap-1 py-1"
                            >
                                <Link2 aria-hidden className="size-4" />
                                {a.providerId}
                            </Badge>
                        ))}
                    </div>
                )}
            </CardContent>
        </Card>
    )
}

// ---------------------------------------------------------------------------
// Agent connections
// ---------------------------------------------------------------------------

/**
 * AI agents authorised to act for this account, and the hosts that run them.
 *
 * This is the most consequential "connection" on the platform: an agent holds
 * capability grants and acts without a browser session. Showing mode and status
 * is what makes the difference between "an agent can read my fleet" and "an
 * agent can deploy" visible.
 */
export function AgentConnectionsCard() {
    const agents = useAgents()
    const hosts = useAgentHosts()

    const agentList = agents.data ?? []
    const hostList = hosts.data ?? []

    // A deployment without agent auth configured returns an error here. That is
    // not a failure of this page, so it is stated as configuration, not as a
    // problem the user can fix.
    const notConfigured = Boolean(agents.error ?? hosts.error)

    const agentColumns: readonly DataTableColumn<(typeof agentList)[number]>[] =
        [
            {
                id: 'agent',
                header: 'Agent',
                priority: 1,
                cell: (a) => <span className="font-medium">{a.name}</span>,
            },
            {
                id: 'mode',
                header: 'Mode',
                priority: 2,
                cell: (a) => <Badge variant="outline">{a.mode}</Badge>,
            },
            {
                id: 'status',
                header: 'Status',
                priority: 3,
                cell: (a) => (
                    <Badge
                        variant={
                            a.status === 'active' ? 'default' : 'secondary'
                        }
                    >
                        {a.status}
                    </Badge>
                ),
            },
            {
                id: 'last-used',
                header: 'Last used',
                priority: 4,
                cell: (a) => (
                    <span className="text-xs">
                        <Time iso={a.lastUsedAt} fallback="never" />
                    </span>
                ),
            },
        ]

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <Bot aria-hidden className="size-5" />
                    AI agents
                </CardTitle>
                <CardDescription>
                    Agents acting on your behalf, under capability grants you
                    approve.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                {notConfigured ? (
                    <p className="text-muted-foreground text-sm">
                        Agent access is not enabled on this deployment.
                    </p>
                ) : (
                    <>
                        {agents.isLoading || hosts.isLoading ? (
                            <ListSkeleton rows={2} />
                        ) : null}

                        <DataTableShell
                            label="AI agents"
                            caption="Agents acting for this account, in which mode, whether they are active, and when each last acted."
                            rows={agentList}
                            columns={agentColumns}
                            rowKey={(a) => a.id}
                            mobileFamily="A"
                            empty={
                                <p className="text-muted-foreground text-sm">
                                    No agents have been authorised yet.
                                </p>
                            }
                        />

                        {hostList.length > 0 && (
                            <div className="space-y-2">
                                <h4 className="text-sm font-medium">
                                    Hosts{' '}
                                    <span className="text-muted-foreground font-normal">
                                        ({hostList.length})
                                    </span>
                                </h4>
                                <div className="flex flex-wrap gap-2">
                                    {hostList.map((h) => (
                                        <Badge
                                            key={h.id}
                                            variant="outline"
                                            className="gap-1 py-1"
                                        >
                                            <Server aria-hidden className="size-4" />
                                            {h.name ?? h.id}
                                        </Badge>
                                    ))}
                                </div>
                            </div>
                        )}
                    </>
                )}
            </CardContent>
        </Card>
    )
}

// ---------------------------------------------------------------------------
// Two-factor status (summary only — the controls live in the devtools panel)
// ---------------------------------------------------------------------------

/** Read-only two-factor status, so the profile states the account's posture. */
/** The codes an authenticator app cannot give back: shown once, copyable, never retrievable again. */
function BackupCodeList({ codes }: { codes: string[] }) {
    const [copied, setCopied] = React.useState(false)

    return (
        <Alert>
            <KeyRound aria-hidden className="size-4" />
            <AlertTitle>Backup codes — save them now</AlertTitle>
            <AlertDescription className="space-y-2">
                <p className="text-sm">
                    Each one signs you in once if you lose the authenticator.
                    They are not shown again.
                </p>
                <pre className="bg-muted overflow-x-auto rounded p-2 font-mono text-xs">
                    {codes.join('\n')}
                </pre>
                <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                        void navigator.clipboard
                            .writeText(codes.join('\n'))
                            .then(() => {
                                setCopied(true)
                            })
                    }}
                >
                    {copied ? (
                        <Check aria-hidden className="size-4" />
                    ) : (
                        <Copy aria-hidden className="size-4" />
                    )}
                    <span className="ml-2">
                        {copied ? 'Copied' : 'Copy codes'}
                    </span>
                </Button>
            </AlertDescription>
        </Alert>
    )
}

/**
 * Two-factor enrolment, end to end.
 *
 * The audit's finding was that enrolment could not complete: the hook sent `password: ''` (which Better Auth refuses for
 * a credential account), the TOTP URI was never shown, and nothing verified the first code — so the only way to finish
 * was through the API. The flow is now: password → show the `otpauth://` URI and the backup codes → confirm a code. The
 * factor turns on only on confirmation, which is what keeps a mis-scanned secret from locking the account out.
 */
export function SecurityPostureCard({ enabled }: { enabled: boolean }) {
    const twoFactor = useTwoFactor(enabled)
    const [password, setPassword] = React.useState('')
    const [code, setCode] = React.useState('')
    const [copied, setCopied] = React.useState(false)
    const [disableOpen, setDisableOpen] = React.useState(false)

    const start = async () => {
        const started = await twoFactor.enable(password)
        if (started) setPassword('')
    }

    const confirm = async () => {
        const confirmed = await twoFactor.verify(code)
        if (confirmed) {
            setCode('')
            toast.success('Two-factor authentication is on')
            window.location.reload()
        }
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    {enabled ? (
                        <ShieldCheck aria-hidden className="size-5" />
                    ) : (
                        <ShieldOff aria-hidden className="size-5" />
                    )}
                    Two-factor authentication
                </CardTitle>
                <CardDescription>
                    A second factor on an account that controls production
                    infrastructure.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                {enabled && (
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge>enabled</Badge>
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={twoFactor.isBusy}
                            onClick={() => {
                                setDisableOpen(true)
                            }}
                        >
                            {twoFactor.isBusy ? (
                                <Loader2 aria-hidden className="size-4 animate-spin" />
                            ) : null}
                            <span className="ml-2">Turn off</span>
                        </Button>
                        <DecisionDialog
                            open={disableOpen}
                            onOpenChange={setDisableOpen}
                            level="consequence"
                            title="Turn off two-factor authentication?"
                            objectName="two-factor authentication"
                            consequence="the authenticator app is removed and every backup code stops working. The next sign-in will ask for your password only, until you enrol again."
                            confirmLabel="Turn off 2FA"
                            cancelLabel="Keep it on"
                            pending={twoFactor.isBusy}
                            onConfirm={async () => {
                                await twoFactor.disable()
                                setDisableOpen(false)
                            }}
                        />
                        <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                                void twoFactor.regenerateBackupCodes()
                            }
                            disabled={twoFactor.isBusy}
                        >
                            New backup codes
                        </Button>
                    </div>
                )}

                {!enabled && twoFactor.totpURI === null && (
                    <>
                        <p className="text-muted-foreground text-sm">
                            Enrol an authenticator app. Your password is
                            required to start.
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                            <Label
                                htmlFor="two-factor-password"
                                className="sr-only"
                            >
                                Current password
                            </Label>
                            <Input
                                id="two-factor-password"
                                type="password"
                                autoComplete="current-password"
                                placeholder="Your password"
                                className="max-w-xs"
                                value={password}
                                onChange={(event) => {
                                    setPassword(event.target.value)
                                }}
                            />
                            <Button
                                size="sm"
                                onClick={() => void start()}
                                disabled={
                                    twoFactor.isBusy || password.length === 0
                                }
                            >
                                {twoFactor.isBusy ? (
                                    <Loader2 aria-hidden className="size-4 animate-spin" />
                                ) : null}
                                <span className="ml-2">Start enrolment</span>
                            </Button>
                        </div>
                    </>
                )}

                {twoFactor.totpURI !== null && (
                    <>
                        <div className="space-y-2">
                            <Label>
                                Add this account to your authenticator app
                            </Label>
                            <code className="bg-muted block rounded p-2 font-mono text-xs break-all">
                                {twoFactor.totpURI}
                            </code>
                            <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                    void navigator.clipboard
                                        .writeText(twoFactor.totpURI ?? '')
                                        .then(() => {
                                            setCopied(true)
                                        })
                                }}
                            >
                                {copied ? (
                                    <Check aria-hidden className="size-4" />
                                ) : (
                                    <Copy aria-hidden className="size-4" />
                                )}
                                <span className="ml-2">
                                    {copied ? 'Copied' : 'Copy URI'}
                                </span>
                            </Button>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <Label
                                htmlFor="two-factor-code"
                                className="sr-only"
                            >
                                Code from the app
                            </Label>
                            <Input
                                id="two-factor-code"
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                placeholder="6-digit code"
                                className="max-w-40"
                                value={code}
                                onChange={(event) => {
                                    setCode(event.target.value)
                                }}
                            />
                            <Button
                                size="sm"
                                onClick={() => void confirm()}
                                disabled={twoFactor.isBusy || code.length < 6}
                            >
                                {twoFactor.isBusy ? (
                                    <Loader2 aria-hidden className="size-4 animate-spin" />
                                ) : null}
                                <span className="ml-2">Confirm</span>
                            </Button>
                        </div>
                    </>
                )}

                {twoFactor.backupCodes.length > 0 && (
                    <BackupCodeList codes={twoFactor.backupCodes} />
                )}

                {twoFactor.error !== null && (
                    <p className="text-destructive text-sm">
                        {twoFactor.error}
                    </p>
                )}
            </CardContent>
        </Card>
    )
}
