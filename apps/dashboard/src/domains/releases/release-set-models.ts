/**
 * The release-set screens, as pure functions.
 *
 * A release set is one instruction to put several services into one environment, one wave at
 * a time. The BFF decides the shape and the runtime decides the statuses; this module only
 * words what came back and answers the questions the screens ask: how far along the set is,
 * whether it can be rolled back, what each wave contains, and what a rollback did.
 *
 * No React, no fetch: the spec next to this file exercises the wording and the counts.
 */
import type {
    ReleaseSetListInput,
    ReleaseSetMember,
    ReleaseSetProgress,
    ReleaseSetRollbackResult,
    ReleaseSetStatus,
    ReleaseSetWave,
} from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

import { ReleasesReleaseId } from '@/routes'

/**
 * The set's own status. A member can be live while the set is partial or failed, so the set
 * needs words of its own.
 */
export const RELEASE_SET_STATUS: Record<
    ReleaseSetStatus,
    { word: string; tone: Tone }
> = {
    queued: { word: 'Queued', tone: 'motion' },
    running: { word: 'Running', tone: 'motion' },
    succeeded: { word: 'Succeeded', tone: 'live' },
    failed: { word: 'Failed', tone: 'fault' },
    partial: { word: 'Partly succeeded', tone: 'fault' },
    cancelled: { word: 'Cancelled', tone: 'idle' },
}

export function releaseSetStatusLabel(status: ReleaseSetStatus): string {
    return RELEASE_SET_STATUS[status].word
}

export function releaseSetStatusTone(status: ReleaseSetStatus): Tone {
    return RELEASE_SET_STATUS[status].tone
}

/**
 * A member is a release, so it reads with the same words the deployment ledger uses. Kept
 * local so this module stays free of the component package at runtime.
 */
export const RELEASE_SET_MEMBER_STATUS: Record<
    ReleaseSetMember['status'],
    { word: string; tone: Tone }
> = {
    pending: { word: 'Waiting', tone: 'motion' },
    awaiting_approval: { word: 'Needs approval', tone: 'idle' },
    queued: { word: 'Queued', tone: 'motion' },
    building: { word: 'Building', tone: 'motion' },
    deploying: { word: 'Rolling out', tone: 'motion' },
    success: { word: 'Live', tone: 'live' },
    failed: { word: 'Failed', tone: 'fault' },
    cancelled: { word: 'Cancelled', tone: 'idle' },
}

/**
 * Count the set's members the way the screen reads them.
 *
 * The BFF sends a `progress` block too, but both lists come from the same waves; counting the
 * rows the page renders keeps the bar and the wave plan from disagreeing. A cancelled member
 * is counted as failed: it did not release.
 */
export function releaseSetProgress(set: {
    waves: readonly ReleaseSetWave[]
}): ReleaseSetProgress {
    const progress: ReleaseSetProgress = {
        total: 0,
        pending: 0,
        running: 0,
        succeeded: 0,
        failed: 0,
    }
    for (const wave of set.waves) {
        for (const member of wave.members) {
            progress.total += 1
            switch (member.status) {
                case 'success':
                    progress.succeeded += 1
                    break
                case 'failed':
                case 'cancelled':
                    progress.failed += 1
                    break
                case 'building':
                case 'deploying':
                    progress.running += 1
                    break
                default:
                    progress.pending += 1
            }
        }
    }
    return progress
}

/** Successful members as a percentage of the set, rounded for the determinate bar. */
export function releaseSetPercent(progress: ReleaseSetProgress): number {
    if (progress.total === 0) return 0
    return Math.round((progress.succeeded / progress.total) * 100)
}

/** "2 of 5 services live · 1 running · 2 failed": the same counts the bar shows. */
export function releaseSetProgressSentence(
    progress: ReleaseSetProgress
): string {
    const services = progress.total === 1 ? 'service' : 'services'
    const parts = [
        `${String(progress.succeeded)} of ${String(progress.total)} ${services} live`,
    ]
    if (progress.running > 0) parts.push(`${String(progress.running)} running`)
    if (progress.pending > 0) parts.push(`${String(progress.pending)} waiting`)
    if (progress.failed > 0) parts.push(`${String(progress.failed)} failed`)
    return parts.join(' · ')
}

/** One service in a wave, as a row of the plan. */
export interface ReleaseSetMemberRow {
    serviceId: string
    /** The service's name, or "Service <id>" when the name could not be read. */
    label: string
    status: ReleaseSetMember['status']
    word: string
    tone: Tone
    deploymentId: string | null
    deploymentHref: string | null
    error: string | null
}

