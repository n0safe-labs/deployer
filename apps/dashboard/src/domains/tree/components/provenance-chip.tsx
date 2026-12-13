import { ArrowUpLeft, Circle, Lock, Minus } from 'lucide-react'

import { cn } from '@deployer/ui/dashboard'

import { groupById, pathOfNode } from '../core/path'

import type { Resolved } from '../settings-previews/settings'
import type { SettingValue, TreeState } from '../core/types'

/** A value as a person reads it. */
export function formatValue(value: SettingValue | null | undefined): string {
    if (value === null || value === undefined) return 'Not set'
    if (typeof value === 'boolean') return value ? 'On' : 'Off'
    if (Array.isArray(value))
        return value.length === 0 ? 'None' : value.join(', ')
    if (typeof value === 'object') {
        const entries = Object.entries(value)
        return entries.length === 0
            ? 'None'
            : entries.map(([name, text]) => `${name}=${text}`).join(', ')
    }
    return String(value)
}

/**
 * Where an effective value comes from, as a compact chip: a filled dot for "set here", an arrow
 * up and left with the group name for "inherited", a lock for "locked by". Icon and words, never
 * colour alone.
 */
export function ProvenanceChip({
    state,
    nodeId,
    resolved,
}: {
    state: TreeState
    nodeId: string
    resolved: Resolved | null
}) {
    let text: string
    let kind: 'none' | 'here' | 'inherited' | 'locked' = 'here'
    if (resolved === null) {
        text = 'Not set anywhere'
        kind = 'none'
    } else if (resolved.locked && resolved.enforcedBy !== null) {
        text = `Locked by ${groupById(state, resolved.enforcedBy)?.name ?? pathOfNode(state, resolved.enforcedBy)}`
        kind = 'locked'
    } else if (resolved.fromNodeId === nodeId) {
        text = 'Set here'
    } else {
        const from =
            groupById(state, resolved.fromNodeId)?.name ??
            (pathOfNode(state, resolved.fromNodeId) || 'a group above')
        text = `From ${from}`
        kind = 'inherited'
    }
    return (
        <span
            className={cn(
                'inline-flex h-6 max-w-full items-center gap-1.5 rounded-md border px-2 text-xs',
                kind === 'here' &&
                    'border-live/40 bg-live-soft text-foreground font-medium',
                kind === 'locked' &&
                    'border-foreground/40 bg-muted text-foreground font-medium',
                (kind === 'inherited' || kind === 'none') &&
                    'border-border text-muted-foreground'
            )}
        >
            {kind === 'here' ? (
                <Circle
                    aria-hidden
                    className="text-live size-2 shrink-0 fill-current"
                />
            ) : null}
            {kind === 'inherited' ? (
                <ArrowUpLeft aria-hidden className="size-3.5 shrink-0" />
            ) : null}
            {kind === 'locked' ? (
                <Lock aria-hidden className="size-3.5 shrink-0" />
            ) : null}
            {kind === 'none' ? (
                <Minus aria-hidden className="size-3.5 shrink-0" />
            ) : null}
            <span className="truncate">{text}</span>
        </span>
    )
}
