import { repoint } from '../plan'
import { accessWords, dataWords, envOf, summarizeResolved, violationsFor } from '../resolve'

import type {
    Access,
    DataStrategy,
    NamespaceBy,
    PreviewDeployment,
    PreviewGroup,
    PreviewState,
    PreviewStatus,
    Resolution,
    Resolved,
    Violation,
    Wiring,
    WiringHealth,
} from '../types'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * Pure helpers for the project's Previews screens: words, groupings and the small "draft" model
 * the repoint dialog and the bulk panel edit before it becomes a real `Resolution`.
 * Nothing here touches React or the store.
 */

/** Who a manual change is recorded as. There is no sign-in behind the sample yet. */
export const ACTOR = 'you'

// ── names ────────────────────────────────────────────────────────────────────

export function serviceName(state: PreviewState, serviceId: string): string {
    return state.services.find((service) => service.id === serviceId)?.name ?? serviceId
}

export function envName(state: PreviewState, environmentId: string): string {
    return envOf(state, environmentId)?.name ?? environmentId
}

export function groupOf(state: PreviewState, deployment: PreviewDeployment): PreviewGroup | undefined {
    return state.groups.find((group) => group.id === deployment.groupId)
}

/** "api, pull request 418" or "api, branch wip/spike". */
export function deploymentTitle(state: PreviewState, deployment: PreviewDeployment): string {
    const change = deployment.ref.prNumber === null ? `branch ${deployment.ref.branch}` : `pull request ${String(deployment.ref.prNumber)}`
    return `${serviceName(state, deployment.serviceId)}, ${change}`
}

