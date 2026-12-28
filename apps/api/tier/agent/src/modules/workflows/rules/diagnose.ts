import { redactText } from '@/core/sanitization/sanitize'

/**
 * Deterministic deployment diagnosis.
 *
 * Pure: it reads only the deployment record and the bounded log tail it is
 * handed. No collaborators, no clock, no writes, no mutation of its inputs.
 */

export type DiagnosableDeployment = {
    readonly status: string
    readonly errorMessage?: string | null
}

export type DiagnosableLog = {
    readonly level: string
    readonly message: string
    readonly phase?: string | null
    readonly step?: string | null
}

export type DiagnoseDeploymentRuleInput = {
    readonly deployment: DiagnosableDeployment
    readonly logs: readonly DiagnosableLog[]
    readonly hasMore?: boolean
}

export type DiagnosisFinding = {
    readonly severity: 'info' | 'warning' | 'error'
    readonly title: string
    readonly evidence: string
    readonly nextAction: string
}

export type DiagnosisResult = {
    readonly findings: DiagnosisFinding[]
    readonly logLines: number
    readonly truncated: boolean
    readonly note: string | null
}

const MAX_LOG_FINDINGS = 10
const MAX_EVIDENCE_LENGTH = 400
const ERROR_LOG_PATTERN = /error|failed|exception/i

const INFO_STATUS_NOTES: Readonly<Record<string, string>> = {
    cancelled:
        'Deployment was cancelled; no failure signals were detected in the inspected logs.',
    building:
        'Deployment is still building; no failure signals were detected in the inspected logs.',
    queued: 'Deployment is queued; no failure signals were detected in the inspected logs.',
    success:
        'Deployment succeeded; no failure signals were detected in the inspected logs.',
    deploying:
        'Deployment is in progress; no failure signals were detected in the inspected logs.',
    pending:
        'Deployment is pending; no failure signals were detected in the inspected logs.',
}

const NO_FAILURE_SIGNALS_NOTE =
    'No failure signals were detected in the deployment status or the inspected logs.'

function bounded(value: string, max = MAX_EVIDENCE_LENGTH): string {
    return value.length <= max ? value : `${value.slice(0, max - 1)}…`
}

function sanitizedLine(value: string): string {
    const compact = value.replace(/\s+/g, ' ').trim()
    return bounded(
        redactText(compact.length > 0 ? compact : '(empty log line)')
    )
}

function isErrorLog(log: DiagnosableLog): boolean {
    return log.level === 'error' || ERROR_LOG_PATTERN.test(log.message)
}

function failureFinding(deployment: DiagnosableDeployment): DiagnosisFinding {
    const detail = deployment.errorMessage?.trim() ?? ''
    const raw =
        detail.length > 0 ? `${detail} (status: failed)` : 'status: failed'
    return {
        severity: 'error',
        title: 'Deployment failed',
        evidence: bounded(redactText(raw.replace(/\s+/g, ' ').trim())),
        nextAction:
            'Inspect the deployment logs, fix the reported failure, then retry the deployment.',
    }
}

function approvalFinding(): DiagnosisFinding {
    return {
        severity: 'warning',
        title: 'Deployment is awaiting approval',
        evidence: 'status: awaiting_approval',
        nextAction:
            'Approve or reject the deployment in the dashboard. The Agent API never auto-approves.',
    }
}

function logFinding(log: DiagnosableLog): DiagnosisFinding {
    const location = [log.phase, log.step]
        .filter(
            (part): part is string =>
                typeof part === 'string' && part.trim().length > 0
        )
        .map((part) => part.trim())
        .join(' / ')
    const message = sanitizedLine(log.message)
    const evidence = bounded(
        redactText(
            location.length > 0
                ? `${location}: ${log.message.replace(/\s+/g, ' ').trim()}`
                : log.message.replace(/\s+/g, ' ').trim()
        )
    )
    const isErrorLevel = log.level === 'error'
    return {
        severity: isErrorLevel ? 'error' : 'warning',
        title: isErrorLevel ? 'Error log line' : 'Failure-like log line',
        evidence: evidence.length > 0 ? evidence : message,
        nextAction: isErrorLevel
            ? 'Inspect the deployment logs and retry after fixing the failing step.'
            : 'Inspect the deployment logs; retry if the reported issue is the cause.',
    }
}

export function diagnoseDeployment(
    input: DiagnoseDeploymentRuleInput
): DiagnosisResult {
    const findings: DiagnosisFinding[] = []

    if (input.deployment.status === 'failed') {
        findings.push(failureFinding(input.deployment))
    } else if (input.deployment.status === 'awaiting_approval') {
        findings.push(approvalFinding())
    }

    const errorLogs = input.logs.filter(isErrorLog)
    for (const log of errorLogs.slice(0, MAX_LOG_FINDINGS)) {
        findings.push(logFinding(log))
    }

    const note =
        findings.length === 0
            ? (INFO_STATUS_NOTES[input.deployment.status] ??
              NO_FAILURE_SIGNALS_NOTE)
            : null

    return {
        findings,
        logLines: input.logs.length,
        truncated: input.hasMore === true,
        note,
    }
}
