'use client'

import {
    CircleCheck,
    CircleX,
    Pause,
    CircleHelp,
    TriangleAlert,
    Loader2,
    type LucideIcon,
} from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import { cn } from '@/lib/utils'

/**
 * Unified live-status system — the SINGLE source of truth for status
 * rendering across the operator console (services, containers, deployments,
 * streams, domains).
 *
 * Status vocabulary:
 *   live (emerald)      → healthy, running, connected, verified, synced
 *   pending (amber)     → degraded, queued, pending, warning
 *   danger (rose)       → failed, error, down, dead, unhealthy
 *   busy (sky, animate) → building, deploying, syncing, connecting
 *   neutral (muted)     → stopped, paused, inactive, unknown
 *
 * A11y rule — never color alone: `StatusBadge` always carries an icon + text
 * label. Use the ONE meaningful live region (`role="status"`) per page, not a
 * wall of competing announcements.
 */

export type StatusTone = 'live' | 'pending' | 'danger' | 'busy' | 'neutral'

/**
 * Tone → token class. These read the `--status-*` semantic tokens, so a given
 * tone is byte-identical everywhere it appears and adapts to the theme. Never
 * substitute a palette step (`emerald-500`, `amber-500`, …) here — that is how
 * "healthy" drifted into three different greens across the console.
 */
export const statusToneClasses: Record<StatusTone, string> = {
    live: 'bg-status-live',
    pending: 'bg-status-pending',
    danger: 'bg-status-danger',
    busy: 'bg-status-busy',
    neutral: 'bg-status-idle',
}

/**
 * Tone → text token class. Use for figures, labels and icons: a status tone is
 * never a solid fill behind text (that is the dot's job).
 */
export const statusTextClasses: Record<StatusTone, string> = {
    live: 'text-status-live',
    pending: 'text-status-pending',
    danger: 'text-status-danger',
    busy: 'text-status-busy',
    neutral: 'text-status-idle',
}

/** The badge variant a status resolves to — the canonical union for adapters. */
export type StatusBadgeVariant = StatusMeta['variant']

interface StatusMeta {
    variant:
        | 'success'
        | 'warning'
        | 'destructive'
        | 'info'
        | 'secondary'
        | 'outline'
        | 'default'
    tone: StatusTone
    icon: LucideIcon
    dotClass: string
    animate?: boolean
}

const SUCCESS: StatusMeta = {
    variant: 'success',
    tone: 'live',
    icon: CircleCheck,
    dotClass: 'bg-status-live',
}
const WARNING: StatusMeta = {
    variant: 'warning',
    tone: 'pending',
    icon: TriangleAlert,
    dotClass: 'bg-status-pending',
}
const DESTRUCTIVE: StatusMeta = {
    variant: 'destructive',
    tone: 'danger',
    icon: CircleX,
    dotClass: 'bg-status-danger',
}
const INFO: StatusMeta = {
    variant: 'info',
    tone: 'busy',
    icon: Loader2,
    dotClass: 'bg-status-busy',
    animate: true,
}
const NEUTRAL: StatusMeta = {
    variant: 'secondary',
    tone: 'neutral',
    icon: Pause,
    dotClass: 'bg-status-idle',
}
const UNKNOWN: StatusMeta = {
    variant: 'outline',
    tone: 'neutral',
    icon: CircleHelp,
    dotClass: 'bg-muted',
}