export function hostOf(url: string | null): string | null {
    return url === null ? null : url.replace(/^https?:\/\//, '')
}

export const GROUP_BY_WORD: Record<PreviewGroup['by'], string> = {
    pr: 'Pull request',
    branch: 'Branch',
    label: 'Label',
    linked: 'Linked changes',
}

// ── status words ─────────────────────────────────────────────────────────────

export const STATUS_MARK: Record<PreviewStatus, { tone: Tone; word: string }> = {
    planned: { tone: 'idle', word: 'Planned' },
    'awaiting-approval': { tone: 'idle', word: 'Waiting for approval' },
    building: { tone: 'motion', word: 'Building' },
    live: { tone: 'live', word: 'Live' },
    sleeping: { tone: 'idle', word: 'Sleeping' },
    paused: { tone: 'idle', word: 'Paused' },
    degraded: { tone: 'fault', word: 'Degraded' },
    failed: { tone: 'fault', word: 'Failed' },
    destroying: { tone: 'motion', word: 'Being removed' },
}

export const HEALTH_MARK: Record<WiringHealth, { tone: Tone; word: string }> = {
    ok: { tone: 'live', word: 'Healthy' },
    degraded: { tone: 'idle', word: 'Reduced' },
    missing: { tone: 'fault', word: 'Unreachable' },
}

export const SEVERITY_MARK: Record<Violation['severity'], { tone: Tone; word: string }> = {
    danger: { tone: 'fault', word: 'Danger' },
    warn: { tone: 'idle', word: 'Warning' },
    info: { tone: 'idle', word: 'Note' },
}

/** Who chose a wiring, as a short label and, when there is one, the rule or person behind it. */
export function chosenByWords(wiring: Wiring): { label: string; detail: string | null } {
    const by = wiring.chosenBy
    switch (by.type) {
        case 'rule':
            return { label: 'Rule', detail: by.name }
        case 'default':
            return { label: 'Default', detail: 'No rule matched, so the service’s default applies.' }
        case 'manual':
            return { label: 'Manual', detail: `Set by ${by.by}.` }
        case 'fallback':
            return { label: 'Fallback', detail: by.from === 'peer' ? 'The preferred peer preview could not be used.' : `The ${by.from} choice could not be used.` }
    }
}

// ── what a wiring points at ──────────────────────────────────────────────────

export type TargetKind = 'baseline' | 'environment' | 'production' | 'peer' | 'own' | 'stub' | 'external' | 'denied'

export const TARGET_WORD: Record<TargetKind, string> = {
    baseline: 'Baseline instance',
    environment: 'Instance in another environment',
    production: 'Production instance',
    peer: 'Peer preview',
    own: 'Its own copy',
    stub: 'Stub',
    external: 'External address',
    denied: 'Refused',
}

export function targetKind(state: PreviewState, deployment: PreviewDeployment, resolved: Resolved): TargetKind {
    switch (resolved.kind) {
        case 'instance': {
            if (envOf(state, resolved.environmentId)?.kind === 'production') return 'production'
            return resolved.environmentId === deployment.baselineEnvironmentId ? 'baseline' : 'environment'
        }
        case 'preview':
            return 'peer'
        case 'own':
            return 'own'
        case 'stub':
            return 'stub'
        case 'external':
            return 'external'
        case 'denied':
            return 'denied'
    }
}

/** What a dependency is connected to, in words: "db in staging with its own schema". */
export function connectedTo(resolved: Resolved, state: PreviewState): string {
    switch (resolved.kind) {
        case 'instance':
            return `${summarizeResolved(resolved, state)} with ${accessWords(resolved.access, resolved.namespace)}`
        case 'own':
            return `its own copy, ${dataWords(resolved.data)}`
        default:
            return summarizeResolved(resolved, state)
    }
}

/** The wirings of a deployment in the order its service lists its dependencies. */
export function sortedWiring(state: PreviewState, deployment: PreviewDeployment): Wiring[] {
    const order = state.services.find((service) => service.id === deployment.serviceId)?.dependsOn ?? []
    const rank = (id: string): number => {
        const index = order.indexOf(id)
        return index === -1 ? order.length : index
    }
    return [...deployment.wiring].sort((a, b) => rank(a.dependencyId) - rank(b.dependencyId))
}

// ── groups ───────────────────────────────────────────────────────────────────

export interface GroupSummary {
    group: PreviewGroup
    deployments: PreviewDeployment[]
    author: string
    createdAt: string
    expiresAt: string | null
    worst: Violation['severity'] | null
    flagged: number
}

const RANK = { danger: 0, warn: 1, info: 2 } as const

/** One summary per change, newest first. Groups without a live deployment are not listed. */
export function summarizeGroups(state: PreviewState): GroupSummary[] {
    const out: GroupSummary[] = []
    for (const group of state.groups) {
        const deployments = state.deployments.filter((deployment) => deployment.groupId === group.id).sort((a, b) => serviceName(state, a.serviceId).localeCompare(serviceName(state, b.serviceId)))
        const first = deployments[0]
        if (!first) continue
        const violations = deployments.flatMap((deployment) => violationsFor(state, deployment)).filter((violation) => violation.severity !== 'info')
        let worst: Violation['severity'] | null = null
        for (const violation of violations) if (worst === null || RANK[violation.severity] < RANK[worst]) worst = violation.severity
        const expiries = deployments.map((deployment) => deployment.expiresAt).filter((value): value is string => value !== null)
        out.push({
            group,
            deployments,
            author: first.ref.author,
            createdAt: deployments.map((deployment) => deployment.createdAt).sort()[0] ?? first.createdAt,
            expiresAt: expiries.sort()[0] ?? null,
            worst,
            flagged: violations.length,
        })
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

// ── the draft the repoint dialog edits ───────────────────────────────────────

export type ChoiceKind = 'baseline' | 'environment' | 'peer' | 'own' | 'stub' | 'deny'

export const CHOICES: readonly { value: ChoiceKind; label: string; description: string }[] = [
    { value: 'baseline', label: 'The baseline environment', description: 'Follows the baseline if the preview is moved to another one.' },
    { value: 'environment', label: 'A specific environment', description: 'Always that environment, whatever the baseline.' },
    { value: 'peer', label: 'The preview of the same change', description: 'Falls back to the baseline, read only, when there is none.' },
    { value: 'own', label: 'Its own copy', description: 'A fresh copy made for this preview.' },
    { value: 'stub', label: 'A stub', description: 'A stand-in such as a mail catcher or a fake payment service.' },
    { value: 'deny', label: 'Nothing', description: 'The preview starts without it, or is blocked until you fix it.' },
]

export const NAMESPACE_WORD: Record<NamespaceBy, string> = {
    schema: 'A schema',
    database: 'A database',
    prefix: 'A key prefix',
    topic: 'A topic',
    'bucket-prefix': 'A bucket prefix',
    tenant: 'A tenant',
}

export const DATA_MODES: readonly { value: DataStrategy['mode']; label: string; description: string }[] = [
    { value: 'clone', label: 'A copy of the baseline', description: 'Copy-on-write when the engine supports it.' },
    { value: 'snapshot', label: 'A snapshot', description: 'Start from a named snapshot, such as a nightly anonymised export.' },
    { value: 'seed', label: 'Seed data', description: 'Start empty, migrate, then load fixtures.' },
    { value: 'empty', label: 'Empty', description: 'Start empty and run the migrations.' },
    { value: 'branch', label: 'A database branch', description: 'Instant, shares storage with the baseline.' },
]

export interface Draft {
    kind: ChoiceKind
    environmentId: string
    access: Access
    /** `auto` lets the dependency say how it partitions a shared instance. */
    namespace: NamespaceBy | 'auto'
    dataMode: DataStrategy['mode']
    anonymize: boolean
    copyOnWrite: boolean
    snapshot: string
    script: string
    stubId: string
    reason: string
}

export function emptyDraft(baselineId: string): Draft {
    return {
        kind: 'baseline',
        environmentId: baselineId,
        access: 'read-only',
        namespace: 'auto',
        dataMode: 'clone',
        anonymize: true,
        copyOnWrite: true,
        snapshot: '',
        script: '',
        stubId: '',
        reason: '',
    }
}

/** Start the dialog from what the dependency is connected to now. */
export function draftFrom(wiring: Wiring | undefined, baselineId: string): Draft {
    const draft = emptyDraft(baselineId)
    if (!wiring) return draft
    const resolved = wiring.resolved
    switch (resolved.kind) {
        case 'instance':
            return {
                ...draft,
                kind: resolved.environmentId === baselineId ? 'baseline' : 'environment',
                environmentId: resolved.environmentId,
                access: resolved.access,
                namespace: resolved.namespace ?? 'auto',
            }
        case 'preview':
            return { ...draft, kind: 'peer' }
        case 'own': {
            const data = resolved.data
            return {
                ...draft,
                kind: 'own',
                dataMode: data.mode,
                anonymize: data.mode === 'clone' ? data.anonymize : true,
                copyOnWrite: data.mode === 'clone' ? data.copyOnWrite : true,
                snapshot: data.mode === 'snapshot' ? data.snapshot : '',
                script: data.mode === 'seed' ? data.script : '',
            }
        }
        case 'stub':
            return { ...draft, kind: 'stub', stubId: resolved.stubId }
        case 'denied':
            return { ...draft, kind: 'deny', reason: resolved.reason }
        case 'external':
            return draft
    }
}

/** The one thing to fix before the draft can be used, or `undefined`. */
export function draftProblem(draft: Draft): string | undefined {
    switch (draft.kind) {
        case 'environment':
            return draft.environmentId === '' ? 'Choose an environment.' : undefined
        case 'stub':
            return draft.stubId.trim() === '' ? 'Enter the name of the stub.' : undefined
        case 'own':
            if (draft.dataMode === 'snapshot' && draft.snapshot.trim() === '') return 'Enter the name of the snapshot.'
            if (draft.dataMode === 'seed' && draft.script.trim() === '') return 'Enter the seed script.'
            return undefined
        default:
            return undefined
    }
}

function dataOf(draft: Draft): DataStrategy {
    switch (draft.dataMode) {
        case 'clone':
            return { mode: 'clone', copyOnWrite: draft.copyOnWrite, anonymize: draft.anonymize, maxSizeGb: null }
        case 'snapshot':
            return { mode: 'snapshot', snapshot: draft.snapshot.trim() }
        case 'seed':
            return { mode: 'seed', script: draft.script.trim() }
        case 'empty':
            return { mode: 'empty', migrate: true }
        case 'branch':
            return { mode: 'branch' }
    }
}

export function toResolution(draft: Draft): Resolution {
    const namespace = draft.access === 'namespaced' && draft.namespace !== 'auto' ? draft.namespace : null
    switch (draft.kind) {
        case 'baseline':
            return { kind: 'baseline', access: draft.access, namespace }
        case 'environment':
            return { kind: 'environment', environmentId: draft.environmentId, access: draft.access, namespace }
        case 'peer':
            return { kind: 'peer', fallback: { kind: 'baseline', access: 'read-only', namespace: null } }
        case 'own':
            return { kind: 'own', data: dataOf(draft) }
        case 'stub':
            return { kind: 'stub', stubId: draft.stubId.trim() }
        case 'deny':
            return { kind: 'deny', reason: draft.reason.trim() === '' ? 'Refused by hand.' : draft.reason.trim() }
    }
}

// ── what a repoint would do ──────────────────────────────────────────────────

export interface RepointOutcome {
    state: PreviewState
    before: Wiring | undefined
    after: Wiring | undefined
    /** Violations the preview would have after the change that it does not have now. */
    added: Violation[]
}

/** Runs `repoint` on a copy so the dialog can show the result before anything is applied. */
export function simulateRepoint(state: PreviewState, previewId: string, dependencyId: string, resolution: Resolution): RepointOutcome {
    const next = repoint(state, previewId, dependencyId, resolution, ACTOR)
    const before = state.deployments.find((deployment) => deployment.id === previewId)
    const after = next.deployments.find((deployment) => deployment.id === previewId)
    const known = new Set((before ? violationsFor(state, before) : []).map((violation) => violation.message))
    return {
        state: next,
        before: before?.wiring.find((wiring) => wiring.dependencyId === dependencyId),
        after: after?.wiring.find((wiring) => wiring.dependencyId === dependencyId),
        added: (after ? violationsFor(next, after) : []).filter((violation) => !known.has(violation.message)),
    }
}

// ── history derived from the deployment itself ───────────────────────────────

export interface HistoryEntry {
    at: string
    text: string
}

/** There is no event log yet, so this is what the deployment's own timestamps can say. */
export function deriveHistory(state: PreviewState, deployment: PreviewDeployment): HistoryEntry[] {
    const out: HistoryEntry[] = []
    const change = deployment.ref.prNumber === null ? `branch ${deployment.ref.branch}` : `pull request ${String(deployment.ref.prNumber)}`
    out.push({ at: deployment.createdAt, text: `Created for ${change} by ${deployment.ref.author}, cut from ${envName(state, deployment.baselineEnvironmentId)}.` })
    if (deployment.updatedAt !== deployment.createdAt) out.push({ at: deployment.updatedAt, text: `Updated to commit ${deployment.ref.commit.slice(0, 7)}.` })
    if (deployment.lastActivityAt !== deployment.createdAt && deployment.lastActivityAt !== deployment.updatedAt) out.push({ at: deployment.lastActivityAt, text: 'Last request received.' })
    if (deployment.expiresAt !== null) out.push({ at: deployment.expiresAt, text: 'Removed automatically when its time is up.' })
    return out.sort((a, b) => b.at.localeCompare(a.at))
}
