/**
 * The command center's one state thesis (wave-3/12 §1, wave-4/02 §3).
 *
 * The band is a PROJECTION of the reads the page already makes, never a second
 * derivation: the level comes from the BFF attention severities and the
 * per-source `sections`, node/fleet facts come from the node read, and nothing
 * is re-derived from deployments, admissions or ingress. `platform-verdict.ts`
 * computed a parallel verdict from those three and printed counts the queue also
 * printed; it is deleted in favour of this file.
 *
 * Invariants pinned by `thesis.test.ts`:
 *   - an unread source can never read `healthy`;
 *   - the sentence never repeats a rendered queue row's title;
 *   - zero nodes is `first-run`, not `ACTION REQUIRED` over an empty queue.
 */

export const QUEUE_PREVIEW_LIMIT = 5

export type ThesisLevel =
    | 'loading'
    | 'first-run'
    | 'healthy'
    | 'attention'
    | 'critical'
    | 'unknown'

/** A read this page performs: pending, failed, or a value. */
export type ThesisRead<T> =
    | { readonly status: 'pending' }
    | { readonly status: 'error' }
    | { readonly status: 'ready'; readonly data: T }

/** Structurally compatible with `bff.attention`'s item — only what the level uses. */
export interface ThesisItem {
    readonly title: string
    readonly severity: 'blocking' | 'action'
    readonly seenAt: string | null
}

export interface ThesisSection {
    readonly name: string
    readonly ok: boolean
}

export interface ThesisAttention {
    readonly items: readonly ThesisItem[]
    readonly sections: readonly ThesisSection[]
}

export interface ThesisInput {
    readonly nodes: ThesisRead<readonly { readonly state: 'active' | 'down' }[]>
    readonly attention: ThesisRead<ThesisAttention>
}

export interface Thesis {
    readonly level: ThesisLevel
    /** The level word; the band uppercases it. */
    readonly word: string
    /** One aggregate sentence, ≤ 90 characters. */
    readonly sentence: string
    /** Sources that answered. */
    readonly read: readonly string[]
    /** Sources that did not; never rendered as "fine". */
    readonly notChecked: readonly string[]
    readonly blocking: number
    readonly waiting: number
    /** Rows that are new to this user (`seenAt === null`). */
    readonly newCount: number
}

const WORDS: Record<ThesisLevel, string> = {
    loading: 'Reading',
    'first-run': 'First run',
    healthy: 'Healthy',
    attention: 'Needs attention',
    critical: 'Action required',
    unknown: 'Unknown',
}

const plural = (count: number, one: string, many: string): string =>
    `${String(count)} ${count === 1 ? one : many}`

/** ≤ 90 characters, aggregate only: never a row title. */
function clampSentence(parts: readonly string[]): string {
    const sentence = parts.filter(Boolean).join(' · ')
    return sentence.length <= 90 ? sentence : `${sentence.slice(0, 87)}…`
}

function thesis(
    level: ThesisLevel,
    sentence: string,
    counts?: {
        blocking: number
        waiting: number
        newCount: number
        read: readonly string[]
        notChecked: readonly string[]
    }
): Thesis {
    return {
        level,
        word: WORDS[level],
        sentence,
        read: counts?.read ?? [],
        notChecked: counts?.notChecked ?? [],
        blocking: counts?.blocking ?? 0,
        waiting: counts?.waiting ?? 0,
        newCount: counts?.newCount ?? 0,
    }
}

export function deriveThesis(input: ThesisInput): Thesis {
    const { nodes, attention } = input

    if (nodes.status === 'error') {
        return thesis(
            'unknown',
            'The fleet could not be read. The level is unknown until it answers.',
            { blocking: 0, waiting: 0, newCount: 0, read: [], notChecked: ['nodes'] }
        )
    }
    if (nodes.status === 'pending') {
        return thesis('loading', 'Reading platform state…')
    }

    // Zero nodes is decidable from the node read alone: the queue is absent, not
    // pending, so the first-run band must not wait on a read it will not render.
    if (nodes.data.length === 0) {
        return thesis(
            'first-run',
            'No node has registered. Nothing can be scheduled yet.',
            { blocking: 0, waiting: 0, newCount: 0, read: [], notChecked: ['cluster', 'ingress'] }
        )
    }

    if (attention.status === 'error') {
        return thesis(
            'unknown',
            'The queue could not be read. The level is unknown until it answers.',
            { blocking: 0, waiting: 0, newCount: 0, read: [], notChecked: ['queue'] }
        )
    }
    if (attention.status !== 'ready') {
        return thesis('loading', 'Reading platform state…')
    }

    const sections = attention.data.sections
    const read = sections.filter((section) => section.ok).map((s) => s.name)
    const notChecked = sections
        .filter((section) => !section.ok)
        .map((section) => section.name)
    const items = attention.data.items
    const blocking = items.filter((item) => item.severity === 'blocking').length
    const waiting = items.filter((item) => item.severity === 'action').length
    const newCount = items.filter((item) => item.seenAt === null).length
    const counts = { blocking, waiting, newCount, read, notChecked }

    if (blocking > 0) {
        return thesis(
            'critical',
            clampSentence([
                `${String(blocking)} blocking`,
                waiting > 0 ? `${String(waiting)} waiting` : '',
            ]),
            counts
        )
    }

    if (waiting > 0 || notChecked.length > 0) {
        return thesis(
            'attention',
            clampSentence([
                waiting > 0 ? `${String(waiting)} waiting` : '',
                notChecked.length > 0
                    ? `${plural(notChecked.length, 'source', 'sources')} not checked`
                    : '',
            ]),
            counts
        )
    }

    return thesis('healthy', 'Nothing needs you.', counts)
}

// ─── First-run tick row ────────────────────────────────────────────────────

export interface SetupSignals {
    readonly gitConnected: boolean
    readonly projectCount: number
    readonly publicLaneConfigured: boolean
    readonly deploymentCount: number
}

export interface SetupStep {
    readonly id: 'git' | 'project' | 'lane' | 'deploy'
    readonly label: string
    readonly done: boolean
}

/**
 * The four ticks below the first-run band. Derived from resources, never from a
 * click: a step is done when the thing it names exists. `?setup=1` re-opens the
 * row on an installed platform, so the checklist never hides behind a
 * localStorage flag that a fresh browser does not have.
 */
export function deriveSetupSteps(signals: SetupSignals): readonly SetupStep[] {
    return [
        { id: 'git', label: 'Git host', done: signals.gitConnected },
        { id: 'project', label: 'project', done: signals.projectCount > 0 },
        {
            id: 'lane',
            label: 'public lane',
            done: signals.publicLaneConfigured,
        },
        {
            id: 'deploy',
            label: 'first deploy',
            done: signals.deploymentCount > 0,
        },
    ]
}
