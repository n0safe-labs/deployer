'use client'

import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type {
    AlertRule,
    AlertRulesOverview,
} from '@deployer/bff-contracts/modules/alerts'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    Sheet,
    SheetClose,
    SheetContent,
    SkeletonRows,
    StatusMark,
    errorMessage,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/alerts/copy'
import {
    dryRunRefusalOf,
    routingWords,
    ruleConditionWords,
    ruleStateMark,
    severityMark,
    targetWords,
} from '@/domains/alerts/model'

import { useDeleteAlertRule, useDryRunAlertRule } from '../alert-control-hooks'
import { AlertRuleSheet } from './rule-sheet'
import { RuleDryRunResultView } from './rule-dry-run-result'

/**
 * Alerts → Rules.
 *
 * The firing badge is computed from persisted rule and condition state by the
 * server; reading this page never evaluates or dispatches.
 */
export function AlertRulePanel({
    overview,
    pending,
    error,
    onRetry,
}: {
    overview: AlertRulesOverview | undefined
    pending: boolean
    error: boolean
    onRetry: () => void
}) {
    const [sheet, setSheet] = useState<AlertRule | null | 'new'>(null)
    const [doomed, setDoomed] = useState<AlertRule | null>(null)
    const [previewTarget, setPreviewTarget] = useState<AlertRule | null>(null)
    const remove = useDeleteAlertRule(() => {
        setDoomed(null)
    })
    const dryRun = useDryRunAlertRule()

    return (
        <Panel
            title={copy.rulePanel.title}
            description={copy.rulePanel.description}
            meta={
                overview === undefined
                    ? undefined
                    : copy.rulePanel.meta(
                          overview.firingCount,
                          overview.rules.length
                      )
            }
            actions={
                <>
                    <Button
                        variant="secondary"
                        loading={pending}
                        onClick={onRetry}
                    >
                        <RefreshCw aria-hidden />
                        {copy.rulePanel.refresh}
                    </Button>
                    <Button
                        variant="primary"
                        onClick={() => {
                            setSheet('new')
                        }}
                        disabled={overview === undefined}
                    >
                        <Plus aria-hidden />
                        {copy.rulePanel.add}
                    </Button>
                </>
            }
        >
            {error && overview === undefined ? (
                <div className="p-4">
                    <ReadError
                        what={copy.rulePanel.readWhat}
                        onRetry={onRetry}
                    />
                </div>
            ) : pending && overview === undefined ? (
                <div className="p-4">
                    <SkeletonRows rows={3} />
                </div>
            ) : (
                <DataTable
                    caption={copy.rulePanel.title}
                    rows={overview?.rules ?? []}
                    getRowId={(row) => row.id}
                    columns={[
                        {
                            id: 'name',
                            header: copy.rulePanel.columns.rule,
                            primary: true,
                            cell: (row) => (
                                <span className="flex flex-col">
                                    <span className="font-medium">
                                        {row.name}
                                    </span>
                                    <span className="text-muted-foreground text-xs">
                                        {ruleConditionWords(row)}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            id: 'target',
                            header: copy.rulePanel.columns.target,
                            hideBelow: 'md',
                            cell: (row) => targetWords(row),
                        },
                        {
                            id: 'severity',
                            header: copy.rulePanel.columns.severity,
                            hideBelow: 'sm',
                            cell: (row) => {
                                const mark = severityMark(row.severity)
                                return (
                                    <StatusMark
                                        tone={mark.tone}
                                        word={mark.word}
                                    />
                                )
                            },
                        },
                        {
                            id: 'routing',
                            header: copy.rulePanel.columns.routing,
                            hideBelow: 'lg',
                            cell: (row) => routingWords(row),
                        },
                        {
                            id: 'cooldown',
                            header: copy.rulePanel.columns.cooldown,
                            align: 'end',
                            hideBelow: 'lg',
                            cell: (row) =>
                                copy.rulePanel.cooldown(row.cooldownSeconds),
                        },
                        {
                            id: 'state',
                            header: copy.rulePanel.columns.state,
                            cell: (row) => {
                                const mark = ruleStateMark(row)
                                return (
                                    <StatusMark
                                        tone={mark.tone}
                                        word={mark.word}
                                    />
                                )
                            },
                        },
                    ]}
                    rowActions={(row) => [
                        {
                            label: copy.rulePanel.actions.testSaved,
                            onSelect: () => {
                                setPreviewTarget(row)
                                dryRun.mutate({ ruleId: row.id })
                            },
                        },
                        {
                            label: copy.rulePanel.actions.edit,
                            onSelect: () => {
                                setSheet(row)
                            },
                        },
                        {
                            label: copy.rulePanel.actions.delete,
                            tone: 'danger',
                            separatorBefore: true,
                            onSelect: () => {
                                setDoomed(row)
                            },
                        },
                    ]}
                    rowActionsLabel={(row) =>
                        copy.rulePanel.actionsLabel(row.name)
                    }
                    empty={
                        <EmptyState
                            title={copy.rulePanel.emptyTitle}
                            hint={copy.rulePanel.emptyHint}
                            action={
                                <Button
                                    variant="secondary"
                                    onClick={() => {
                                        setSheet('new')
                                    }}
                                    disabled={overview === undefined}
                                >
                                    {copy.rulePanel.add}
                                </Button>
                            }
                        />
                    }
                />
            )}

            {sheet === null || overview === undefined ? null : (
                <AlertRuleSheet
                    rule={sheet === 'new' ? null : sheet}
                    overview={overview}
                    onClose={() => {
                        setSheet(null)
                    }}
                />
            )}

            <Sheet
                open={previewTarget !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setPreviewTarget(null)
                        dryRun.reset()
                    }
                }}
            >
                <SheetContent
                    title={
                        previewTarget === null
                            ? copy.dryRun.savedPreviewFallbackTitle
                            : copy.dryRun.savedPreviewTitle(previewTarget.name)
                    }
                    description={copy.dryRun.savedPreviewDescription}
                    size="lg"
                    footer={
                        <SheetClose asChild>
                            <Button variant="secondary">
                                {copy.dryRun.close}
                            </Button>
                        </SheetClose>
                    }
                >
                    {dryRun.isPending ? (
                        <p className="text-muted-foreground text-sm">
                            {copy.dryRun.loading}
                        </p>
                    ) : dryRun.error === null ? (
                        dryRun.data === undefined ? null : (
                            <RuleDryRunResultView result={dryRun.data} />
                        )
                    ) : dryRunRefusalOf(dryRun.error) !== null ? (
                        <InlineAlert
                            tone="warn"
                            title={
                                dryRunRefusalOf(dryRun.error)?.title ??
                                copy.dryRun.refused.title
                            }
                        >
                            <p>
                                {copy.dryRun.refused.reason(
                                    dryRunRefusalOf(dryRun.error)?.reason ??
                                        'event_rule_not_dry_runnable'
                                )}
                            </p>
                            <p>
                                {copy.dryRun.refused.manualPath(
                                    dryRunRefusalOf(dryRun.error)?.manualPath ??
                                        copy.dryRun.refused.fallback
                                )}
                            </p>
                        </InlineAlert>
                    ) : (
                        <InlineAlert
                            tone="danger"
                            title={copy.dryRun.errorTitle}
                        >
                            {errorMessage(dryRun.error)}
                        </InlineAlert>
                    )}
                </SheetContent>
            </Sheet>

            <ConfirmDialog
                open={doomed !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomed(null)
                }}
                title={
                    doomed === null
                        ? copy.rulePanel.deleteTitle
                        : copy.rulePanel.deleteTitleNamed(doomed.name)
                }
                consequence={copy.rulePanel.deleteConsequence}
                confirmLabel={copy.rulePanel.deleteConfirm}
                pending={remove.isPending}
                onConfirm={async () => {
                    if (doomed !== null) await remove.mutateAsync(doomed.id)
                }}
            />
        </Panel>
    )
}
