import type {
    NetworkDnsProvider,
    NetworkEdge,
    NetworkExposureRow,
    NetworkLane,
    NetworkLaneCheck,
    NetworkLaneRecord,
    NetworkTunnel,
} from '@deployer/bff-contracts'

/**
 * Words and tones for the Network screens, in one place so a thing is never called two names.
 * Every state is a word AND a tone (shape); `unknown` is an answer of its own and is never
 * folded into "off".
 */
type Tone = 'live' | 'motion' | 'fault' | 'idle'
export interface Mark {
    tone: Tone
    word: string
}

export const LANE_BLURB: Record<NetworkLane['key'], string> = {
    local: 'A listener on loopback on every node. Always on, and the one lane that cannot expose a node.',
    private:
        'A listener on each node’s mesh address, so the mesh reaches the stack over WireGuard. No public address, no inbound port.',
    public: 'The internet, carried by one edge provider for the whole stack.',
}

export function laneMark(
    lane: Pick<NetworkLane, 'state' | 'doorFault'>
): Mark {
    switch (lane.state) {
        case 'serving':
            return lane.doorFault === null
                ? { tone: 'live', word: 'Serving' }
                : { tone: 'fault', word: 'Serving, a door is down' }
        case 'off':
            return { tone: 'idle', word: 'Off' }
        case 'paused':
            return { tone: 'idle', word: 'Paused' }
        case 'notConfigured':
            return { tone: 'idle', word: 'Not configured' }
        case 'unverified':
            return { tone: 'idle', word: 'Not checked' }
    }
}

export function edgeMark(health: NetworkEdge['health']): Mark {
    switch (health) {
        case 'healthy':
            return { tone: 'live', word: 'Healthy' }
        case 'degraded':
            return { tone: 'fault', word: 'Degraded' }
        case 'down':
            return { tone: 'fault', word: 'Down' }
        case 'unknown':
            return { tone: 'idle', word: 'Not checked' }
    }
}

export function exposureMark(row: NetworkExposureRow): Mark {
    switch (row.answer) {
        case 'yes':
            return { tone: 'live', word: row.word }
        case 'paused':
            return { tone: 'idle', word: row.word }
        case 'no':
            return { tone: 'idle', word: row.word }
        case 'notChecked':
            return { tone: 'idle', word: 'Not checked' }
    }
}

export function probeMark(check: NetworkLaneCheck): Mark {
    switch (check.outcome) {
        case 'reachable':
            return { tone: 'live', word: 'Reachable' }
        case 'unreachable':
            return { tone: 'fault', word: 'Unreachable' }
        case 'notChecked':
            return { tone: 'idle', word: 'Not checked' }
    }
}

export function providerMark(status: NetworkDnsProvider['status']): Mark {
    switch (status) {
        case 'connected':
            return { tone: 'live', word: 'Connected' }
        case 'degraded':
            return { tone: 'fault', word: 'Token rejected' }
        case 'error':
            return { tone: 'fault', word: 'Error' }
        case 'inactive':
            return { tone: 'idle', word: 'Switched off' }
        case 'unknown':
            return { tone: 'idle', word: 'Not checked' }
    }
}

export function tunnelMark(status: NetworkTunnel['status']): Mark {
    switch (status) {
        case 'healthy':
            return { tone: 'live', word: 'Healthy' }
        case 'degraded':
            return { tone: 'fault', word: 'Degraded' }
        case 'down':
            return { tone: 'fault', word: 'Down' }
        case 'inactive':
            return { tone: 'idle', word: 'Inactive' }
        case 'unknown':
            return { tone: 'idle', word: 'Not checked' }
    }
}

export function recordMark(status: NetworkLaneRecord['status']): Mark {
    switch (status) {
        case 'synced':
            return { tone: 'live', word: 'In sync' }
        case 'manual':
            return { tone: 'idle', word: 'Create it yourself' }
        case 'error':
            return { tone: 'fault', word: 'Failed' }
    }
}

/** One line under a lane for its last probe. A probe that did not run says why. */
export function probeLine(check: NetworkLaneCheck | 'checking' | undefined): string {
    if (check === undefined) return 'Not checked'
    if (check === 'checking') return 'Checking'
    switch (check.outcome) {
        case 'reachable':
            return `Reachable, status ${String(check.statusCode ?? 'unknown')}, ${String(Math.round(check.latencyMs ?? 0))} ms`
        case 'unreachable':
            return check.detail === null
                ? 'Unreachable'
                : `Unreachable: ${check.detail}`
        case 'notChecked':
            return check.detail === null
                ? 'Not checked'
                : `Not checked: ${check.detail}`
    }
}
