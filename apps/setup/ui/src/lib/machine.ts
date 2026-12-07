import type { SetupUpdateInput } from '@/transport/session-channel'

import {
    accountProblems,
    isPostgresUrl,
    tokenProblem,
    type AccountValues,
} from './validation'

/**
 * The wizard's state, as a pure reducer.
 *
 * Everything the operator has decided lives in one `Draft`; the only other
 * state is which step is showing. The reducer is the single place that moves
 * between steps, and it refuses to advance past a step whose required data is
 * missing. The UI disables its buttons from the same `stepProblem`.
 */

export type Mode = 'local' | 'remote'
export type Policy = 'auto' | 'manager' | 'worker'
export type DatabaseMode = 'managed' | 'existing'
export type Dashboard = 'managed' | 'api-only'

export type StepId =
    'start' | 'server' | 'database' | 'account' | 'join' | 'review'

export interface Draft {
    mode: Mode | null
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

/** The non-secret patch the engine persists for this draft. */
export function draftToPatch(
    draft: Draft,
    serverUrl: string
): SetupUpdateInput['patch'] {
    const patch: SetupUpdateInput['patch'] = {
        serverUrl,
    }
    if (draft.mode === null) return patch
    patch.strategy = draft.mode
    patch.swarm = {
        policy: draft.policy,
        advertiseAddr: draft.advertiseAddr.trim() || null,
    }
    if (draft.mode === 'local') {
        patch.admin = {
            name: draft.account.username.trim(),
            email: draft.account.email.trim(),
        }
        patch.database = { mode: draft.database.mode }
        patch.managedWeb = draft.dashboard
    } else {
        // A joining node must not spawn a second cluster-wide dashboard.
        patch.managedWeb = 'api-only'
    }
    return patch
}

/**
 * Secrets the engine must receive. The UI never puts them in `patch`, a log, a
 * snapshot or sessionStorage. The current inner contract offers `cli-prompt`
 * locally and a sealed X25519 value on the hosted path; the local CLI prompts
 * for these fields on the operator's terminal.
 */
export function secretsForDraft(
    draft: Draft
): NonNullable<SetupUpdateInput['secrets']> {
    const secrets: NonNullable<SetupUpdateInput['secrets']> = []
    if (draft.mode === 'local') {
        secrets.push({ algorithm: 'cli-prompt', field: 'admin.password' })
        if (draft.database.mode === 'existing') {
            secrets.push({ algorithm: 'cli-prompt', field: 'database.url' })
        }
    }
    if (draft.mode === 'remote') {
        secrets.push({ algorithm: 'cli-prompt', field: 'join.token' })
    }
    return secrets
}
