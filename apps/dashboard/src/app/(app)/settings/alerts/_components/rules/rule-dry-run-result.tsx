'use client'

import type { AlertRuleDryRunEvaluation } from '@deployer/bff-contracts/modules/alerts'
import { InlineAlert, StatusMark, Time } from '@deployer/ui/dashboard'

import { copy } from '@/domains/alerts/copy'
import {
    conditionEntryWords,
    dryRunConditionMark,
    dryRunSubjectMark,
    dryRunVerdict,
    groupNotChecked,
} from '@/domains/alerts/model'

import { NotCheckedGroups } from '../not-checked-groups'

function booleanWord(value: boolean): string {
    return value ? copy.common.yes : copy.common.no
}

function fieldLine(label: string, value: boolean): string {
    return `${label}: ${booleanWord(value)}`
}

/**
 * One honest dry-run evaluation: wouldFire/firing/held, typed notChecked,
 * missing as no-data and every subject/condition reading. A disabled rule
 * never renders as wouldFire.
 */
export function RuleDryRunResultView({
    result,
}: {
    result: AlertRuleDryRunEvaluation
}) {
    const verdict = dryRunVerdict(result)
    const groups = groupNotChecked(result.notChecked)
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <StatusMark tone={verdict.tone} word={verdict.word} />
                <span className="text-muted-foreground text-sm">
                    {verdict.detail}
                </span>
            </div>

            <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                <div className="flex gap-1.5">
                    <dt className="text-muted-foreground">
                        {copy.dryRun.fields.mode}
                    </dt>
                    <dd>{copy.dryRun.modes[result.mode]}</dd>
                </div>
                <div className="flex gap-1.5">
                    <dt className="text-muted-foreground">
                        {copy.dryRun.fields.evaluatedAt}
                    </dt>
                    <dd>
                        <Time value={result.evaluatedAt} />
                    </dd>
                </div>
                <div className="flex gap-1.5">
                    <dt className="text-muted-foreground">
                        {copy.dryRun.fields.ruleEnabled}
                    </dt>
                    <dd>{booleanWord(result.ruleEnabled)}</dd>
                </div>
                <div className="flex gap-1.5">
                    <dt className="text-muted-foreground">
                        {copy.dryRun.fields.held}
                    </dt>
                    <dd>{booleanWord(result.held)}</dd>
                </div>
                <div className="flex gap-1.5">
                    <dt className="text-muted-foreground">
                        {copy.dryRun.fields.firing}
                    </dt>
                    <dd>{booleanWord(result.firing)}</dd>
                </div>
                <div className="flex gap-1.5">
                    <dt className="text-muted-foreground">
                        {copy.dryRun.fields.wouldFire}
                    </dt>
                    <dd>{booleanWord(result.wouldFire)}</dd>
                </div>
                <div className="flex gap-1.5">
                    <dt className="text-muted-foreground">
                        {copy.dryRun.fields.conditionSince}
                    </dt>
                    <dd>
                        <Time value={result.conditionSince} />
                    </dd>
                </div>
            </dl>

            {result.ruleEnabled ? null : (
                <InlineAlert
                    tone="info"
                    title={copy.dryRun.disabledNoticeTitle}
                >
                    {copy.dryRun.disabledNotice}
                </InlineAlert>
            )}

            {groups.length === 0 ? null : (
                <InlineAlert tone="warn" title={copy.dryRun.notCheckedTitle}>
                    <p>{copy.dryRun.notCheckedIntro}</p>
                    <NotCheckedGroups groups={groups} className="mt-2" />
                </InlineAlert>
            )}

            {result.missing.length === 0 ? null : (
                <InlineAlert tone="warn" title={copy.dryRun.missingTitle}>
                    <p>{copy.dryRun.missingIntro}</p>
                    <p className="mt-1 font-mono text-xs">
                        {result.missing.join(', ')}
                    </p>
                </InlineAlert>
            )}

            {result.subjects.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    {copy.dryRun.noSubjects}
                </p>
            ) : (
                <div className="space-y-3">
                    {result.subjects.map((subject) => {
                        const mark = dryRunSubjectMark(subject)
                        const subjectSince = subject.conditionSince
                        const missingLine =
                            subject.missing.length === 0
                                ? null
                                : copy.dryRun.subject.missing(
                                      subject.missing.join(', ')
                                  )
                        return (
                            <div
                                key={subject.subjectKey}
                                className="border-border space-y-2 rounded-lg border p-3"
                            >
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span className="font-mono text-sm font-medium">
                                        {subject.subjectKey}
                                    </span>
                                    <StatusMark
                                        tone={mark.tone}
                                        word={mark.word}
                                    />
                                    {subjectSince === null ? null : (
                                        <>
                                            <span className="text-muted-foreground text-xs">
                                                {
                                                    copy.dryRun.fields
                                                        .conditionSince
                                                }
                                            </span>
                                            <Time
                                                value={subjectSince}
                                                className="text-muted-foreground text-xs"
                                            />
                                        </>
                                    )}
                                </div>

                                {missingLine === null ? null : (
                                    <p className="text-muted-foreground text-xs">
                                        {missingLine}
                                    </p>
                                )}

                                {subject.notChecked.length === 0 ? null : (
                                    <ul className="text-muted-foreground space-y-1 text-xs">
                                        {subject.notChecked.map(
                                            (entry, index) => (
                                                <li
                                                    key={`${entry.source}-${entry.reason}-${String(index)}`}
                                                >
                                                    {copy.dryRun.subject.notChecked(
                                                        entry.source,
                                                        entry.reason
                                                    )}
                                                </li>
                                            )
                                        )}
                                    </ul>
                                )}

                                <ul className="space-y-2">
                                    {subject.conditions.map((condition) => {
                                        const conditionMark =
                                            dryRunConditionMark(condition)
                                        const heldLine = fieldLine(
                                            copy.dryRun.condition.heldLabel,
                                            condition.held
                                        )
                                        const firingLine = fieldLine(
                                            copy.dryRun.condition.firingLabel,
                                            condition.firing
                                        )
                                        const missingLine = fieldLine(
                                            copy.dryRun.condition.missingLabel,
                                            condition.missing
                                        )
                                        const lastValue =
                                            condition.lastValue === null
                                                ? copy.common.placeholder
                                                : String(condition.lastValue)
                                        const lastValueLine = `${copy.dryRun.condition.lastValueLabel}: ${lastValue}`
                                        return (
                                            <li
                                                key={condition.conditionId}
                                                className="border-border rounded-md border p-2 text-sm"
                                            >
                                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                                    <span className="font-medium">
                                                        {conditionEntryWords(
                                                            condition
                                                        )}
                                                    </span>
                                                    <StatusMark
                                                        tone={
                                                            conditionMark.tone
                                                        }
                                                        word={
                                                            conditionMark.word
                                                        }
                                                    />
                                                </div>
                                                <div className="text-muted-foreground mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                                                    <span>{heldLine}</span>
                                                    <span>{firingLine}</span>
                                                    <span>{missingLine}</span>
                                                    <span>{lastValueLine}</span>
                                                    <span className="inline-flex items-center gap-1">
                                                        <span>
                                                            {
                                                                copy.dryRun
                                                                    .condition
                                                                    .sinceLabel
                                                            }
                                                        </span>
                                                        <Time
                                                            value={
                                                                condition.conditionSince
                                                            }
                                                        />
                                                    </span>
                                                </div>
                                                {conditionMark.detail ===
                                                null ? null : (
                                                    <p className="text-muted-foreground mt-1 text-xs">
                                                        {conditionMark.detail}
                                                    </p>
                                                )}
                                            </li>
                                        )
                                    })}
                                </ul>
                            </div>
                        )
                    })}
                </div>
            )}
        </div>
    )
}
