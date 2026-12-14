/**
 * What the setup page shows, decided in one place from three facts:
 *
 *   - `configured`  : the node already has a platform (server, node_config)
 *   - `phase`       : the live phase of an installation (server, /setup/health)
 *   - `triggeredHere`: THIS tab started the run
 *
 * It exists because those facts used to be read in several places, and the page
 * could show the wizard over a finished install, or let a second operator start
 * over a run that was already going.
 */

export type PhaseName =
    | 'awaiting'
    | 'collecting'
    | 'clustering'
    | 'launching'
    | 'provisioning'
    | 'handover'
    | 'ready'
    | 'failed'

export interface PhaseSnapshot {
    phase: PhaseName
    detail: string
    apiUp: boolean
    apiReady: boolean
}

const IN_FLIGHT: ReadonlySet<PhaseName> = new Set<PhaseName>([
    'clustering',
    'launching',
    'provisioning',
    'handover',
])

export function isInFlight(phase: PhaseName | undefined): boolean {
    return phase !== undefined && IN_FLIGHT.has(phase)
}

export type Surface = 'loading' | 'wizard' | 'running' | 'done'

export interface SurfaceInput {
    /** `undefined` until the server has answered. */
    configured: boolean | undefined
    /** `undefined` when the phase could not be read (yet, or at all). */
    phase: PhaseName | undefined
    /** Whether the phase read has settled, successfully or not. */
    phaseSettled: boolean
    triggeredHere: boolean
}

export function deriveSurface(input: SurfaceInput): Surface {
    // A run this tab started stays on the progress view until the operator
    // leaves it: that view owns the sign-in and the hand-off, and flipping to a
    // bare "done" page the moment the server records completion would skip them.
    if (input.triggeredHere) return 'running'
    if (input.configured === undefined || !input.phaseSettled) return 'loading'
    if (input.configured) return 'done'
    // Someone else is installing: watch, never start a second one.
    if (isInFlight(input.phase)) return 'running'
    return 'wizard'
}

/**
 * Whether the "this tab started a run" flag is a LEFTOVER the server no longer knows about.
 *
 * The flag lives in `sessionStorage`, so it survives a reload, which is wanted mid-install, but
 * also survives the node being wiped and set up again: the tab then opens on the progress view of a
 * run that does not exist while the server says it is waiting for the first answers. A flag is
 * stale when it was RESTORED (this page did not start the run), the node is not configured, and the
 * server is idle (`awaiting` or `collecting`): a real run has left those phases within moments of
 * the trigger being accepted. A configured node keeps the flag, because the progress view owns the
 * sign-in and the hand-off.
 */
export function isStaleStartedHere(input: {
    triggeredHere: boolean
    /** This page lifetime pressed Start (or retry), so the idle phase is just not updated yet. */
    startedThisPage: boolean
    configured: boolean | undefined
    phase: PhaseName | undefined
    phaseSettled: boolean
}): boolean {
    if (!input.triggeredHere || input.startedThisPage) return false
    if (input.configured === undefined || !input.phaseSettled) return false
    if (input.configured) return false
    return input.phase === 'awaiting' || input.phase === 'collecting'
}

/** The reason the last attempt stopped, when this tab did not cause it. */
export function previousFailure(
    snapshot: PhaseSnapshot | undefined,
    triggeredHere: boolean
): string | null {
    if (triggeredHere || snapshot?.phase !== 'failed') return null
    return snapshot.detail.trim() === ''
        ? 'The previous setup attempt failed.'
        : snapshot.detail
}

/**
 * Read the phase out of `/setup/health`.
 *
 * The endpoint answers 200 when the gate is open and 503 when it is not, and both
 * bodies carry the same indicator detail under `details.setup` (Terminus puts it
 * in `info`/`error` as well). Either way the phase is in there.
 */
export function parsePhase(body: unknown): PhaseSnapshot | null {
    if (typeof body !== 'object' || body === null) return null
    const record = body as Record<string, unknown>
    for (const key of ['details', 'info', 'error']) {
        const group = record[key]
        if (typeof group !== 'object' || group === null) continue
        const setup = (group as Record<string, unknown>).setup
        if (typeof setup !== 'object' || setup === null) continue
        const candidate = setup as Record<string, unknown>
        const phase = candidate.phase
        if (typeof phase !== 'string' || !isPhaseName(phase)) continue
        return {
            phase,
            detail:
                typeof candidate.detail === 'string' ? candidate.detail : '',
            apiUp: candidate.apiUp === true,
            apiReady: candidate.apiReady === true,
        }
    }
    return null
}

const PHASES: readonly PhaseName[] = [
    'awaiting',
    'collecting',
    'clustering',
    'launching',
    'provisioning',
    'handover',
    'ready',
    'failed',
]

function isPhaseName(value: string): value is PhaseName {
    return (PHASES as readonly string[]).includes(value)
}

/** What a refused trigger means for the page. */
export type TriggerFailure = 'complete' | 'running' | 'claim' | 'other'

export function classifyTriggerFailure(error: unknown): TriggerFailure {
    const record =
        typeof error === 'object' && error !== null
            ? (error as { code?: unknown; message?: unknown; status?: unknown })
            : {}
    const code = typeof record.code === 'string' ? record.code : ''
    const message = typeof record.message === 'string' ? record.message : ''
    if (code === 'FORBIDDEN' || record.status === 403) return 'claim'
    if (code === 'CONFLICT' || record.status === 409) {
        return /already running/i.test(message) ? 'running' : 'complete'
    }
    return 'other'
}
