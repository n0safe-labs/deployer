'use client'

import { useAlertRulesOverview } from './alert-control-hooks'
import { AlertRulePanel } from './rule-panel'
import { AlertSilencePanel } from './silence-panel'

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
