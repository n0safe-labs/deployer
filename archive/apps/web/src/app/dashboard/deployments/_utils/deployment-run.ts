/**
 * Reads of ONE deployment run.
 *
 * Every value here comes from the deployment DTO or from another DTO fetched by
 * id — never from a neighbouring row. The URL names the run; this module never
 * guesses one.
 */
import type { Deployment } from '@deployer/contracts-entities'
import type { DeploymentTriggerSource } from '@deployer/runtime-contracts/modules/deployment/crud'

import { formatDurationMs, formatPercent } from '@/lib/format'

import {
    deploymentDurationMs,
    isInProgress,
} from '../../projects/_utils/workload'

/** Only hosts whose commit URL shape is known — never a guessed self-hosted host. */
const CODE_HOSTS = new Set(['github.com', 'gitlab.com'])
const COMMIT_SHA = /^[0-9a-f]{7,40}$/i

function text(value: string | null | undefined): string | null {
    const trimmed = value?.trim()
    if (trimmed === undefined || trimmed === '') return null
    return trimmed
}

/**
 * The commit page for a recorded source, or `null` when the record cannot
 * produce a real URL: `https` only, `github.com`/`gitlab.com` only, a
 * repository path, and a valid SHA. Anything else stays plain text.
 */
export function commitUrl(source: Deployment['sourceConfig']): string | null {
    const repositoryUrl = text(source?.repositoryUrl)
    const sha = text(source?.commitSha)
    if (!repositoryUrl || !sha || !COMMIT_SHA.test(sha)) return null
    let url: URL
    try {
        url = new URL(repositoryUrl)
    } catch {
        return null
    }
    if (url.protocol !== 'https:') return null
    const host = url.hostname.toLowerCase()
    if (!CODE_HOSTS.has(host)) return null
    const repositoryPath = url.pathname.replace(/\.git$/, '').replace(/\/+$/, '')
    if (repositoryPath === '') return null
    return host === 'gitlab.com'
        ? `https://${host}${repositoryPath}/-/commit/${sha}`
        : `https://${host}${repositoryPath}/commit/${sha}`
}

export type DeployAgainPlan =
    | { ok: true; source: DeploymentTriggerSource }
    | { ok: false; reason: string }

/**
 * The trigger source that reproduces this run, or why it cannot be built.
 *
 * Complete means: a typed git source with its repository URL and a usable ref
 * (branch or SHA). An upload has no stored bundle and `git` has no trigger
 * variant, so both refuse instead of deploying something else.
 */
export function deployAgainSource(
    run: Pick<Deployment, 'sourceType' | 'sourceConfig'>
): DeployAgainPlan {
    const config = run.sourceConfig
    if (!config) return { ok: false, reason: 'This run recorded no source.' }
    if (run.sourceType === 'github' || run.sourceType === 'gitlab') {
        const repositoryUrl = text(config.repositoryUrl)
        if (!repositoryUrl)
            return {
                ok: false,
                reason: 'This run did not record its repository URL.',
            }
        const branch = text(config.branch)
        const commitSha = text(config.commitSha)
        const usableSha = commitSha !== null && COMMIT_SHA.test(commitSha)
        if (branch === null && !usableSha)
            return {
                ok: false,
                reason: 'This run recorded neither a branch nor a usable commit, so its source cannot be reconstructed.',
            }
        return {
            ok: true,
            source: {
                sourceType: run.sourceType,
                repositoryUrl,
                ...(branch === null ? {} : { branch }),
                ...(usableSha ? { commitSha: commitSha } : {}),
            },
        }
    }
    if (run.sourceType === 'upload')
        return {
            ok: false,
            reason: 'Uploaded bundles are not kept, so this source cannot be deployed again. Upload it again to deploy it.',
        }
    return {
        ok: false,
        reason: `A ${run.sourceType} run has no reproducible source in its record.`,
    }
}

export type TimelineState =
    | 'done'
    | 'active'
    | 'failed'
    | 'cancelled'
    | 'pending'

