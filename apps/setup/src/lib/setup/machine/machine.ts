import type { SetupInitializeInput } from '@deployer/contracts-entities'

import {
    accountProblems,
    isPostgresUrl,
    tokenProblem,
    type AccountValues,
} from '../core/validation'

/**
 * The wizard's state, as a pure reducer.
 *
 * Everything the operator has decided lives in one `Draft`; the only other state
 * is which step is showing. The reducer is the single place that moves between
 * steps, and it REFUSES to advance past a step whose required data is missing, so
 * no button state, keyboard shortcut or stray click can skip a field. The UI
 * disables its buttons from the same `stepProblem`, so what you see and what is
 * enforced cannot drift apart.
 */

export type Mode = 'local' | 'remote'
export type Policy = 'auto' | 'manager' | 'worker'
export type DatabaseMode = 'managed' | 'existing'
export type Dashboard = 'managed' | 'api-only'

/**
 * `server` is where a new platform's role, advertise address and dashboard are chosen (three small
 * decisions about THIS machine, on one screen); `join` is where a joining node pastes its token and
 * picks its role. Each used to be spread over two or three screens of one question each.
 */
export type StepId =
    'start' | 'server' | 'database' | 'account' | 'join' | 'review'

export interface Draft {
    mode: Mode | null
    /** The node's role in the cluster: founding (local) or joining (remote). */
    policy: Policy
    advertiseAddr: string
    database: { mode: DatabaseMode; url: string }
    dashboard: Dashboard
    account: AccountValues
    token: string
}

export interface State {
    draft: Draft
    step: StepId
}

export function emptyDraft(): Draft {
    return {
        mode: null,
        policy: 'auto',
        advertiseAddr: '',
        database: { mode: 'managed', url: '' },
        // Pre-selected because most operators want the dashboard; the choice is
        // still its own step, so it is explicit and never a hidden default.
        dashboard: 'managed',
        account: { username: '', email: '', password: '' },
        token: '',
    }
}

export function initialState(draft: Draft = emptyDraft()): State {
    return { draft, step: 'start' }
}

/** The steps of each path, in order. Before a path is chosen there is only `start`. */
export function stepsFor(mode: Mode | null): StepId[] {
    if (mode === 'local') {
        return ['start', 'server', 'database', 'account', 'review']
    }
    if (mode === 'remote') return ['start', 'join', 'review']
    return ['start']
}

export const STEP_LABEL: Record<StepId, string> = {
    start: 'Start',
    server: 'Server',
    database: 'Database',
    account: 'Admin',
    join: 'Join',
    review: 'Review',
}

/** Why the operator cannot leave this step yet, or `null` when they can. */
export function stepProblem(step: StepId, draft: Draft): string | null {
    switch (step) {
        case 'start':
            return draft.mode === null ? 'Pick how you want to start.' : null
        case 'database': {
            if (draft.database.mode !== 'existing') return null
            const url = draft.database.url.trim()
            if (url === '') {
                return 'Enter the connection string, or use the managed database.'
            }
            if (!isPostgresUrl(url)) {
                return 'The connection string must start with postgresql://'
            }
            return null
        }
        case 'account': {
            const problems = accountProblems(draft.account)
            return problems.length === 0
                ? null
                : `Still needed: ${problems.join(', ')}.`
        }
        case 'join': {
            if (draft.token.trim() === '') return 'Paste the join token.'
            return tokenProblem(draft.token) ?? null
        }
        default:
            return null
    }
}

/** Everything that still blocks an installation. Empty means it may start. */
export function startBlockers(draft: Draft): string[] {
    if (draft.mode === null) return ['a choice of how to start']
    const blockers: string[] = []
    if (draft.mode === 'local') {
        blockers.push(...accountProblems(draft.account))
        if (stepProblem('database', draft) !== null) {
            blockers.push('the database connection string')
        }
    } else if (stepProblem('join', draft) !== null) {
        blockers.push('the join token')
    }
    return blockers
}

export type Action =
    | { type: 'choose-mode'; mode: Mode }
    | { type: 'patch'; patch: Partial<Draft> }
    | { type: 'next' }
    | { type: 'back' }
    | { type: 'go'; step: StepId }
    | { type: 'reset'; draft?: Draft }

