'use client'

import type { AlertRulesOverview } from '@deployer/bff-contracts/modules/alerts'
import { Panel, StatusMark, Time } from '@deployer/ui/dashboard'

import { useAlertRulesOverview } from './alert-control-hooks'
import { AlertRulePanel } from './rules/rule-panel'
import { AlertSilencePanel } from './silences/silence-panel'

/**
 * The evaluator's heartbeat.
 *
 * `running` is the lease, not a guess: a stale lease means nobody is
 * evaluating, so the screen says so instead of showing an old success as
 * current. Platform sources the worker could not read are named, because
 * platform-derived alerts are then incomplete — metric rules are not.
 */
function EvaluatorPanel({
    overview,
}: {
    overview: AlertRulesOverview | undefined
}) {
    if (overview === undefined) return null
    const evaluator = overview.evaluator
    const unchecked = [
        ...evaluator.platformNotChecked,
        ...evaluator.platformDenied,
    ]
    return (
        <Panel
            title="Evaluator"
            description="The background worker that turns signal rules into incidents. Reading this page never evaluates."
            meta={
                <StatusMark
                    tone={evaluator.running ? 'live' : 'fault'}
                    word={evaluator.running ? 'Evaluating' : 'Not evaluating'}
                />
            }
            padded
        >
            <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
                <div className="flex gap-1.5">
                    <dt className="text-muted-foreground">Interval</dt>
                    <dd>{evaluator.intervalSeconds}s</dd>
                </div>
                <div className="flex gap-1.5">
                    <dt className="text-muted-foreground">Last success</dt>
                    <dd>
                        <Time value={evaluator.lastSuccessAt} />
                    </dd>
                </div>
                <div className="flex gap-1.5">
                    <dt className="text-muted-foreground">Last run</dt>
                    <dd>
                        <Time value={evaluator.lastFinishedAt} />
                    </dd>
                </div>
                <div className="flex gap-1.5">
                    <dt className="text-muted-foreground">Rules</dt>
                    <dd>
                        {String(evaluator.evaluatedRules)} evaluated ·{' '}
                        {String(evaluator.activeMatches)} active
                    </dd>
                </div>
            </dl>
            {evaluator.lastError === null ? null : (
                <p className="text-fault mt-2 text-sm">
                    Last evaluation failed: {evaluator.lastError}
                </p>
            )}
            {unchecked.length === 0 ? null : (
                <p className="text-muted-foreground mt-2 text-sm">
                    Platform sources not checked:{' '}
                    <span className="font-mono">{unchecked.join(', ')}</span>.
                    Platform-derived alerts may be incomplete; metric-condition
                    rules are unaffected.
                </p>
            )}
        </Panel>
    )
}

/**
 * The rules and silences section of Alerts.
 *
 * One query for both panels: the BFF evaluates the platform alerts while
 * composing the overview, so splitting the read would evaluate (and possibly
 * page) twice for one screen.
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
            <AlertSilencePanel
                overview={query.data}
                pending={query.isFetching}
                error={query.isError}
                onRetry={retry}
            />
        </div>
    )
}
