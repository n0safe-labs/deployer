import type {
    RetentionArchiveStatus,
    RetentionPolicy,
    RetentionPolicyInput,
    RetentionRun,
} from '@deployer/bff-contracts/modules/retention/retention'
import type { Tone } from '@deployer/ui/dashboard'

import { copy } from './copy'

export interface StatusWord {
    readonly word: string
    readonly tone: Tone
}

export const RUN_STATUS: Record<RetentionRun['status'], StatusWord> = {
    running: { word: copy.runStatus.running, tone: 'motion' },
    succeeded: { word: copy.runStatus.succeeded, tone: 'live' },
    partial: { word: copy.runStatus.partial, tone: 'fault' },
    failed: { word: copy.runStatus.failed, tone: 'fault' },
    refused: { word: copy.runStatus.refused, tone: 'fault' },
}

export const POLICY_STATUS: Record<'enabled' | 'disabled', StatusWord> = {
    enabled: { word: copy.policyStatus.enabled, tone: 'live' },
    disabled: { word: copy.policyStatus.disabled, tone: 'idle' },
}

export type PolicyScopeKind =
    'organization' | 'project' | 'service' | 'service_project'

export function policyScopeKind(
    policy: Pick<RetentionPolicy, 'projectId' | 'serviceId'>
): PolicyScopeKind {
    if (policy.serviceId !== null && policy.projectId !== null) {
        return 'service_project'
    }
    if (policy.serviceId !== null) return 'service'
    if (policy.projectId !== null) return 'project'
    return 'organization'
}

export function policyScopeLabel(
    policy: Pick<RetentionPolicy, 'projectId' | 'serviceId'>
): string {
    const kind = policyScopeKind(policy)
    if (kind === 'service_project') {
        return copy.scope.serviceInProject(
            policy.serviceId ?? '',
            policy.projectId ?? ''
        )
    }
    if (kind === 'service') {
        return copy.scope.service(policy.serviceId ?? '')
    }
    if (kind === 'project') {
        return copy.scope.project(policy.projectId ?? '')
    }
    return copy.scope.organization
}

export function policyStatusModel(
    policy: Pick<RetentionPolicy, 'enabled'>
): StatusWord {
    return policy.enabled ? POLICY_STATUS.enabled : POLICY_STATUS.disabled
}

export function policyLimitsSummary(
    policy: Pick<RetentionPolicy, 'retentionDays' | 'maxBytes' | 'maxEntries'>
): string {
    const parts: string[] = []
    if (policy.retentionDays !== null) {
        parts.push(copy.limits.days(policy.retentionDays))
    }
    if (policy.maxBytes !== null) {
        parts.push(copy.limits.bytes(policy.maxBytes))
    }
    if (policy.maxEntries !== null) {
        parts.push(copy.limits.entries(policy.maxEntries))
    }
    return parts.length === 0 ? copy.common.none : copy.limits.joined(parts)
}

export function runModeLabel(
    run: Pick<RetentionRun, 'dryRun' | 'trigger'>
): string {
    return run.dryRun || run.trigger === 'dry_run'
        ? copy.runMode.dryRun
        : copy.runMode.run
}

export function runTriggerLabel(run: Pick<RetentionRun, 'trigger'>): string {
    if (run.trigger === 'dry_run') return copy.runMode.dryRun
    if (run.trigger === 'scheduled') return copy.runMode.scheduled
    return copy.runMode.manual
}

export function runStatusModel(run: RetentionRun): StatusWord & {
    readonly detail: string | null
} {
    const base = RUN_STATUS[run.status]
    if (run.refusalCode === 'retention_archive_unavailable') {
        return {
            ...base,
            detail: copy.dependency.archiveUnavailable(
                run.dependency ?? 'runtime-log-archive-sink'
            ),
        }
    }
    if (run.status === 'failed' || run.status === 'refused') {
        return {
            ...base,
            detail: run.error ?? copy.errors.unknown,
        }
    }
    return { ...base, detail: null }
}

export function runCountsSummary(run: RetentionRun): string {
    return copy.limits.joined([
        copy.counts.eligible(run.eligible),
        copy.counts.eligibleBytes(run.eligibleBytes),
        copy.counts.deleted(run.deleted),
        copy.counts.archived(run.archived),
        copy.counts.batches(run.batches),
    ])
}

export function runCheckpointLabel(run: RetentionRun): string {
    if (run.checkpoint === null) return copy.runs.noCheckpoint
    return copy.runs.checkpointSaved(run.checkpoint.cursorOccurredAt)
}