export function reduce(state: State, action: Action): State {
    switch (action.type) {
        case 'choose-mode': {
            if (state.draft.mode === action.mode) return state
            return {
                ...state,
                draft: {
                    ...state.draft,
                    mode: action.mode,
                    // Each path has its own sensible default role.
                    policy: action.mode === 'remote' ? 'worker' : 'auto',
                },
            }
        }
        case 'patch':
            return { ...state, draft: { ...state.draft, ...action.patch } }
        case 'next': {
            const steps = stepsFor(state.draft.mode)
            const index = steps.indexOf(state.step)
            if (index === -1 || index >= steps.length - 1) return state
            // The guard: a step with missing data does not advance.
            if (stepProblem(state.step, state.draft) !== null) return state
            const next = steps[index + 1]
            return next === undefined ? state : { ...state, step: next }
        }
        case 'back': {
            const steps = stepsFor(state.draft.mode)
            const index = steps.indexOf(state.step)
            const previous = steps[index - 1]
            return index <= 0 || previous === undefined
                ? state
                : { ...state, step: previous }
        }
        case 'go': {
            // Only backwards: the operator can revisit what they answered, never
            // jump past a step they have not completed.
            const steps = stepsFor(state.draft.mode)
            const from = steps.indexOf(state.step)
            const to = steps.indexOf(action.step)
            return to === -1 || to >= from
                ? state
                : { ...state, step: action.step }
        }
        case 'reset':
            return initialState(action.draft)
    }
}

/**
 * The trigger payload for the draft, or `null` while something is missing.
 * The wizard calls this right before it starts, so an incomplete draft can never
 * reach the server whatever the UI state was.
 */
export function buildTrigger(
    draft: Draft,
    serverUrl: string
): SetupInitializeInput | null {
    if (startBlockers(draft).length > 0) return null
    if (draft.mode === 'remote') {
        return {
            strategy: 'remote',
            token: draft.token.trim(),
            serverUrl,
            swarm: { policy: draft.policy, joinToken: null },
            managedWeb: draft.dashboard,
        }
    }
    return {
        strategy: 'local',
        name: draft.account.username.trim(),
        email: draft.account.email.trim(),
        password: draft.account.password,
        serverUrl,
        existingDatabaseUrl:
            draft.database.mode === 'existing'
                ? draft.database.url.trim()
                : undefined,
        // This path FOUNDS the cluster, so the selection is a founding one.
        swarm: {
            mode: 'create' as const,
            policy: draft.policy,
            advertiseAddr: draft.advertiseAddr.trim() || null,
            joinToken: null,
            joinAddrs: [] as string[],
        },
        managedWeb: draft.dashboard,
    }
}

/** The non-secret answers saved when an earlier attempt was refused or interrupted. */
export interface SavedDraft {
    strategy: Mode
    adminName?: string
    adminEmail?: string
    database?: { mode: DatabaseMode }
    cluster?: { policy: string; advertiseAddr: string | null }
    managedWeb?: Dashboard
}

const POLICIES: readonly Policy[] = ['auto', 'manager', 'worker']

/** A starting draft from what was saved. Passwords and tokens are never saved. */
export function draftFromSaved(saved: SavedDraft | null): Draft {
    const draft = emptyDraft()
    if (saved === null) return draft
    draft.mode = saved.strategy
    draft.policy = saved.strategy === 'remote' ? 'worker' : 'auto'
    const policy = saved.cluster?.policy
    if (
        policy !== undefined &&
        (POLICIES as readonly string[]).includes(policy)
    ) {
        draft.policy = policy as Policy
    }
    draft.advertiseAddr = saved.cluster?.advertiseAddr ?? ''
    draft.account.username = saved.adminName ?? ''
    draft.account.email = saved.adminEmail ?? ''
    if (saved.database !== undefined) {
        draft.database = { mode: saved.database.mode, url: '' }
    }
    if (saved.managedWeb !== undefined) draft.dashboard = saved.managedWeb
    return draft
}
