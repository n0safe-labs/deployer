import type {
    ClusterNodeEvacuationSweep,
    FleetNode,
} from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The evacuation panel's vocabulary. The fleet service writes these reason codes; the panel
 * translates the known ones and leaves an unknown code visible, never silently dropping it.
 */

export type EvacuationSweep = ClusterNodeEvacuationSweep
export type EvacuationNode = EvacuationSweep['nodes'][number]
export type EvacuationAction = EvacuationSweep['actions'][number]
export type EvacuationSummary = EvacuationSweep['summary']

export const EVACUATION_ACTION_STATUS: Record<
    EvacuationAction['status'],
    { tone: Tone; word: string }
> = {
    evacuated: { tone: 'live', word: 'Evacuated' },
    planned: { tone: 'idle', word: 'Planned' },
    pending: { tone: 'motion', word: 'Pending' },
    failed: { tone: 'fault', word: 'Failed' },
    'not-evacuated': { tone: 'idle', word: 'Not evacuated' },
}

export const EVACUATION_NODE_HEALTH: Record<
    EvacuationNode['health'],
    { tone: Tone; word: string }
> = {
    healthy: { tone: 'live', word: 'Healthy' },
    unhealthy: { tone: 'fault', word: 'Unhealthy' },
    draining: { tone: 'motion', word: 'Draining' },
    paused: { tone: 'idle', word: 'Paused' },
}

export const EVACUATION_SUMMARY_ITEMS: readonly {
    key: keyof EvacuationSummary
    label: string
    tone: Tone
}[] = [
    { key: 'evacuated', label: 'Evacuated', tone: 'live' },
    { key: 'planned', label: 'Planned', tone: 'idle' },
    { key: 'pending', label: 'Pending', tone: 'motion' },
    { key: 'failed', label: 'Failed', tone: 'fault' },
    { key: 'notEvacuated', label: 'Not evacuated', tone: 'idle' },
]

const REASONS: Record<string, string> = {
    healthy: 'Healthy.',
    unhealthy: 'Unhealthy.',
    draining: 'Draining.',
    paused: 'Scheduling paused.',
    selected: 'Unhealthy past the grace period, with a healthy target node.',
    'grace-period': 'Unhealthy, still inside the grace period.',
    'no-target-node': 'No healthy node can take a replacement.',
    disabled: 'Automatic sweeps are disabled.',
    'sweep-in-progress': 'Another sweep is already running.',
    'not-a-swarm-manager': 'This engine is not a swarm manager.',
    'node-not-found': 'The selected node is not in the swarm.',
    'service-not-found':
        'The engine reported tasks for a service it no longer lists.',
    'already-running-elsewhere':
        'Replacement tasks are already running outside the bad node.',
    cooldown:
        'The service was evacuated recently; its cooldown is still active.',
    'dry-run': 'Dry run: the service is safe to move, but nothing changed.',
    'sweep-cap': 'The per-sweep action cap was reached.',
    'force-update-failed': 'The engine refused the service update.',
    'verification-failed':
        'Replacement verification could not complete before the timeout.',
    'replacement-running':
        'Replacement tasks are running outside the bad node.',
    'replacement-not-running':
        'Replacement tasks were not running before the verification timeout.',
    'global-service':
        'A global service runs one task per node by design; it cannot be moved off one node.',
    'managed-database':
        'Managed databases are stateful and stay on their node.',
    'stateful-volume':
        'The service mounts durable data; a replacement node would not have it.',
    'platform-service':
        'Platform services are supervised by the platform and are not moved by this reconciler.',
    'pinned-to-node': 'The service placement constrains it to this node.',
    'not-platform-managed':
        'Only platform-deployed workloads are auto-evacuated.',
}

/** A known code becomes a sentence; an unknown code stays visible unchanged. */
export function evacuationReason(reason: string | null): string | null {
    if (reason === null || reason === '') return null
    if (reason.startsWith('swarm-unavailable:')) {
        return `The swarm could not be read: ${reason.slice('swarm-unavailable:'.length).trim()}`
    }
    return REASONS[reason] ?? reason
}

export function evacuationSummarySentence(summary: EvacuationSummary): string {
    return [
        `${String(summary.evacuated)} evacuated`,
        `${String(summary.planned)} planned`,
        `${String(summary.pending)} pending`,
        `${String(summary.failed)} failed`,
        `${String(summary.notEvacuated)} not evacuated`,
    ].join(' · ')
}

/** Only nodes the swarm knows can be a manual target; the registry id is not an engine id. */
export function evacuationNodeOptions(
    nodes: readonly FleetNode[]
): readonly { value: string; label: string }[] {
    const seen = new Set<string>()
    const options: { value: string; label: string }[] = []
    for (const node of nodes) {
        if (
            node.revoked ||
            node.swarmNodeId === null ||
            seen.has(node.swarmNodeId)
        ) {
            continue
        }
        seen.add(node.swarmNodeId)
        options.push({ value: node.swarmNodeId, label: node.name })
    }
    return options
}