export interface ReleaseSetWaveRow {
    index: number
    /** "Wave 1": the index is zero-based, the sentence is for people. */
    title: string
    members: ReleaseSetMemberRow[]
}

function memberLabel(
    member: Pick<ReleaseSetMember, 'serviceId' | 'serviceName'>
): string {
    const name = member.serviceName?.trim() ?? ''
    return name === '' ? `Service ${member.serviceId.slice(0, 8)}` : name
}

/** The wave plan, oldest wave first, with every member's word and link resolved. */
export function waveRows(set: {
    waves: readonly ReleaseSetWave[]
}): ReleaseSetWaveRow[] {
    return [...set.waves]
        .sort((a, b) => a.index - b.index)
        .map((wave) => ({
            index: wave.index,
            title: `Wave ${String(wave.index + 1)}`,
            members: wave.members.map((member) => {
                const status = RELEASE_SET_MEMBER_STATUS[member.status]
                const error = member.error?.trim() ?? ''
                return {
                    serviceId: member.serviceId,
                    label: memberLabel(member),
                    status: member.status,
                    word: status.word,
                    tone: status.tone,
                    deploymentId: member.deploymentId,
                    deploymentHref:
                        member.deploymentId === null
                            ? null
                            : ReleasesReleaseId({
                                  releaseId: member.deploymentId,
                              }),
                    error: error === '' ? null : error,
                }
            }),
        }))
}

/**
 * Whether the set offers a rollback: at least one member succeeded, and the set is not still
 * deciding what to do. Rolling back a running set would race the work it is undoing.
 */
export function releaseSetCanRollback(set: {
    status: ReleaseSetStatus
    waves: readonly ReleaseSetWave[]
}): boolean {
    if (set.status === 'queued' || set.status === 'running') return false
    return set.waves.some((wave) =>
        wave.members.some((member) => member.status === 'success')
    )
}

export type RollbackDeploymentStatus =
    'queued' | 'awaiting_approval' | 'running' | 'succeeded' | 'failed'

export interface ReleaseSetRollbackLine {
    serviceId: string
    label: string
    /** The rollback deployment's state; null when the runtime did not report one. */
    status: RollbackDeploymentStatus | null
    /** The state in the console's words ("Queued", "Rollback started", …). */
    stateWord: string
    /** A sentence for the result list, e.g. "Service 3f9c2ab1 was rolled back to …". */
    sentence: string
    /** The failure's reason; null for a line that rolled back. */
    reason: string | null
}

export interface ReleaseSetRollbackOutcome {
    status: ReleaseSetRollbackResult['status'] | 'in_progress'
    word: string
    tone: Tone
    /** One sentence over both lists: "2 services were rolled back; 1 failed." */
    headline: string
    rolledBack: ReleaseSetRollbackLine[]
    failed: ReleaseSetRollbackLine[]
}

const ROLLBACK_STATUS: Record<
    ReleaseSetRollbackResult['status'] | 'in_progress',
    { word: string; tone: Tone }
> = {
    in_progress: { word: 'Rollback started', tone: 'motion' },
    succeeded: { word: 'Rolled back', tone: 'live' },
    partial: { word: 'Partly rolled back', tone: 'fault' },
    failed: { word: 'Rollback failed', tone: 'fault' },
}

const ROLLBACK_DEPLOYMENT_WORD: Record<RollbackDeploymentStatus, string> = {
    queued: 'Queued',
    awaiting_approval: 'Needs approval',
    running: 'Running',
    succeeded: 'Rolled back',
    failed: 'Rollback failed',
}

function isTerminalRollback(status: RollbackDeploymentStatus | null): boolean {
    return status === 'succeeded' || status === 'failed'
}

function rollbackLabel(serviceId: string): string {
    return `Service ${serviceId.slice(0, 8)}`
}

function rollbackHeadline(
    rolledBack: readonly ReleaseSetRollbackLine[],
    failed: number,
    inProgress: boolean
): string {
    const completed = rolledBack.filter((entry) =>
        isTerminalRollback(entry.status)
    ).length
    const started = rolledBack.length - completed
    const parts: string[] = []
    if (completed > 0) {
        parts.push(
            completed === 1
                ? '1 service was rolled back'
                : `${String(completed)} services were rolled back`
        )
    }
    if (started > 0) {
        parts.push(
            started === 1
                ? '1 rollback started and is still running'
                : `${String(started)} rollbacks started and are still running`
        )
    }
    if (parts.length === 0 && !inProgress)
        parts.push('No service was rolled back')
    if (failed > 0)
        parts.push(failed === 1 ? '1 failed' : `${String(failed)} failed`)
    return `${parts.join('; ')}.`
}

