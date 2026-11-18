'use client'

/**
 * Managed Web App console — the console for the SINGLE URL (`/manage/web-app`).
 *
 * Traefik routes this path to the web app when the managed web is enabled; when
 * it is stopped, the same URL falls back to the API HTML console (same data
 * model, same actions — see PlatformManagedWebService).
 *
 * The API's `state` read stays public so the URL can answer when the app is down,
 * but every action here stops, restarts or exposes the web app. Those are
 * platform-admin operations: the UI shows an honest "administrators only" state,
 * and the service refuses non-admins independently. The reach points are only
 * rendered (and only prefetched) for administrators.
 *
 * The frame is `PublicShell` — the app may be the broken thing, so this page
 * cannot mount the console shell (wave-3/32 §2). Structure is hairline sections,
 * never nested cards (wave-3/REWORK §1).
 */

import { ArrowUpRight, Globe, Plug, Power, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'


import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { EmptyState } from '@/components/dashboard/EmptyState'
import { PageError, PageLoading } from '@/components/dashboard/PageStates'
import { StatusDot, type StatusTone } from '@/components/dashboard/status'
import { PublicShell } from '@/components/public/PublicShell'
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
import { AuthDashboardNetwork } from '@/routes'

import { WEB_APPLIANCE } from './copy'

import type { ReactNode } from 'react'

/** `address` → the URL a browser can open. Loopback stays http, everything else https. */
function reachUrl(address: string): string {
    if (/^https?:\/\//.test(address)) return address
    const hostname = address.split(':')[0] ?? address
    return `${hostname.endsWith('.localhost') ? 'http' : 'https'}://${address}`
}

/** One reach point: lamp, mode, mono address, copy and open. */
function ReachPoint({
    mode,
    address,
    tone,
}: {
    mode: 'PLATFORM' | 'CUSTOM' | 'TUNNEL'
    address: string
    tone: StatusTone
}) {
    const [copied, setCopied] = useState(false)

    useEffect(() => {
        if (!copied) return
        const timer = window.setTimeout(() => {
            setCopied(false)
        }, 1500)
        return () => {
            window.clearTimeout(timer)
        }
    }, [copied])

    return (
        <li className="flex items-center gap-3 py-2">
            <StatusDot tone={tone} />
            <span className="text-muted-foreground w-20 shrink-0 font-mono text-xs tracking-wider">
                {mode}
            </span>
            <code className="min-w-0 flex-1 truncate font-mono text-sm">
                {address}
            </code>
            <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                    void navigator.clipboard
                        .writeText(address)
                        .then(() => {
                            setCopied(true)
                        })
                        .catch(() => {
                            setCopied(false)
                        })
                }}
            >
                {copied ? 'Copied' : 'Copy'}
            </Button>
            <a
                href={reachUrl(address)}
                target="_blank"
                rel="noreferrer"
                className="text-sm underline underline-offset-4"
            >
                Open
            </a>
        </li>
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
        <div className="flex items-center justify-between gap-4 py-1.5">
            <dt className="text-muted-foreground text-xs tracking-wider uppercase">
                {label}
            </dt>
            <dd className="flex items-center gap-2 text-sm">{children}</dd>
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

    const statusWord =
        state === undefined
            ? 'unknown'
            : state.external
              ? 'external'
              : !enabled
                ? 'disabled'
                : tone === 'pending'
                  ? 'converging'
                  : tone === 'danger'
                    ? 'unhealthy'
                    : 'enabled'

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
        <PublicShell
            {...WEB_APPLIANCE}
            width="report"
            actions={
                <span className="inline-flex items-center gap-2 text-sm">
                    <StatusDot tone={tone} />
                    {statusWord}
                </span>
            }
            footer={
                <span className="inline-flex flex-wrap items-center gap-1.5">
                    The ingress lanes and the public edge serve the API via
                    Traefik — this console is the web app&apos;s own surface.
                    <AuthDashboardNetwork.Link className="text-primary inline-flex items-center gap-0.5 hover:underline">
                        Ingress &amp; edge <ArrowUpRight className="size-3" />
                    </AuthDashboardNetwork.Link>
                </span>
            }
        >
            {isLoading && state === undefined ? (
                <PageLoading shape="detail" rows={3} />
            ) : null}

            {isError ? (
                <PageError
                    title="Console unreachable"
                    message={getErrorMessage(error)}
                    onRetry={() => {
                        void refetch()
                    }}
                />
            ) : null}

            {state === undefined ? null : (
                <>
                    <section aria-labelledby="runtime-heading" className="space-y-2">
                        <h2 id="runtime-heading" className="text-sm font-semibold">
                            Runtime status
                        </h2>
                        <dl className="divide-border/60 border-border/60 divide-y rounded-xl border px-3 text-sm">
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
                        </dl>
                    </section>

                    <section
                        aria-labelledby="surface-heading"
                        className="border-border/60 space-y-3 border-t pt-6"
                    >
                        <h2 id="surface-heading" className="text-sm font-semibold">
                            Public surface
                        </h2>
                        <p className="text-muted-foreground text-xs">
                            Every reach point enters the platform Traefik, which
                            routes it to this web container.
                        </p>
                        <ul className="divide-border/60 border-border/60 divide-y border-y">
                            <ReachPoint
                                mode="PLATFORM"
                                address={state.webHostname}
                                tone={enabled ? 'live' : 'neutral'}
                            />
                            {state.customOrigin !== null && (
                                <ReachPoint
                                    mode="CUSTOM"
                                    address={state.customOrigin}
                                    tone="neutral"
                                />
                            )}
                            {state.tunnel !== null && (
                                <ReachPoint
                                    mode="TUNNEL"
                                    address={state.tunnel.hostname}
                                    tone={enabled ? 'live' : 'neutral'}
                                />
                            )}
                        </ul>

                        <div className="space-y-1.5">
                            <label
                                htmlFor="web-origin"
                                className="text-muted-foreground text-xs"
                            >
                                Custom origin (domain / IP)
                            </label>
                            <div className="flex flex-wrap gap-2">
                                <Input
                                    id="web-origin"
                                    placeholder="web.example.com"
                                    className="font-mono"
                                    value={originInput}
                                    disabled={busy}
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
                                                        originInput.trim() === ''
                                                            ? null
                                                            : originInput.trim(),
                                                }),
                                            'Origin updated'
                                        )
                                    }}
                                >
                                    <Globe className="size-4" aria-hidden />
                                    {setOrigin.isPending ? 'Saving…' : 'Save'}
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

                        <div className="space-y-1.5">
                            <label
                                htmlFor="web-tunnel"
                                className="text-muted-foreground text-xs"
                            >
                                Dedicated tunnel
                            </label>
                            {state.tunnel === null ? (
                                <div className="flex flex-wrap gap-2">
                                    <Input
                                        id="web-tunnel"
                                        placeholder="web.example.com"
                                        className="font-mono"
                                        value={tunnelHostname}
                                        disabled={busy}
                                        onChange={(e) => {
                                            setTunnelHostname(e.target.value)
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
                                                    enableTunnel.mutateAsync({
                                                        hostname:
                                                            tunnelHostname.trim(),
                                                    }),
                                                'Tunnel provisioned — app restarted with the new origin'
                                            )
                                        }}
                                    >
                                        <Plug className="size-4" aria-hidden />
                                        {enableTunnel.isPending
                                            ? 'Provisioning…'
                                            : 'Provision'}
                                    </Button>
                                </div>
                            ) : (
                                <div className="flex flex-wrap items-center gap-2">
                                    <code className="border-border/60 flex-1 truncate rounded-md border px-3 py-2 font-mono text-sm">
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
                                                window.setTimeout(() => {
                                                    setConfirmRemoveTunnel(false)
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
                                        <Trash2 className="size-4" aria-hidden />
                                        {disableTunnel.isPending
                                            ? 'Removing…'
                                            : confirmRemoveTunnel
                                              ? 'Click again to confirm'
                                              : 'Remove tunnel'}
                                    </Button>
                                </div>
                            )}
                        </div>
                    </section>

                    <section
                        aria-labelledby="controls-heading"
                        className="border-border/60 space-y-3 border-t pt-6"
                    >
                        <h2 id="controls-heading" className="text-sm font-semibold">
                            Controls
                        </h2>
                        <div className="flex flex-wrap items-center gap-2">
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
                                <Power className="size-4" aria-hidden />
                                {enabled
                                    ? 'Disable managed web app'
                                    : 'Enable managed web app'}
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
                                <RefreshCw className="size-4" aria-hidden />
                                {restart.isPending
                                    ? 'Requesting…'
                                    : 'Force restart container'}
                            </Button>
                            {state.external && (
                                <span className="text-status-pending text-xs">
                                    External mode — lifecycle belongs to the
                                    compose stack.
                                </span>
                            )}
                        </div>
                    </section>
                </>
            )}
        </PublicShell>
    )
}

function ManageWebAppPage() {
    const { data: session, isPending: sessionPending } = useSession()
    const isAdmin = useIsPlatformAdmin()

    if (sessionPending) {
        return (
            <PublicShell {...WEB_APPLIANCE} width="report">
                <Skeleton className="h-36 w-full" />
                <Skeleton className="h-44 w-full" />
                <Skeleton className="h-24 w-full" />
            </PublicShell>
        )
    }

    // The API refuses the mutations independently; this keeps a non-admin from
    // seeing controls that cannot work — and from reading the reach points.
    if (!isAdmin) {
        return (
            <PublicShell {...WEB_APPLIANCE} width="report">
                <EmptyState
                    variant="denied"
                    title="Administrators only"
                    reason={
                        session
                            ? 'This console can stop, restart and expose the web app. Your account does not administer the platform.'
                            : 'This console can stop, restart and expose the web app. Sign in with a platform administrator account to continue.'
                    }
                    action={
                        session
                            ? {
                                  label: 'Back to the command center',
                                  href: '/dashboard',
                              }
                            : { label: 'Sign in', href: '/auth/signin' }
                    }
                />
            </PublicShell>
        )
    }

    return <Console />
}

export { ManageWebAppPage as ManageWebAppView }
