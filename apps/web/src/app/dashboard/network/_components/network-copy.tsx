'use client'

import { Globe, Lock, Waypoints, type LucideIcon } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import { enabledLanes } from '@deployer/contracts-entities'
import type {
    EdgeHealth,
    IngressState,
    MeshDoorView,
} from '@deployer/fleet-contracts/modules/reachability/index'

import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import { cn } from '@/lib/utils'

/**
 * Words and small badges every Network page shares, so the same thing is never
 * called two names on two pages.
 */

export type LaneKey = 'local' | 'private' | 'public'

/** What each lane binds and what it costs. Least → most exposed, like the API's `INGRESS_LANES`. */
export const LANE_COPY: Record<
    LaneKey,
    { label: string; icon: LucideIcon; blurb: string }
> = {
    local: {
        label: 'Local',
        icon: Lock,
        blurb: 'A listener on loopback on every node. Always on — the one lane that cannot expose the machine.',
    },
    private: {
        label: 'Private',
        icon: Waypoints,
        blurb: 'A listener on each node’s mesh address, so members reach the stack over WireGuard.',
    },
    public: {
        label: 'Public',
        icon: Globe,
        blurb: 'The internet, carried by ONE edge provider for the whole stack.',
    },
}

/** A lane's serving state. `unknown` is an answer, not a missing one — it is never folded into "off". */
export type LaneState = 'serving' | 'paused' | 'unknown'

export const LANE_STATE_LABEL: Record<LaneState, string> = {
    serving: 'Serving',
    paused: 'Paused',
    unknown: 'Not checked',
}

/**
 * Is this lane serving? The ONE derivation, for every reader on the page.
 *
 * `enabledLanes`/`publicLaneServing` decide it, never `domains[lane] !== null`:
 * the API keeps `domains.public` while the lane is paused, so a hostname proves
 * the lane is configured, not that it serves. When the lanes say "serving" but
 * the edge block the API reports next to it is missing or disagrees, the answer
 * is `unknown` — a row must not claim "on" without evidence.
 */
export function deriveLaneState(
    ingress: Pick<IngressState, 'lanes' | 'edge'>,
    lane: LaneKey
): LaneState {
    if (lane === 'local') return 'serving'
    if (!enabledLanes(ingress.lanes).includes(lane)) return 'paused'
    if (lane === 'private') return 'serving'
    const edge = ingress.edge.active
    return edge?.serving ? 'serving' : 'unknown'
}

/** True for a public lane that was never configured — a different row than `paused`. */
export function laneNeverConfigured(
    lanes: IngressState['lanes'],
    lane: LaneKey
): boolean {
    return lane === 'public' && lanes.public === null
}

/** A configured public lane that is not serving: the lane exists and says `enabled: false`. */
export function publicLanePaused(lanes: IngressState['lanes']): boolean {
    return lanes.public?.enabled === false
}

/** A lane row's state dot + word. `unknown` reads "Not checked" — never `No`. */
export function LaneStateWord({
    state,
    label,
}: {
    state: LaneState
    label?: string
}) {
    return (
        <span
            className="inline-flex items-center gap-1.5 text-sm"
            data-lane-state={state}
        >
            <span
                aria-hidden="true"
                className={cn(
                    'size-2 rounded-full',
                    state === 'serving'
                        ? 'bg-status-live'
                        : state === 'paused'
                          ? 'bg-status-pending'
                          : 'bg-status-idle'
                )}
            />
            {label ?? LANE_STATE_LABEL[state]}
        </span>
    )
}

/** The last reachability result for a lane. Absent = never probed. */
export type LaneProbe =
    | { state: 'checking' }
    | { state: 'reachable'; statusCode: number | null; latencyMs: number }
    | { state: 'unreachable'; error: string | null }
    | { state: 'unchecked'; reason: string }

/**
 * One line of evidence under a lane. A check that could not run reads "Not
 * checked — <reason>": `unknown`, never `No`.
 */
export function laneProbeLabel(probe: LaneProbe | undefined): string {
    if (probe === undefined) return 'Not checked'
    switch (probe.state) {
        case 'checking':
            return 'Checking…'
        case 'reachable':
            return `${String(probe.statusCode ?? 'reachable')} · ${String(Math.round(probe.latencyMs))} ms`
        case 'unreachable':
            return probe.error === null
                ? 'Unreachable'
                : `Unreachable — ${probe.error}`
        case 'unchecked':
            return `Not checked — ${probe.reason}`
    }
}

/** The edge's health as a status chip. The chip never prints the provider's slug. */
export function EdgeHealthBadge({ health }: { health: EdgeHealth }) {
    return <Status model="edge" value={health} />
}

type LinkPath = IngressState['mesh']['members'][number]['link']['path']

const LINK_COPY: Record<
    LinkPath,
    {
        label: string
        variant: 'success-subtle' | 'warning-subtle' | 'info-subtle' | 'neutral'
        hint: string
    }
> = {
    self: {
        label: 'this node',
        variant: 'neutral',
        hint: 'The node answering this page.',
    },
    direct: {
        label: 'direct',
        variant: 'success-subtle',
        hint: 'A WireGuard handshake is fresh — traffic flows peer to peer.',
    },
    trying: {
        label: 'connecting',
        variant: 'info-subtle',
        hint: 'Trying candidate endpoints (LAN, declared, STUN) one after another.',
    },
    relay: {
        label: 'relayed',
        variant: 'warning-subtle',
        hint: 'No direct path; traffic would go through another member.',
    },
    passive: {
        label: 'waiting',
        variant: 'neutral',
        hint: 'This peer must dial us (it is behind NAT and so are we, or it has no endpoint yet).',
    },
}

export function LinkPathBadge({ path }: { path: LinkPath }) {
    const copy = LINK_COPY[path]
    return (
        <Badge variant={copy.variant} title={copy.hint}>
            {copy.label}
        </Badge>
    )
}

/** A monospace value chip for addresses, ids and hostnames. */
export function Mono({ children }: { children: string }) {
    return (
        <code className="bg-muted rounded px-1.5 py-0.5 font-mono text-xs">
            {children}
        </code>
    )
}

/**
 * The doors the node serving this page reports for a lane. Doors are facts, not
 * derivations: a lane can be enabled while its door is `absent`, and that is the
 * difference between "on" and "on (door missing)".
 */
export function laneDoors(
    doors: readonly MeshDoorView[],
    lane: LaneKey
): MeshDoorView[] {
    if (lane === 'public') return []
    return doors.filter(
        (door) => door.lane === lane || (lane === 'private' && door.lane === 'lan')
    )
}

const DOOR_STATE_WORD: Record<MeshDoorView['state'], string> = {
    running: 'running',
    absent: 'absent',
    failed: 'failed',
}

/** One door as `address:port running`. */
export function doorLabel(door: MeshDoorView): string {
    return `${door.bindAddress}:${String(door.port)} ${DOOR_STATE_WORD[door.state]}`
}

/** One relative-time renderer for this area, kept as a thin alias — the Nodes tables use it. */
export function Age({
    at,
    className,
}: {
    at?: string | null
    className?: string
}) {
    return <Time iso={at} className={className} />
}