export interface TimelineStep {
    key: 'queued' | 'build' | 'deploy' | 'terminal'
    /** Static label; the terminal step renders the status badge instead. */
    label: string
    /** Recorded start, or `null` when the run never recorded one. */
    at: string | null
    /** Recorded end; `null` while the phase is still open. */
    end: string | null
    state: TimelineState
    detail: string | null
}

type TimelineInput = Pick<
    Deployment,
    | 'status'
    | 'createdAt'
    | 'buildStartedAt'
    | 'buildCompletedAt'
    | 'deployStartedAt'
    | 'deployCompletedAt'
    | 'errorMessage'
    | 'progress'
>

function phase(
    key: 'build' | 'deploy',
    label: string,
    start: string | null,
    end: string | null
): TimelineStep {
    return {
        key,
        label,
        at: start,
        end,
        state: end === null ? 'active' : 'done',
        detail: null,
    }
}

/**
 * The lifecycle a run actually recorded: queued, then a build and/or deploy
 * phase for each start timestamp that exists, then the terminal status. A run
 * that never started a phase has no step for it — no invented stages.
 */
export function deploymentTimeline(run: TimelineInput): TimelineStep[] {
    const steps: TimelineStep[] = [
        {
            key: 'queued',
            label: 'Queued',
            at: run.createdAt,
            end: null,
            state: 'done',
            detail: null,
        },
    ]
    if (run.buildStartedAt !== null)
        steps.push(
            phase('build', 'Build', run.buildStartedAt, run.buildCompletedAt)
        )
    if (run.deployStartedAt !== null)
        steps.push(
            phase('deploy', 'Deploy', run.deployStartedAt, run.deployCompletedAt)
        )

    const live = isInProgress(run.status)
    const percent = run.progress?.overallPercent
    steps.push({
        key: 'terminal',
        label: 'Outcome',
        // The last recorded timestamp is the honest end of the run.
        at: run.deployCompletedAt ?? run.buildCompletedAt ?? null,
        end: null,
        state: live
            ? 'active'
            : run.status === 'success'
              ? 'done'
              : run.status === 'cancelled'
                ? 'cancelled'
                : 'failed',
        detail:
            run.errorMessage ??
            (live && typeof percent === 'number'
                ? `${formatPercent(percent, { scale: 'percent' })} reported complete`
                : null),
    })
    return steps
}

export interface ComparisonRow {
    label: string
    current: string
    previous: string
    changed: boolean
}

function shortCommit(run: Pick<Deployment, 'sourceConfig'>): string | null {
    const sha = text(run.sourceConfig?.commitSha)
    return sha === null ? null : sha.slice(0, 8)
}

type TimingSource = Pick<
    Deployment,
    | 'createdAt'
    | 'buildStartedAt'
    | 'buildCompletedAt'
    | 'deployStartedAt'
    | 'deployCompletedAt'
>

/**
 * This run against the previous success, on fields both DTOs carry. `now` only
 * ages a still-running row; a finished duration ends at its own timestamp.
 */
export function compareRuns(
    current: Pick<Deployment, 'status' | 'sourceConfig' | 'containerImage'> &
        TimingSource,
    previous: Pick<Deployment, 'status' | 'sourceConfig' | 'containerImage'> &
        TimingSource,
    now: number
): ComparisonRow[] {
    const row = (label: string, a: string | null, b: string | null) => ({
        label,
        current: a ?? '—',
        previous: b ?? '—',
        changed: (a ?? '') !== (b ?? ''),
    })
    const duration = (run: TimingSource & Pick<Deployment, 'status'>) =>
        formatDurationMs(deploymentDurationMs(run, run.status, now))
    return [
        row('Commit', shortCommit(current), shortCommit(previous)),
        row(
            'Branch',
            text(current.sourceConfig?.branch),
            text(previous.sourceConfig?.branch)
        ),
        row('Image', text(current.containerImage), text(previous.containerImage)),
        row('Status', current.status, previous.status),
        row('Duration', duration(current), duration(previous)),
    ]
}
