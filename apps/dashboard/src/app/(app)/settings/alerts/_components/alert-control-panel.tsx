'use client'

import type { AlertRulesOverview } from '@deployer/bff-contracts/modules/alerts'
import { InlineAlert, Panel, StatusMark, Time } from '@deployer/ui/dashboard'

import { copy } from '@/domains/alerts/copy'
import {
    evaluatorHealth,
    evaluatorLease,
    groupNotChecked,
    legacyNotCheckedFacts,
} from '@/domains/alerts/model'

import { useAlertRulesOverview } from './alert-control-hooks'
import { NotCheckedGroups } from './not-checked-groups'
import { AlertRuleHistoryPanel } from './rules/rule-history-panel'
import { AlertRulePanel } from './rules/rule-panel'
import { AlertSilencePanel } from './silences/silence-panel'

/**
 * The evaluator's persisted heartbeat.
 *
 * `running` is the current lease, not proof of success. Freshness comes only
 * from `lastSuccessAt` against twice the interval; a persisted error wins until
 * the next success. Typed notChecked facts name incomplete rules/sources
 * instead of rendering them as clear.
 */
function EvaluatorPanel({
    overview,
}: {
    overview: AlertRulesOverview | undefined
}) {
    if (overview === undefined) return null
    const evaluator = overview.evaluator
    const health = evaluatorHealth(evaluator)
    const lease = evaluatorLease(evaluator)
    const groups = groupNotChecked(evaluator.notChecked)
    const legacy = legacyNotCheckedFacts(evaluator)
    return (
        <Panel
            title={copy.evaluator.title}
            description={copy.evaluator.description}
            meta={<StatusMark tone={health.tone} word={health.word} />}
            padded
        >
            <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                    <StatusMark tone={lease.tone} word={lease.word} />
                    <p className="text-muted-foreground">{health.detail}</p>
                </div>
                <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
                    <div className="flex gap-1.5">
                        <dt className="text-muted-foreground">
                            {copy.evaluator.fields.interval}
                        </dt>
                        <dd>
                            {copy.evaluator.fields.intervalValue(
                                evaluator.intervalSeconds
                            )}
                        </dd>
                    </div>
                    <div className="flex gap-1.5">
                        <dt className="text-muted-foreground">
                            {copy.evaluator.fields.lastSuccess}
                        </dt>
                        <dd>
                            <Time value={evaluator.lastSuccessAt} />
                        </dd>
                    </div>
                    <div className="flex gap-1.5">
                        <dt className="text-muted-foreground">
                            {copy.evaluator.fields.lastRun}
                        </dt>
                        <dd>
                            <Time value={evaluator.lastFinishedAt} />
                        </dd>
                    </div>
                    <div className="flex gap-1.5">
                        <dt className="text-muted-foreground">
                            {copy.evaluator.fields.evaluated}
                        </dt>
                        <dd>
                            {copy.evaluator.fields.evaluatedValue(
                                evaluator.evaluatedRules
                            )}
                        </dd>
                    </div>
                    <div className="flex gap-1.5">
                        <dt className="text-muted-foreground">
                            {copy.evaluator.fields.activeMatches}
                        </dt>
                        <dd>
                            {copy.evaluator.fields.activeMatchesValue(
                                evaluator.activeMatches
                            )}
                        </dd>
                    </div>
                </dl>

                {evaluator.lastError === null ||
                evaluator.lastError.trim() === '' ? null : (
                    <InlineAlert
                        tone="danger"
                        title={copy.evaluator.lastErrorTitle}
                    >
                        {evaluator.lastError}
                    </InlineAlert>
                )}

                {groups.length === 0 ? null : (
                    <InlineAlert
                        tone="warn"
                        title={copy.evaluator.notCheckedTitle}
                    >
                        <p>{copy.evaluator.notCheckedIntro}</p>
                        <NotCheckedGroups
                            groups={groups}
                            className="mt-2 space-y-1 text-xs"
                        />
                    </InlineAlert>
                )}

                {legacy.length === 0 ? null : (
                    <InlineAlert
                        tone="warn"
                        title={copy.evaluator.legacy.title}
                    >
                        <p>{copy.evaluator.legacy.note}</p>
                        <ul className="mt-2 space-y-1 text-xs">
                            {legacy.map((fact, index) => (
                                <li key={`${fact.source}-${String(index)}`}>
                                    <span className="font-mono">
                                        {fact.source}
                                    </span>
                                    <span>
                                        {copy.common.separator}
                                        {fact.word}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </InlineAlert>
                )}
            </div>
        </Panel>
    )
}

/**
 * The rules, history and silences section of Alerts.
 *
 * The overview is a read-only snapshot; the background worker owns evaluation
 * and dispatch. One query for the control panel keeps a page load from reading
 * the same snapshot twice.
 */
export function AlertControlPanel() {
    const query = useAlertRulesOverview()
    const retry = () => {
        void query.refetch()
    }

    return (
        <div className="space-y-6">
            <EvaluatorPanel overview={query.data} />
            <AlertRulePanel
                overview={query.data}
                pending={query.isFetching}
                error={query.isError}
                onRetry={retry}
            />
            <AlertRuleHistoryPanel rules={query.data?.rules ?? []} />
            <AlertSilencePanel
                overview={query.data}
                pending={query.isFetching}
                error={query.isError}
                onRetry={retry}
            />
        </div>
    )
}
