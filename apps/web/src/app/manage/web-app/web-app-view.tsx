'use client'

/**
 * Managed Web App console — the beautiful visual of the SINGLE console URL
 * (`/manage/web-app`).
 *
 * Traefik routes this path to the web app when the managed web is enabled;
 * when it is stopped, the same URL falls back to the API HTML console (same
 * data model, same actions — see PlatformManagedWebService).
 *
 * The API's `state` read stays public so the URL can answer when the app is down,
 * but every action here stops, restarts or exposes the web app. Those are
 * platform-admin operations: the UI shows an honest "administrators only" state,
 * and the service refuses non-admins independently. The reach points are only
 * rendered (and only prefetched) for administrators.
 */

import {
    Activity,
    ArrowUpRight,
    Cable,
    Globe,
    Loader2,
    Plug,
    Power,
    RefreshCw,
    ShieldAlert,
    Trash2,
} from 'lucide-react'
import Link from 'next/link'
import { useState, type ReactNode } from 'react'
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
import { Separator } from '@n0safe-labs/ui/components/shadcn/separator'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import {
    StatusBadge,
    StatusDot,
    type StatusTone,
} from '@/components/dashboard/status'
import {
    useDisableManagedWebTunnel,
    useEnableManagedWebTunnel,
    useManagedWebState,
    useRestartManagedWeb,
    useSetManagedWebOrigin,
    useToggleManagedWeb,
} from '@/domains/managed-web/hooks'
import { useIsPlatformAdmin } from '@/lib/access/platform-role'
import { useSession } from '@/lib/auth'
import {
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
} from '@/lib/orpc/typed-errors'
import { cn } from '@/lib/utils'
import { AuthDashboardNetworkIngress } from '@/routes'

/** The one `<main>` for every state of this page, so the landmark never nests. */
function ConsoleShell({
    children,
    className,
}: {
    children: ReactNode
    className?: string
}) {
    return (
        <main
            id="main-content"
            tabIndex={-1}
            className={cn(
                'mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-6 px-4 py-10',
                className
            )}
        >
            {children}
        </main>
    )
}

function StatusRow({
    label,
    children,
}: {
    label: string
    children: ReactNode
}) {
    return (
        <div className="flex items-center justify-between gap-4 py-2">
            <span className="text-muted-foreground text-xs tracking-wider uppercase">
                {label}
            </span>
            <div className="flex items-center gap-2 text-sm">{children}</div>
        </div>
    )
}

/** One public reach point of the web appliance: mode tag + mono address. */
function PatchRow({
    mode,
    address,
    chip,
    tone = 'neutral',
}: {
    mode: 'PLATFORM' | 'CUSTOM' | 'TUNNEL'
    address: string
    chip?: string
    tone?: StatusTone
}) {
    return (
        <div className="border-border/60 bg-card/60 flex items-center gap-3 rounded-lg border px-3 py-2.5">
            <StatusDot tone={tone} />
            <Badge
                variant="outline"
                className="text-muted-foreground font-mono text-xs tracking-wider"
            >
                {mode}
            </Badge>
            <code className="min-w-0 flex-1 truncate font-mono text-sm">
                {address}
            </code>
            {chip !== undefined ? (
                <span className="text-muted-foreground text-xs">{chip}</span>
            ) : null}
        </div>
    )
}

/** The honest state for a signed-out visitor or a non-admin account: no controls, no state. */
function AdministratorsOnly({ signedIn }: { signedIn: boolean }) {
    return (
        <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
                <ShieldAlert
                    className="text-status-pending size-6"
                    aria-hidden
                />
                <h1 className="text-xl font-semibold tracking-tight">
                    Administrators only
                </h1>
            </div>
            <p className="text-muted-foreground text-sm">
                This console can stop, restart and expose the web app.{' '}
                {signedIn
                    ? 'Your account does not administer the platform.'
                    : 'Sign in with a platform administrator account to continue.'}
            </p>
            <Button asChild variant="outline" className="self-start">
                <Link href={signedIn ? '/dashboard' : '/auth/signin'}>
                    {signedIn ? 'Back to dashboard' : 'Sign in'}
                </Link>
            </Button>
        </div>
    )
}