export function archiveStatusModel(
    status: RetentionArchiveStatus
): StatusWord & {
    readonly detail: string
    readonly manualPath: string
} {
    return status.available
        ? {
              word: copy.status.archiveAvailable,
              tone: 'live',
              detail: status.detail,
              manualPath: status.manualPath,
          }
        : {
              word: copy.status.archiveUnavailable,
              tone: 'fault',
              detail: copy.dependency.archiveUnavailable(status.dependency),
              manualPath: copy.status.archiveManualPath(status.manualPath),
          }
}

export interface RunTimelineItem {
    readonly id: string
    readonly startedAt: string
    readonly finishedAt: string | null
    readonly mode: string
    readonly status: StatusWord
    readonly detail: string | null
    readonly counts: string
}

export function lastRunTimeline(
    runs: readonly RetentionRun[]
): readonly RunTimelineItem[] {
    return runs
        .slice()
        .sort((left, right) => {
            const byStarted =
                new Date(right.startedAt).getTime() -
                new Date(left.startedAt).getTime()
            if (byStarted !== 0) return byStarted
            return right.id.localeCompare(left.id)
        })
        .map((run) => {
            const status = runStatusModel(run)
            return {
                id: run.id,
                startedAt: run.startedAt,
                finishedAt: run.finishedAt,
                mode: runModeLabel(run),
                status: { word: status.word, tone: status.tone },
                detail: status.detail,
                counts: runCountsSummary(run),
            }
        })
}

export interface RetentionPolicyForm {
    readonly name: string
    readonly projectId: string
    readonly serviceId: string
    readonly retentionDays: string
    readonly maxBytes: string
    readonly maxEntries: string
    readonly enabled: boolean
    readonly archiveBeforeDelete: boolean
}

export function emptyRetentionPolicyForm(): RetentionPolicyForm {
    return {
        name: '',
        projectId: '',
        serviceId: '',
        retentionDays: '',
        maxBytes: '',
        maxEntries: '',
        enabled: true,
        archiveBeforeDelete: false,
    }
}

function parseOptionalLimit(
    raw: string
):
    | { readonly ok: true; readonly value: number | null }
    | { readonly ok: false } {
    const trimmed = raw.trim()
    if (trimmed === '') return { ok: true, value: null }
    if (!/^\d+$/.test(trimmed)) return { ok: false }
    const value = Number(trimmed)
    if (!Number.isSafeInteger(value) || value < 1) return { ok: false }
    return { ok: true, value }
}

export function policyFormToInput(
    form: RetentionPolicyForm
):
    | { readonly ok: true; readonly input: RetentionPolicyInput }
    | { readonly ok: false; readonly error: string } {
    const days = parseOptionalLimit(form.retentionDays)
    const bytes = parseOptionalLimit(form.maxBytes)
    const entries = parseOptionalLimit(form.maxEntries)
    if (!days.ok || !bytes.ok || !entries.ok) {
        return { ok: false, error: copy.policies.form.numberInvalid }
    }
    if (days.value === null && bytes.value === null && entries.value === null) {
        return { ok: false, error: copy.policies.form.invalidLimits }
    }
    const projectId = form.projectId.trim()
    const serviceId = form.serviceId.trim()
    const name = form.name.trim()
    return {
        ok: true,
        input: {
            ...(projectId === '' ? {} : { projectId }),
            ...(serviceId === '' ? {} : { serviceId }),
            ...(name === '' ? {} : { name }),
            enabled: form.enabled,
            retentionDays: days.value,
            maxBytes: bytes.value,
            maxEntries: entries.value,
            archiveBeforeDelete: form.archiveBeforeDelete,
        },
    }
}

export function classifyRetentionError(error: unknown): {
    readonly title: string
    readonly detail: string
} {
    const code =
        typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { readonly code?: unknown }).code)
            : ''
    if (code === 'CONFLICT') {
        return {
            title: copy.errors.refused,
            detail: copy.errors.conflict,
        }
    }
    if (code === 'FAILED_DEPENDENCY') {
        return {
            title: copy.errors.refused,
            detail: copy.errors.dependencyMissing,
        }
    }
    if (code === 'NOT_FOUND') {
        return {
            title: copy.errors.refused,
            detail: copy.errors.notFound,
        }
    }
    if (code === 'BAD_REQUEST') {
        return {
            title: copy.errors.refused,
            detail: copy.errors.validation,
        }
    }
    return { title: copy.errors.refused, detail: copy.errors.unknown }
}
