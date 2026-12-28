/** Stored alert rows, as the BFF reads them from identity's internal contract. */

export type AlertRuleRow = {
    id: string
    name: string
    description: string | null
    scope: 'platform' | 'project' | 'service'
    projectId: string | null
    serviceId: string | null
    environmentId: string | null
    conditionKind: 'event' | 'metric' | 'health' | 'slo' | 'budget' | 'engine'
    eventType: string | null
    metric: string | null
    comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | null
    threshold: number | null
    durationSeconds: number
    severity: 'critical' | 'warning' | 'info'
    routing: { channelIds: string[]; allChannels: boolean }
    labels: Record<string, string>
    cooldownSeconds: number
    enabled: boolean
    createdBy: string | null
    createdAt: Date
    updatedAt: Date
}

export type AlertRuleWrite = {
    readonly name: string
    readonly description: string | null
    readonly scope: AlertRuleRow['scope']
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environmentId: string | null
    readonly conditionKind: AlertRuleRow['conditionKind']
    readonly eventType: string | null
    readonly metric: string | null
    readonly comparator: AlertRuleRow['comparator']
    readonly threshold: number | null
    readonly durationSeconds: number
    readonly severity: AlertRuleRow['severity']
    readonly routing: AlertRuleRow['routing']
    readonly labels: Readonly<Record<string, string>>
    readonly cooldownSeconds: number
    readonly enabled: boolean
    readonly createdBy: string | null
}

export type AlertRulePatch = Partial<AlertRuleWrite>

export type AlertSilenceRow = {
    id: string
    name: string
    scope: 'platform' | 'project' | 'service' | 'rule' | 'label'
    projectId: string | null
    serviceId: string | null
    ruleId: string | null
    labelKey: string | null
    labelValue: string | null
    startsAt: Date
    endsAt: Date
    reason: string
    createdBy: string | null
    createdAt: Date
    updatedAt: Date
}

export type AlertSilenceWrite = {
    readonly name: string
    readonly scope: AlertSilenceRow['scope']
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly ruleId: string | null
    readonly labelKey: string | null
    readonly labelValue: string | null
    readonly startsAt: Date
    readonly endsAt: Date
    readonly reason: string
    readonly createdBy: string | null
}

export type AlertSilencePatch = Partial<AlertSilenceWrite>

export type AlertRuleStateRow = {
    id: string
    ruleId: string
    subjectKey: string
    conditionSince: Date
    lastValue: number | null
    lastSeenAt: Date
    lastNotifiedAt: Date | null
    updatedAt: Date
}

export type AlertRuleObservation = {
    readonly ruleId: string
    readonly subjectKey: string
    readonly conditionSince: Date
    readonly lastValue: number | null
}