function Console() {
    const { data, isLoading, isError, error, refetch } = useManagedWebState()
    const toggle = useToggleManagedWeb()
    const restart = useRestartManagedWeb()
    const setOrigin = useSetManagedWebOrigin()
    const enableTunnel = useEnableManagedWebTunnel()
    const disableTunnel = useDisableManagedWebTunnel()

    const [originInput, setOriginInput] = useState('')
    const [tunnelHostname, setTunnelHostname] = useState('')
    const [confirmRemoveTunnel, setConfirmRemoveTunnel] = useState(false)

    const state = data
    const enabled = state?.enabled ?? false

    // Keep the origin input in sync with the server state (after a mutation or
    // a refetch it reflects the persisted value).
    const [customKey, setCustomKey] = useState<string | null>(null)
    if (state !== undefined && state.customOrigin !== customKey) {
        setOriginInput(state.customOrigin ?? '')
        setCustomKey(state.customOrigin)
    }

    const tone: StatusTone =
        state === undefined
            ? 'neutral'
            : state.external
              ? 'neutral'
              : !enabled
                ? 'danger'
                : state.supervisorState === 'converging' ||
                    state.supervisorState === 'pending'
                  ? 'pending'
                  : state.healthy === false
                    ? 'danger'
                    : 'live'

    const busy =
        toggle.isPending ||
        restart.isPending ||
        setOrigin.isPending ||
        enableTunnel.isPending ||
        disableTunnel.isPending

    function run(fn: () => Promise<unknown>, success: string): void {
        void (async () => {
            try {
                await fn()
                toast.success(success)
            } catch (e) {
                toast.error(
                    isDefinedORPCError(e)
                        ? getErrorMessage(e)
                        : UNKNOWN_ORPC_ERROR_MESSAGE
                )
            }
        })()
    }

    return (
        <ConsoleShell>
            {/* Eyebrow + title */}
            <div>
                <p className="text-muted-foreground text-xs font-medium tracking-[0.2em] uppercase">
                    Deployer · Web Appliance
                </p>
                <div className="mt-2 flex items-center gap-3">
                    <h1 className="text-2xl font-semibold tracking-tight">
                        Managed Web App
                    </h1>
                    {state !== undefined && (
                        <StatusBadge status={enabled ? 'running' : 'stopped'}>
                            {enabled ? 'Enabled' : 'Disabled'}
                        </StatusBadge>
                    )}
                </div>
                <p className="text-muted-foreground mt-1 text-sm">
                    A single console URL for both visuals — Traefik serves this
                    page while the app runs, and the API fallback when it stops.
                </p>
            </div>

            {isLoading && (
                <div className="flex flex-col gap-4">
                    <Skeleton className="h-36 w-full" />
                    <Skeleton className="h-44 w-full" />
                    <Skeleton className="h-24 w-full" />
                </div>
            )}

            {isError && (
                <Alert variant="destructive">
                    <ShieldAlert className="h-4 w-4" />
                    <AlertTitle>Console unreachable</AlertTitle>
                    <AlertDescription>
                        {getErrorMessage(error)}
                        <Button
                            variant="outline"
                            size="sm"
                            className="ml-3"
                            onClick={() => {
                                void refetch()
                            }}
                        >
                            Retry
                        </Button>
                    </AlertDescription>
                </Alert>
            )}

            {state === undefined ? null : (
                <>
                    {/* Status panel */}
                    <Card>
                        <CardHeader className="pb-2">
                            <CardTitle className="flex items-center gap-2 text-sm">
                                <Activity className="text-muted-foreground size-4" />{' '}
                                Runtime status
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="pt-1">
                            <StatusRow label="Reconciler">
                                <StatusDot tone={tone} />
                                <span className="font-mono">
                                    {state.supervisorState ?? 'not registered'}
                                </span>
                            </StatusRow>
                            <StatusRow label="Health">
                                {state.healthy === null ? (
                                    <span className="text-muted-foreground">
                                        supervisor not registered
                                    </span>
                                ) : state.healthy ? (
                                    <span className="text-status-live">
                                        healthy
                                    </span>
                                ) : (
                                    <span className="text-status-danger">
                                        {state.detail ?? 'unhealthy'}
                                    </span>
                                )}
                            </StatusRow>
                            <StatusRow label="External mode">
                                <code className="text-muted-foreground font-mono">
                                    {String(state.external)}
                                </code>
                            </StatusRow>
                        </CardContent>
                    </Card>

                    {/* Public surface — the reach points */}
                    <Card>
                        <CardHeader className="pb-2">
                            <CardTitle className="flex items-center gap-2 text-sm">
                                <Cable className="text-muted-foreground size-4" />{' '}
                                Public surface
                            </CardTitle>
                            <CardDescription className="text-xs">
                                Every reach point enters the platform Traefik,
                                which routes it to this web container.
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="flex flex-col gap-2 pt-1">
                            <PatchRow
                                mode="PLATFORM"
                                address={state.webHostname}
                                tone={enabled ? 'live' : 'neutral'}
                            />
                            {state.customOrigin !== null && (
                                <PatchRow
                                    mode="CUSTOM"
                                    address={state.customOrigin}
                                    chip="custom origin"
                                />
                            )}
                            {state.tunnel !== null && (
                                <PatchRow
                                    mode="TUNNEL"
                                    address={state.tunnel.hostname}
                                    tone={enabled ? 'live' : 'neutral'}
                                    chip={`tunnel ${state.tunnel.tunnelId.slice(0, 8)}…`}
                                />
                            )}
                        </CardContent>

                        <Separator />

                        <CardContent className="flex flex-col gap-3 pt-4">
                            <div>
                                <Label
                                    htmlFor="web-origin"
                                    className="text-muted-foreground text-xs"
                                >
                                    Custom origin (domain / IP)
                                </Label>
                                <div className="mt-1.5 flex gap-2">
                                    <Input
                                        id="web-origin"
                                        placeholder="web.example.com"
                                        className="font-mono"
                                        value={originInput}
                                        onChange={(e) => {
                                            setOriginInput(e.target.value)
                                        }}
                                    />
                                    <Button
                                        variant="default"
                                        disabled={busy}
                                        onClick={() => {
                                            run(
                                                () =>
                                                    setOrigin.mutateAsync({
                                                        origin:
                                                            originInput.trim() ===
                                                            ''
                                                                ? null
                                                                : originInput.trim(),
                                                    }),
                                                'Origin updated'
                                            )
                                        }}
                                    >
                                        {setOrigin.isPending ? (
                                            <Loader2 className="size-4 animate-spin" />
                                        ) : (
                                            <Globe className="size-4" />
                                        )}
                                        <span className="ml-1.5">Save</span>
                                    </Button>
                                    {state.customOrigin !== null && (
                                        <Button
                                            variant="ghost"
                                            disabled={busy}
                                            onClick={() => {
                                                run(
                                                    () =>
                                                        setOrigin.mutateAsync({
                                                            origin: null,
                                                        }),
                                                    'Origin cleared'
                                                )
                                            }}
                                        >
                                            Clear
                                        </Button>
                                    )}
                                </div>
                            </div>

                            <div>
                                <Label
                                    htmlFor="web-tunnel"
                                    className="text-muted-foreground text-xs"
                                >
                                    Dedicated tunnel
                                </Label>
                                {state.tunnel === null ? (
                                    <div className="mt-1.5 flex gap-2">
                                        <Input
                                            id="web-tunnel"
                                            placeholder="web.sebille.net"
                                            className="font-mono"
                                            value={tunnelHostname}
                                            onChange={(e) => {
                                                setTunnelHostname(
                                                    e.target.value
                                                )
                                            }}
                                        />
                                        <Button
                                            variant="outline"
                                            disabled={
                                                busy ||
                                                tunnelHostname.trim() === ''
                                            }
                                            onClick={() => {
                                                run(
                                                    () =>
                                                        enableTunnel.mutateAsync(
                                                            {
                                                                hostname:
                                                                    tunnelHostname.trim(),
                                                            }
                                                        ),
                                                    'Tunnel provisioned — app restarted with the new origin'
                                                )
                                            }}
                                        >
                                            {enableTunnel.isPending ? (
                                                <Loader2 className="size-4 animate-spin" />
                                            ) : (
                                                <Plug className="size-4" />
                                            )}
                                            <span className="ml-1.5">
                                                Provision
                                            </span>
                                        </Button>
                                    </div>
                                ) : (
                                    <div className="mt-1.5 flex items-center gap-2">
                                        <code className="border-border/60 bg-card/60 flex-1 truncate rounded-md border px-3 py-2 font-mono text-sm">
                                            {state.tunnel.hostname}
                                        </code>
                                        <Button
                                            variant={
                                                confirmRemoveTunnel
                                                    ? 'destructive'
                                                    : 'outline'
                                            }
                                            disabled={busy}
                                            onClick={() => {
                                                if (!confirmRemoveTunnel) {
                                                    setConfirmRemoveTunnel(true)
                                                    setTimeout(() => {
                                                        setConfirmRemoveTunnel(
                                                            false
                                                        )
                                                    }, 3000)
                                                    return
                                                }
                                                setConfirmRemoveTunnel(false)
                                                run(
                                                    () =>
                                                        disableTunnel.mutateAsync(
                                                            {}
                                                        ),
                                                    'Tunnel removed — app restarted'
                                                )
                                            }}
                                        >
                                            {disableTunnel.isPending ? (
                                                <Loader2 className="size-4 animate-spin" />
                                            ) : (
                                                <Trash2 className="size-4" />
                                            )}
                                            <span className="ml-1.5">
                                                {confirmRemoveTunnel
                                                    ? 'Click again to confirm'
                                                    : 'Remove tunnel'}
                                            </span>
                                        </Button>
                                    </div>
                                )}
                            </div>
                        </CardContent>
                    </Card>

                    {/* Controls */}
                    <Card>
                        <CardHeader className="pb-2">
                            <CardTitle className="flex items-center gap-2 text-sm">
                                <Power className="text-muted-foreground size-4" />{' '}
                                Controls
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="flex flex-wrap items-center gap-2 pt-1">
                            <Button
                                variant={enabled ? 'destructive' : 'default'}
                                disabled={busy || state.external}
                                onClick={() => {
                                    run(
                                        () => toggle.mutateAsync({}),
                                        enabled
                                            ? 'Managed web app disabled'
                                            : 'Managed web app enabled'
                                    )
                                }}
                            >
                                {toggle.isPending ? (
                                    <Loader2 className="size-4 animate-spin" />
                                ) : (
                                    <Power className="size-4" />
                                )}
                                <span className="ml-1.5">
                                    {enabled
                                        ? 'Disable managed web app'
                                        : 'Enable managed web app'}
                                </span>
                            </Button>
                            <Button
                                variant="outline"
                                disabled={busy || state.external}
                                onClick={() => {
                                    run(
                                        () => restart.mutateAsync({}),
                                        'Restart requested'
                                    )
                                }}
                            >
                                {restart.isPending ? (
                                    <Loader2 className="size-4 animate-spin" />
                                ) : (
                                    <RefreshCw className="size-4" />
                                )}
                                <span className="ml-1.5">
                                    Force restart container
                                </span>
                            </Button>
                            {state.external && (
                                <span className="text-status-pending text-xs">
                                    External mode — lifecycle belongs to the
                                    compose stack.
                                </span>
                            )}
                        </CardContent>
                    </Card>

                    {/* Footnote */}
                    <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
                        The ingress lanes and the public edge (Network → Ingress
                        &amp; edge) serve the API via Traefik — this console is
                        the web app&apos;s own surface.
                        <AuthDashboardNetworkIngress.Link className="text-primary inline-flex items-center gap-0.5 hover:underline">
                            Ingress &amp; edge{' '}
                            <ArrowUpRight className="size-3" />
                        </AuthDashboardNetworkIngress.Link>
                    </p>
                </>
            )}
        </ConsoleShell>
    )
}

function ManageWebAppPage() {
    const { data: session, isPending: sessionPending } = useSession()
    const isAdmin = useIsPlatformAdmin()

    if (sessionPending) {
        return (
            <ConsoleShell>
                <h1 className="sr-only">Managed Web App</h1>
                <Skeleton className="h-36 w-full" />
                <Skeleton className="h-44 w-full" />
                <Skeleton className="h-24 w-full" />
            </ConsoleShell>
        )
    }

    // The API refuses the mutations independently; this keeps a non-admin from
    // seeing controls that cannot work — and from reading the reach points.
    if (!isAdmin) {
        return (
            <ConsoleShell className="justify-center">
                <AdministratorsOnly signedIn={Boolean(session)} />
            </ConsoleShell>
        )
    }

    return <Console />
}

export { ManageWebAppPage as ManageWebAppView }
