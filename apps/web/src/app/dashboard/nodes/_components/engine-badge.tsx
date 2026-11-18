import { StatusBadge } from '@/components/dashboard'

import type { NodeEngineState } from '../_utils/node-engine-state'

const LABEL: Record<NodeEngineState, string> = {
    active: 'Active',
    drained: 'Drained',
    paused: 'Paused',
    down: 'Down',
    unknown: 'Unknown',
}

const HINT: Record<NodeEngineState, string> = {
    active: 'The Docker engine reports this node as active.',
    drained:
        'The Docker engine has drained this node: its tasks are moved off and no new tasks are scheduled here.',
    paused:
        'The Docker engine has paused this node: existing tasks stay, and no new tasks are scheduled here.',
    down: 'The Docker engine reports this node as down.',
    unknown:
        'No engine state has been reported for this node (it may not have joined the swarm yet).',
}

/**
 * Engine state as colour + text. Never reuse the registry `status` for health.
 *
 * `null` means the Swarm inventory could not be read at all: say so instead of
 * painting the per-node "unknown" ("may not have joined the swarm yet"), which
 * would state a fact the failed read cannot support.
 */
export function EngineBadge({ state }: { state: NodeEngineState | null }) {
    if (state === null) {
        return (
            <span
                className="text-muted-foreground text-xs"
                title="The Swarm inventory could not be loaded, so the engine state is unavailable right now."
            >
                Unavailable
            </span>
        )
    }
    const status =
        state === 'active'
            ? 'active'
            : state === 'drained'
              ? 'degraded'
              : state === 'paused'
                ? 'paused'
                : state === 'down'
                  ? 'down'
                  : 'unknown'
    return (
        <span title={HINT[state]}>
            <StatusBadge status={status}>{LABEL[state]}</StatusBadge>
        </span>
    )
}
