'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type {
    AlertRule,
    AlertRuleMatchHistory,
    AlertRuleSignalKind,
} from '@deployer/bff-contracts/modules/alerts'
import {
    Button,
    DataTable,
    Disclosure,
    EmptyState,
    Field,
    Panel,
    ReadError,
    Section,
    Select,
    SkeletonRows,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/alerts/copy'
import {
    dryRunVerdict,
    matchStateMark,
    ruleScopeWord,
    severityMark,
    signalKindValues,
    signalKindWord,
    testRunActorWord,
    testRunModeMark,
    testRunNotCheckedCount,
    type AlertRuleHistoryFilter,
} from '@/domains/alerts/model'

import { useAlertRuleHistory } from '../alert-control-hooks'
import { RuleDryRunResultView } from './rule-dry-run-result'

/**
 * Persisted match history and dry-run/test runs plus the evaluator snapshot in
 * the history read. Manual refresh only: no polling or refetch interval.
 */
export function AlertRuleHistoryPanel({
    rules,
}: {
    rules: readonly AlertRule[]
}) {
    const [ruleFilter, setRuleFilter] = useState('all')
    const [sourceFilter, setSourceFilter] = useState<
        'all' | AlertRuleSignalKind
    >('all')
    const filter: AlertRuleHistoryFilter = {
        ...(ruleFilter === 'all' ? {} : { ruleId: ruleFilter }),
        ...(sourceFilter === 'all' ? {} : { source: sourceFilter }),
    }
    const query = useAlertRuleHistory(filter)
    const data = query.data

    const ruleOptions = [
        { value: 'all', label: copy.history.filters.allRules },
        ...rules.map((rule) => ({ value: rule.id, label: rule.name })),
    ]
    const sourceOptions = [
        { value: 'all', label: copy.history.filters.allSources },
        ...signalKindValues.map((kind) => ({
            value: kind,
            label: signalKindWord(kind),
        })),
    ]

    const matchColumns: readonly DataTableColumn<AlertRuleMatchHistory>[] = [
        {
            id: 'evaluatedAt',
            header: copy.history.matchColumns.time,
            cell: (row) => <Time value={row.evaluatedAt} />,
        },
        {
            id: 'rule',
            header: copy.history.matchColumns.rule,
            primary: true,
            cell: (row) => row.ruleName,
        },
        {
            id: 'scope',
            header: copy.history.matchColumns.scope,
            hideBelow: 'md',
            cell: (row) => ruleScopeWord(row.ruleScope),
        },
        {
            id: 'severity',
            header: copy.history.matchColumns.severity,
            hideBelow: 'sm',
            cell: (row) => {
                const mark = severityMark(row.severity)
                return <StatusMark tone={mark.tone} word={mark.word} />
            },
        },
        {
            id: 'source',
            header: copy.history.matchColumns.source,
            hideBelow: 'lg',
            cell: (row) => signalKindWord(row.source),
        },
        {
            id: 'condition',
            header: copy.history.matchColumns.condition,
            hideBelow: 'lg',
            cell: (row) => row.condition,
        },
        {
            id: 'subject',
            header: copy.history.matchColumns.subject,
            hideBelow: 'md',
            cell: (row) => (
                <span className="font-mono text-xs">{row.subjectKey}</span>
            ),
        },
        {
            id: 'state',
            header: copy.history.matchColumns.state,
            cell: (row) => {
                const mark = matchStateMark(row.fired)
                return <StatusMark tone={mark.tone} word={mark.word} />
            },
        },
        {
            id: 'message',
            header: copy.history.matchColumns.message,
            hideBelow: 'md',
            cell: (row) => (
                <span className="flex flex-col">
                    <span>{row.title}</span>
                    <span className="text-muted-foreground text-xs">
                        {row.message}
                    </span>
                </span>
            ),
        },
    ]

    return (
        <Panel
            title={copy.history.title}
            description={copy.history.description}
            meta={
                data === undefined
                    ? undefined
                    : copy.history.meta(
                          data.matches.length,
                          data.testRuns.length
                      )
            }
            actions={
                <Button
                    variant="secondary"
                    loading={query.isFetching}
                    onClick={() => {
                        void query.refetch()
                    }}
                >
                    <RefreshCw aria-hidden />
                    {copy.history.refresh}
                </Button>
            }
            padded
        >
            <div className="space-y-6">
                <div className="grid max-w-xl gap-3 sm:grid-cols-2">
                    <Field label={copy.history.filters.rule}>
                        <Select
                            value={ruleFilter}
                            onValueChange={setRuleFilter}
                            options={ruleOptions}
                        />
                    </Field>
                    <Field label={copy.history.filters.source}>
                        <Select
                            value={sourceFilter}
                            onValueChange={(value) => {
                                setSourceFilter(
                                    value as 'all' | AlertRuleSignalKind
                                )
                            }}
                            options={sourceOptions}
                        />
                    </Field>
                </div>

                {query.isError && data === undefined ? (
                    <ReadError
                        what={copy.history.what}
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                ) : query.isPending && data === undefined ? (
                    <SkeletonRows rows={3} />
                ) : (
                    <>
                        <Section
                            title={copy.history.matchesTitle}
                            description={copy.history.matchesDescription}
                            as="h3"
                        >
                            <DataTable
                                caption={copy.history.matchesCaption}
                                rows={data?.matches ?? []}
                                getRowId={(row) => row.id}
                                columns={matchColumns}
                                pending={query.isFetching}
                                maxHeight="none"
                                empty={
                                    <EmptyState
                                        title={copy.history.matchesEmptyTitle}
                                        hint={copy.history.matchesEmptyHint}
                                    />
                                }
                            />
                        </Section>

                        <Section
                            title={copy.history.testRunsTitle}
                            description={copy.history.testRunsDescription}
                            as="h3"
                        >
                            {data === undefined ||
                            data.testRuns.length === 0 ? (
                                <EmptyState
                                    title={copy.history.testRunsEmptyTitle}
                                    hint={copy.history.testRunsEmptyHint}
                                />
                            ) : (
                                <div className="space-y-2">
                                    {data.testRuns.map((run) => {
                                        const modeMark = testRunModeMark(
                                            run.mode
                                        )
                                        const verdict = dryRunVerdict(
                                            run.result
                                        )
                                        const actor = testRunActorWord(run)
                                        const notChecked =
                                            testRunNotCheckedCount(
                                                run.notChecked.length
                                            )
                                        return (
                                            <Disclosure
                                                key={run.id}
                                                title={
                                                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                                        <Time
                                                            value={
                                                                run.evaluatedAt
                                                            }
                                                        />
                                                        <span>
                                                            {run.ruleName}
                                                        </span>
                                                        <StatusMark
                                                            tone={modeMark.tone}
                                                            word={modeMark.word}
                                                        />
                                                        <span className="text-muted-foreground font-normal">
                                                            {actor}
                                                        </span>
                                                        <StatusMark
                                                            tone={verdict.tone}
                                                            word={verdict.word}
                                                        />
                                                    </span>
                                                }
                                                meta={notChecked}
                                            >
                                                <div className="space-y-3">
                                                    <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                                                        <div className="flex gap-1.5">
                                                            <dt className="text-muted-foreground">
                                                                {
                                                                    copy.history
                                                                        .runColumns
                                                                        .mode
                                                                }
                                                            </dt>
                                                            <dd>
                                                                {modeMark.word}
                                                            </dd>
                                                        </div>
                                                        <div className="flex gap-1.5">
                                                            <dt className="text-muted-foreground">
                                                                {
                                                                    copy.history
                                                                        .runColumns
                                                                        .actor
                                                                }
                                                            </dt>
                                                            <dd>{actor}</dd>
                                                        </div>
                                                        <div className="flex gap-1.5">
                                                            <dt className="text-muted-foreground">
                                                                {
                                                                    copy.history
                                                                        .runColumns
                                                                        .wouldFire
                                                                }
                                                            </dt>
                                                            <dd>
                                                                {verdict.word}
                                                            </dd>
                                                        </div>
                                                        <div className="flex gap-1.5">
                                                            <dt className="text-muted-foreground">
                                                                {
                                                                    copy.history
                                                                        .runColumns
                                                                        .notChecked
                                                                }
                                                            </dt>
                                                            <dd>
                                                                {notChecked}
                                                            </dd>
                                                        </div>
                                                    </dl>
                                                    <RuleDryRunResultView
                                                        result={run.result}
                                                    />
                                                </div>
                                            </Disclosure>
                                        )
                                    })}
                                </div>
                            )}
                        </Section>
                    </>
                )}
            </div>
        </Panel>
    )
}
