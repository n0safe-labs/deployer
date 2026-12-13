import type { StartDevSessionResult } from './types'

/**
 * The one-time token reveal, as pure state transitions.
 *
 * The token from a `start` result lives ONLY in the panel's component state
 * (this shape, held by `useState`): never in a query, storage, URL or log.
 * Every transition here either installs a fresh reveal for the session it
 * belongs to, or clears it outright — dismiss, a different session arriving,
 * and the session going away all clear. Unmount drops the state with the
 * component; there is nothing to persist or clean up elsewhere.
 */
export interface TokenRevealState {
    token: string | null
    /** The session the token belongs to; null when nothing is revealed. */
    sessionId: string | null
    /** Session for which `start` answered `alreadyRunning` (no token reissue). */
    alreadyRunningSessionId: string | null
}

export function emptyRevealState(): TokenRevealState {
    return { token: null, sessionId: null, alreadyRunningSessionId: null }
}

/**
 * Install the reveal for a `start` result. A null token (already running)
 * stores no token — only the note that the original cannot be shown again.
 */
export function revealFromStartResult(
    result: Pick<StartDevSessionResult, 'session' | 'token' | 'alreadyRunning'>
): TokenRevealState {
    return {
        token: result.alreadyRunning ? null : result.token,
        sessionId: result.session.id,
        alreadyRunningSessionId: result.alreadyRunning
            ? result.session.id
            : null,
    }
}

/** Dismiss (or stop): forget the token and the note, unconditionally. */
export function clearReveal(_state?: TokenRevealState): TokenRevealState {
    void _state
    return emptyRevealState()
}

/**
 * The `current` read moved: if it now names a different session (or none),
 * the reveal belongs to a session that is no longer on screen — clear it.
 * The same session keeps its reveal.
 */
export function revealOnSessionChange(
    state: TokenRevealState,
    nextSessionId: string | null
): TokenRevealState {
    const belongsToCurrent =
        (state.sessionId === null || state.sessionId === nextSessionId) &&
        (state.alreadyRunningSessionId === null ||
            state.alreadyRunningSessionId === nextSessionId)
    // A live reveal with no session id yet is re-bound by the start result,
    // not by the read; only a mismatch against a known session clears.
    if (state.sessionId !== null && state.sessionId !== nextSessionId) {
        return emptyRevealState()
    }
    if (
        state.alreadyRunningSessionId !== null &&
        state.alreadyRunningSessionId !== nextSessionId
    ) {
        return emptyRevealState()
    }
    return belongsToCurrent ? state : state
}

/** The token to show, only while it still belongs to the session on screen. */
export function visibleRevealToken(
    state: TokenRevealState,
    currentSessionId: string | null
): string | null {
    if (state.token === null) return null
    return state.sessionId === currentSessionId ? state.token : null
}

/** The already-running note applies only to the session on screen. */
export function isAlreadyRunningReveal(
    state: TokenRevealState,
    currentSessionId: string | null
): boolean {
    return (
        state.alreadyRunningSessionId !== null &&
        state.alreadyRunningSessionId === currentSessionId
    )
}