const STATUS_META: Record<string, StatusMeta> = {
    // success / live
    running: SUCCESS,
    healthy: SUCCESS,
    ready: SUCCESS,
    success: SUCCESS,
    active: SUCCESS,
    deployed: SUCCESS,
    live: SUCCESS,
    connected: SUCCESS,
    verified: SUCCESS,
    synced: SUCCESS,
    ok: SUCCESS,
    completed: SUCCESS,
    // warning / amber
    degraded: WARNING,
    'at-risk': WARNING,
    warning: WARNING,
    suspect: WARNING,
    queued: WARNING,
    pending: WARNING,
    starting: WARNING,
    restarting: WARNING,
    // destructive / rose
    error: DESTRUCTIVE,
    failed: DESTRUCTIVE,
    down: DESTRUCTIVE,
    dead: DESTRUCTIVE,
    unhealthy: DESTRUCTIVE,
    crashloop: DESTRUCTIVE,
    disconnected: DESTRUCTIVE,
    cancelled: DESTRUCTIVE,
    canceled: DESTRUCTIVE,
    // busy / sky (animated)
    building: INFO,
    deploying: INFO,
    syncing: INFO,
    initializing: INFO,
    connecting: INFO,
    // neutral
    stopped: NEUTRAL,
    paused: NEUTRAL,
    inactive: NEUTRAL,
    exited: NEUTRAL,
    created: NEUTRAL,
    idle: NEUTRAL,
}

export function statusMeta(status: string | null | undefined): StatusMeta {
    if (!status) return UNKNOWN
    return STATUS_META[status.toLowerCase()] ?? UNKNOWN
}

/**
 * Derive a tone from a raw status string (docker, service, deployment, stream).
 * Reads the one status table, so a dot and a badge can never disagree.
 */
export function statusToneFrom(status: string | null | undefined): StatusTone {
    return statusMeta(status).tone
}

/** Humanized label (sentence case, no underscores). */
export function statusLabel(status: string | null | undefined): string {
    if (!status) return 'Unknown'
    return status
        .toLowerCase()
        .replace(/[_-]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase())
}

/**
 * StatusDot — a compact status indicator. Accepts a raw status string
 * (tone auto-derived) or an explicit tone. `pulse` implies motion; honor
 * reduced motion. Icon-free — pair with a label when not decorative.
 */
export function StatusDot({
    status,
    tone,
    pulse = false,
    className,
    label,
}: {
    status?: string | null
    tone?: StatusTone
    pulse?: boolean
    className?: string
    label?: string
}) {
    const resolvedTone = tone ?? statusToneFrom(status)
    const animating = pulse || (status ? statusMeta(status).animate : false)
    return (
        <span
            className={cn('relative inline-flex size-2 shrink-0', className)}
            aria-hidden={label ? undefined : 'true'}
            role={label ? 'img' : undefined}
            aria-label={label}
        >
            <span
                className={cn(
                    'absolute inline-flex size-full rounded-full',
                    animating &&
                        resolvedTone !== 'neutral' &&
                        'animate-ping opacity-60 motion-reduce:animate-none',
                    statusToneClasses[resolvedTone]
                )}
            />
            <span
                className={cn(
                    'relative inline-flex size-2 rounded-full',
                    statusToneClasses[resolvedTone]
                )}
            />
        </span>
    )
}

/**
 * StatusBadge — the canonical status chip: dot + icon + label.
 * Never color alone (a11y). The single component for services, containers,
 * deployments, domains, and stream states across the console.
 */
export function StatusBadge({
    status,
    className,
    showDot = true,
    pulse,
    title,
    children,
}: {
    status: string | null | undefined
    className?: string
    showDot?: boolean
    pulse?: boolean
    /** Native tooltip explaining the evidence behind the status (e.g. "last seen 3 min ago"). */
    title?: string
    /** Optional custom label (defaults to the humanized status). */
    children?: React.ReactNode
}) {
    const meta = statusMeta(status)
    const Icon = meta.icon
    const animating = pulse === true || meta.animate
    return (
        <Badge
            variant={meta.variant}
            title={title}
            className={cn('gap-1 capitalize', className)}
        >
            {showDot ? <StatusDot status={status} pulse={animating} /> : null}
            <Icon aria-hidden
                className={cn(
                    'size-4',
                    meta.animate &&
                        !pulse &&
                        'animate-spin motion-reduce:animate-none'
                )}
            />
            {children ?? statusLabel(status)}
        </Badge>
    )
}
