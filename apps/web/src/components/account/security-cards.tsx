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
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from '@n0safe-labs/ui/components/shadcn/alert-dialog'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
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
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import {
    addPasskey,
    createApiKey,
    deletePasskey,
    describeUserAgent,
    isExpired,
    relativeTime,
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
            <AlertTriangle className="size-4" />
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
                        <Loader2 className="size-4 animate-spin" />
                    ) : (
                        <RefreshCw className="size-4" />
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

    const handleDelete = async (
        id: string,
        name: string | null | undefined
    ) => {
        setBusy(id)
        try {
            await deletePasskey(id)
            toast.success(`Removed ${name ?? 'passkey'}`)
            await reload()
        } catch (err) {
            toast.error('Could not remove passkey', {
                description: err instanceof Error ? err.message : undefined,
            })
        } finally {
            setBusy(null)
        }
    }

    return (
        <Card>
            <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <CardTitle className="flex items-center gap-2">
                            <Fingerprint className="size-5" />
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
                            <Loader2 className="size-4 animate-spin" />
                        ) : (
                            <Plus className="size-4" />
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

                {!isLoading && !error && passkeys.length === 0 && (
                    <Alert>
                        <AlertTriangle className="size-4" />
                        <AlertTitle>No passkeys yet</AlertTitle>
                        <AlertDescription>
                            Agents cannot perform write actions on your behalf
                            until at least one passkey exists — those approvals
                            require a hardware-backed confirmation.
                        </AlertDescription>
                    </Alert>
                )}

                {passkeys.length > 0 && (
                    <div className="overflow-hidden rounded-lg border">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Name</TableHead>
                                    <TableHead>Type</TableHead>
                                    <TableHead>Synced</TableHead>
                                    <TableHead>Added</TableHead>
                                    <TableHead />
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {passkeys.map((pk) => (
                                    <TableRow key={pk.id}>
                                        <TableCell className="font-medium">
                                            {pk.name ?? 'Unnamed'}
                                        </TableCell>
                                        <TableCell>
                                            <Badge variant="outline">
                                                {pk.deviceType ?? 'unknown'}
                                            </Badge>
                                        </TableCell>
                                        <TableCell>
                                            {pk.backedUp ? (
                                                <Badge variant="secondary">
                                                    synced
                                                </Badge>
                                            ) : (
                                                <span className="text-muted-foreground text-xs">
                                                    this device
                                                </span>
                                            )}
                                        </TableCell>
                                        <TableCell className="text-xs">
                                            {relativeTime(pk.createdAt, '—')}
                                        </TableCell>
                                        <TableCell>
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                disabled={busy === pk.id}
                                                aria-label={`Remove ${pk.name ?? 'passkey'}`}
                                                onClick={() =>
                                                    void handleDelete(
                                                        pk.id,
                                                        pk.name
                                                    )
                                                }
                                            >
                                                {busy === pk.id ? (
                                                    <Loader2 className="size-4 animate-spin" />
                                                ) : (
                                                    <Trash2 className="size-4" />
                                                )}
                                            </Button>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                )}
            </CardContent>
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

    const sessions = data ?? []

    const handleRevoke = async (token: string) => {
        setBusy(token)
        try {
            await revokeSession(token)
            toast.success('Device signed out')
            await reload()
        } catch (err) {
            toast.error('Could not sign that device out', {
                description: err instanceof Error ? err.message : undefined,
            })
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
        } catch (err) {
            toast.error('Could not sign out other devices', {
                description: err instanceof Error ? err.message : undefined,
            })
        } finally {
            setRevokingOthers(false)
        }
    }

    return (
        <Card>
            <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <CardTitle className="flex items-center gap-2">
                            <MonitorSmartphone className="size-5" />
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
                            onClick={() => void handleRevokeOthers()}
                        >
                            {revokingOthers && (
                                <Loader2 className="size-4 animate-spin" />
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

                {!isLoading && !error && sessions.length === 0 && (
                    <p className="text-muted-foreground text-sm">
                        No session information available.
                    </p>
                )}

                {sessions.length > 0 && (
                    <div className="overflow-hidden rounded-lg border">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Device</TableHead>
                                    <TableHead>IP</TableHead>
                                    <TableHead>Signed in</TableHead>
                                    <TableHead>Expires</TableHead>
                                    <TableHead />
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {sessions.map((s) => {
                                    const isCurrent = s.id === currentSessionId
                                    return (
                                        <TableRow key={s.id}>
                                            <TableCell className="font-medium">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span>
                                                        {describeUserAgent(
                                                            s.userAgent
                                                        )}
                                                    </span>
                                                    {isCurrent ? (
                                                        <Badge variant="secondary">
                                                            This device
                                                        </Badge>
                                                    ) : null}
                                                </div>
                                            </TableCell>
                                            <TableCell className="font-mono text-xs">
                                                {s.ipAddress ?? '—'}
                                            </TableCell>
                                            <TableCell className="text-xs">
                                                {relativeTime(
                                                    s.createdAt,
                                                    '—'
                                                )}
                                            </TableCell>
                                            <TableCell className="text-xs">
                                                {isExpired(s.expiresAt) ? (
                                                    <Badge variant="secondary">
                                                        expired
                                                    </Badge>
                                                ) : (
                                                    relativeTime(
                                                        s.expiresAt,
                                                        '—'
                                                    )
                                                )}
                                            </TableCell>
                                            <TableCell>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    disabled={
                                                        isCurrent ||
                                                        busy === s.token
                                                    }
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
                                                    onClick={() =>
                                                        void handleRevoke(
                                                            s.token
                                                        )
                                                    }
                                                >
                                                    {busy === s.token ? (
                                                        <Loader2 className="size-4 animate-spin" />
                                                    ) : (
                                                        <ShieldOff className="size-4" />
                                                    )}
                                                </Button>
                                            </TableCell>
                                        </TableRow>
                                    )
                                })}
                            </TableBody>
                        </Table>
                    </div>
                )}
            </CardContent>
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

    const keys = data ?? []
    const ownRank =
        scopeRoles.find((candidate) => candidate.name === session?.user.role)
            ?.rank ?? Number.NEGATIVE_INFINITY
    // A key may never be minted at or above the account's own role; the API enforces the same rule.
    const ceilings = scopeRoles.filter(
        (candidate) => candidate.rank < ownRank && candidate.name !== 'superAdmin'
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
        } catch (err) {
            toast.error('Could not revoke key', {
                description: err instanceof Error ? err.message : undefined,
            })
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

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <KeyRound className="size-5" />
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
                        <Select
                            value={effectiveRole}
                            onValueChange={setRole}
                        >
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
                            <Loader2 className="size-4 animate-spin" />
                        ) : (
                            <Plus className="size-4" />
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

                {!isLoading && !error && keys.length === 0 && (
                    <p className="text-muted-foreground text-sm">
                        No API keys yet.
                    </p>
                )}

                {keys.length > 0 && (
                    <div className="overflow-hidden rounded-lg border">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Name</TableHead>
                                    <TableHead>Prefix</TableHead>
                                    <TableHead>Capability</TableHead>
                                    <TableHead>Status</TableHead>
                                    <TableHead>Expires</TableHead>
                                    <TableHead>Last used</TableHead>
                                    <TableHead />
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {keys.map((k) => {
                                    const state = apiKeyState(k)
                                    return (
                                        <TableRow key={k.id}>
                                            <TableCell className="font-medium">
                                                {k.name}
                                            </TableCell>
                                            <TableCell className="font-mono text-xs">
                                                {k.start ? `${k.start}…` : '—'}
                                            </TableCell>
                                            <TableCell className="text-xs">
                                                {k.role}
                                            </TableCell>
                                            <TableCell>
                                                {state === 'expired' ? (
                                                    <Badge variant="destructive">
                                                        expired
                                                    </Badge>
                                                ) : state === 'disabled' ? (
                                                    <Badge variant="secondary">
                                                        disabled
                                                    </Badge>
                                                ) : (
                                                    <Badge>active</Badge>
                                                )}
                                            </TableCell>
                                            <TableCell className="text-xs">
                                                {!k.expiresAt ? (
                                                    <span className="text-muted-foreground">
                                                        never
                                                    </span>
                                                ) : (
                                                    relativeTime(k.expiresAt)
                                                )}
                                            </TableCell>
                                            <TableCell className="text-xs">
                                                {relativeTime(k.lastUsedAt)}
                                            </TableCell>
                                            <TableCell>
                                                <AlertDialog>
                                                    <AlertDialogTrigger asChild>
                                                        <Button
                                                            size="sm"
                                                            variant="ghost"
                                                            disabled={
                                                                !k.enabled ||
                                                                busy === k.id
                                                            }
                                                            aria-label={`Revoke ${k.name}`}
                                                        >
                                                            {busy === k.id ? (
                                                                <Loader2 className="size-4 animate-spin" />
                                                            ) : (
                                                                <Trash2 className="size-4" />
                                                            )}
                                                        </Button>
                                                    </AlertDialogTrigger>
                                                    <AlertDialogContent>
                                                        <AlertDialogHeader>
                                                            <AlertDialogTitle>
                                                                Revoke {k.name}?
                                                            </AlertDialogTitle>
                                                            <AlertDialogDescription>
                                                                Anything using
                                                                this key — CI,
                                                                scripts, the CLI
                                                                — stops
                                                                authenticating
                                                                immediately. The
                                                                key cannot be
                                                                recovered; issue
                                                                a new one
                                                                instead.
                                                            </AlertDialogDescription>
                                                        </AlertDialogHeader>
                                                        <AlertDialogFooter>
                                                            <AlertDialogCancel>
                                                                Keep key
                                                            </AlertDialogCancel>
                                                            <AlertDialogAction
                                                                variant="destructive"
                                                                onClick={() => {
                                                                    void handleRevoke(
                                                                        k.id,
                                                                        k.name
                                                                    )
                                                                }}
                                                            >
                                                                Revoke key
                                                            </AlertDialogAction>
                                                        </AlertDialogFooter>
                                                    </AlertDialogContent>
                                                </AlertDialog>
                                            </TableCell>
                                        </TableRow>
                                    )
                                })}
                            </TableBody>
                        </Table>
                    </div>
                )}
            </CardContent>

            <Dialog
                open={freshKey !== null}
                onOpenChange={(open) => {
                    // Closing discards the only copy of the secret; the row keeps a digest, not the key.
                    if (!open) {
                        setFreshKey(null)
                        setRevealed(false)
                    }
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Copy “{freshKey?.name}” now</DialogTitle>
                        <DialogDescription>
                            This is the only time the key is shown. Closing this
                            dialog discards it, and only a digest remains.
                        </DialogDescription>
                    </DialogHeader>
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
                            <Copy className="size-4" />
                            Copy
                        </Button>
                    </div>
                    <p className="text-muted-foreground text-xs">
                        Anything using this key authenticates as you, limited to
                        the capability you chose.
                    </p>
                    <DialogFooter>
                        <Button
                            type="button"
                            onClick={() => {
                                setFreshKey(null)
                                setRevealed(false)
                            }}
                        >
                            Done — discard
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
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
                    <Link2 className="size-5" />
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
                                <Link2 className="size-3" />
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

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <Bot className="size-5" />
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
                        {(agents.isLoading || hosts.isLoading) && (
                            <ListSkeleton rows={2} />
                        )}

                        {!agents.isLoading && agentList.length === 0 && (
                            <p className="text-muted-foreground text-sm">
                                No agents have been authorised yet.
                            </p>
                        )}

                        {agentList.length > 0 && (
                            <div className="overflow-hidden rounded-lg border">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>Agent</TableHead>
                                            <TableHead>Mode</TableHead>
                                            <TableHead>Status</TableHead>
                                            <TableHead>Last used</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {agentList.map((a) => (
                                            <TableRow key={a.id}>
                                                <TableCell className="font-medium">
                                                    {a.name}
                                                </TableCell>
                                                <TableCell>
                                                    <Badge variant="outline">
                                                        {a.mode}
                                                    </Badge>
                                                </TableCell>
                                                <TableCell>
                                                    <Badge
                                                        variant={
                                                            a.status ===
                                                            'active'
                                                                ? 'default'
                                                                : 'secondary'
                                                        }
                                                    >
                                                        {a.status}
                                                    </Badge>
                                                </TableCell>
                                                <TableCell className="text-xs">
                                                    {relativeTime(a.lastUsedAt)}
                                                </TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </div>
                        )}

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
                                            <Server className="size-3" />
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
            <KeyRound className="size-4" />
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
                        <Check className="size-4" />
                    ) : (
                        <Copy className="size-4" />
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
                        <ShieldCheck className="size-5" />
                    ) : (
                        <ShieldOff className="size-5" />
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
                        <AlertDialog>
                            <AlertDialogTrigger asChild>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={twoFactor.isBusy}
                                >
                                    {twoFactor.isBusy ? (
                                        <Loader2 className="size-4 animate-spin" />
                                    ) : null}
                                    <span className="ml-2">Turn off</span>
                                </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                                <AlertDialogHeader>
                                    <AlertDialogTitle>
                                        Turn off two-factor authentication?
                                    </AlertDialogTitle>
                                    <AlertDialogDescription>
                                        The authenticator app is removed and
                                        every backup code stops working. The
                                        next sign-in will ask for your password
                                        only, until you enrol again.
                                    </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                    <AlertDialogCancel>
                                        Keep it on
                                    </AlertDialogCancel>
                                    <AlertDialogAction
                                        variant="destructive"
                                        onClick={() => {
                                            void twoFactor.disable()
                                        }}
                                    >
                                        Turn off 2FA
                                    </AlertDialogAction>
                                </AlertDialogFooter>
                            </AlertDialogContent>
                        </AlertDialog>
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
                                    <Loader2 className="size-4 animate-spin" />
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
                                    <Check className="size-4" />
                                ) : (
                                    <Copy className="size-4" />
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
                                    <Loader2 className="size-4 animate-spin" />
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
