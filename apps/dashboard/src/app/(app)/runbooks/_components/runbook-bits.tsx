'use client'

import type {
    Runbook,
    RunbookActionRun,
    RunbookApprovalStatus,
    RunbookRunStatus,
} from '@deployer/bff-contracts/modules/runbooks/runbooks'
import { InlineAlert, Panel, StatusMark, Time } from '@deployer/ui/dashboard'

import { copy } from '@/domains/runbooks/copy'
import {
    actionRunStatusModel,
    APPROVAL_STATUS,
    configEntries,
    RUN_STATUS,
    runbookState,
} from '@/domains/runbooks/model'

import type { ConfigEntry } from '@/domains/runbooks/model'

export function RunStatusMark({ status }: { status: RunbookRunStatus }) {
    const model = RUN_STATUS[status]
    return <StatusMark tone={model.tone} word={model.word} />
}

export function ActionRunStatusMark({
    actionRun,
}: {
    actionRun: RunbookActionRun
}) {
    const model = actionRunStatusModel(actionRun)
    return <StatusMark tone={model.tone} word={model.word} />
}

export function ApprovalStatusMark({
    status,
}: {
    status: RunbookApprovalStatus
}) {
    const model = APPROVAL_STATUS[status]
    return <StatusMark tone={model.tone} word={model.word} />
}

export function RunbookStateMark({
    runbook,
}: {
    runbook: Pick<Runbook, 'enabled'>
}) {
    const model = runbookState(runbook)
    return <StatusMark tone={model.tone} word={model.word} />
}

export function ConfigEntries({
    entries,
    empty,
}: {
    entries: readonly ConfigEntry[]
    empty?: string
}) {
    if (entries.length === 0) {
        return (
            <span className="text-muted-foreground text-sm">
                {empty ?? copy.detail.configEmpty}
            </span>
        )
    }
    return (
        <ul className="space-y-0.5 text-sm">
            {entries.map((entry) => (
                <li key={entry.key} className="break-words">
                    <span className="text-muted-foreground font-mono text-xs">
                        {entry.key}
                    </span>
                    <span className="text-muted-foreground">
                        {copy.common.colon}
                    </span>
                    <span className="font-mono text-xs">{entry.value}</span>
                </li>
            ))}
        </ul>
    )
}

/** Render an object config through the same redaction path as fresh configs. */
export function SafeConfig({
    config,
}: {
    config: Readonly<Record<string, unknown>>
}) {
    return <ConfigEntries entries={configEntries(config)} />
}

export function DeniedPanel({ message }: { message: string }) {
    return (
        <Panel title={copy.error.readDeniedTitle} padded>
            <p className="text-muted-foreground">{message}</p>
        </Panel>
    )
}

export function StaleNotice() {
    return (
        <InlineAlert tone="warn" title={copy.error.staleTitle}>
            <p>{copy.error.staleMessage}</p>
        </InlineAlert>
    )
}

export function Timestamp({ value }: { value: string | null }) {
    if (value === null) {
        return (
            <span className="text-muted-foreground">
                {copy.common.placeholder}
            </span>
        )
    }
    return <Time value={value} />
}