/**
 * Split a rollback's answer into the services that were restored/started and the ones that
 * were not. The runtime is the authority on a deployment's state: when it does not report
 * one, the console says "rollback started" and never claims the restore completed. Only a
 * terminal `succeeded` state is worded as "was rolled back".
 */
export function rollbackOutcome(
    result: ReleaseSetRollbackResult
): ReleaseSetRollbackOutcome {
    const failedRollbacks = result.rolledBack.filter(
        (entry) => entry.status === 'failed'
    )
    const recovered = result.rolledBack.filter(
        (entry) => entry.status !== 'failed'
    )
    const inProgress =
        result.status === 'in_progress' ||
        recovered.some((entry) => !isTerminalRollback(entry.status ?? null))
    const rolledBack = recovered.map((entry) => {
        const label = rollbackLabel(entry.serviceId)
        const status = entry.status ?? null
        const target = entry.targetId.slice(0, 8)
        const release = entry.releaseId.slice(0, 8)
        const statusWord =
            status === null ? null : ROLLBACK_DEPLOYMENT_WORD[status]
        const sentence =
            status === 'succeeded'
                ? `${label} was rolled back to deployment ${target} (rollback deployment ${release}).`
                : status === null
                  ? `${label}: rollback started (release ${release}); the runtime has not reported completion yet.`
                  : status === 'awaiting_approval'
                    ? `${label}: rollback started (release ${release}) and needs approval.`
                    : `${label}: rollback started (release ${release}) and is ${statusWord?.toLowerCase() ?? 'in progress'}.`
        return {
            serviceId: entry.serviceId,
            label,
            status,
            stateWord:
                status === null ? 'Started' : ROLLBACK_DEPLOYMENT_WORD[status],
            reason: null,
            sentence,
        }
    })
    const failed = [
        ...result.failed.map((entry) => {
            const label = rollbackLabel(entry.serviceId)
            return {
                serviceId: entry.serviceId,
                label,
                status: 'failed' as const,
                stateWord: 'Not restored',
                reason: entry.reason,
                sentence: `${label} was not rolled back: ${entry.reason}`,
            }
        }),
        ...failedRollbacks.map((entry) => {
            const label = rollbackLabel(entry.serviceId)
            const release = entry.releaseId.slice(0, 8)
            return {
                serviceId: entry.serviceId,
                label,
                status: 'failed' as const,
                stateWord: 'Rollback failed',
                reason: `rollback deployment ${release} failed`,
                sentence: `${label}: rollback deployment ${release} failed; the service was not restored.`,
            }
        }),
    ]
    const reported = inProgress ? 'in_progress' : result.status
    const verdict = ROLLBACK_STATUS[reported]
    return {
        status: reported,
        word: verdict.word,
        tone: verdict.tone,
        headline: rollbackHeadline(rolledBack, failed.length, inProgress),
        rolledBack,
        failed,
    }
}

/** The URL's list state, as the release-set list page keeps it. */
export interface ReleaseSetListState {
    env: string
    service: string
    limit: number
    offset: number
}

/** URL state to the procedure's query: defaults and "all" are left out. */
export function releaseSetListInput(
    state: ReleaseSetListState
): ReleaseSetListInput {
    const service = state.service.trim()
    return {
        limit: state.limit,
        offset: state.offset,
        ...(state.env === '' || state.env === 'all'
            ? {}
            : { environment: state.env }),
        ...(service === '' ? {} : { serviceId: service }),
    }
}

export type ReleaseSetUnreadSource = 'runtime' | 'services' | 'projects'

/** What a not-checked source is called in a sentence, never a code. */
export const RELEASE_SET_UNREAD_WORDS: Record<ReleaseSetUnreadSource, string> =
    {
        runtime: 'the deployment runtime',
        services: 'service names',
        projects: 'project names',
    }

export function releaseSetUnread(
    sources: readonly ReleaseSetUnreadSource[]
): string[] {
    return sources.map((source) => RELEASE_SET_UNREAD_WORDS[source])
}
