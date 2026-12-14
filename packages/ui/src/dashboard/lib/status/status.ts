import type { Tone } from '../types'

/**
 * The status model: how the dashboard says what state something is in.
 *
 * One table decides the word and the tone, so the Board, the Releases list and a service page
 * can never disagree about what "building" is called. Orange (`motion`) is reserved for work
 * that is actually in flight.
 *
 * Whether a run is still moving is NOT decided here: the BFF splits "rolling out" from
 * "just left" (`GET /board`), so every client agrees on it.
 */
export interface StatusModel {
    word: string
    tone: Tone
}

export const DEPLOYMENT_STATUS: Readonly<Record<string, StatusModel>> = {
    pending: { word: 'Waiting', tone: 'motion' },
    queued: { word: 'Queued', tone: 'motion' },
    building: { word: 'Building', tone: 'motion' },
    deploying: { word: 'Rolling out', tone: 'motion' },
    awaiting_approval: { word: 'Needs approval', tone: 'idle' },
    success: { word: 'Live', tone: 'live' },
    failed: { word: 'Failed', tone: 'fault' },
    cancelled: { word: 'Cancelled', tone: 'idle' },
}

const UNKNOWN: StatusModel = { word: 'Unknown', tone: 'idle' }

export function deploymentStatus(value: string): StatusModel {
    return DEPLOYMENT_STATUS[value] ?? UNKNOWN
}

/** Machine and service health, as reported by the fleet and health services. */
export const HEALTH_STATUS: Readonly<Record<string, StatusModel>> = {
    healthy: { word: 'Healthy', tone: 'live' },
    degraded: { word: 'Degraded', tone: 'fault' },
    unhealthy: { word: 'Unhealthy', tone: 'fault' },
    down: { word: 'Down', tone: 'fault' },
    draining: { word: 'Draining', tone: 'motion' },
    starting: { word: 'Starting', tone: 'motion' },
    stopped: { word: 'Stopped', tone: 'idle' },
    unknown: { word: 'Unknown', tone: 'idle' },
}

export function healthStatus(value: string): StatusModel {
    return HEALTH_STATUS[value] ?? UNKNOWN
}

/** The tone that wins when several things are summarised as one (worst first). */
const TONE_ORDER: readonly Tone[] = ['fault', 'motion', 'idle', 'live']

export function worstTone(tones: readonly Tone[]): Tone {
    for (const tone of TONE_ORDER) {
        if (tones.includes(tone)) return tone
    }
    return 'idle'
}
