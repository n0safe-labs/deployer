'use client'

import { useState } from 'react'

import type {
    AlertRule,
    AlertRuleComparator,
    AlertRuleConditionInput,
    AlertRuleConditionKind,
    AlertRuleCreate,
    AlertRuleScope,
    AlertRuleSeverity,
    AlertRulesOverview,
} from '@deployer/bff-contracts/modules/alerts'
import {
    Button,
    Checkbox,
    Field,
    FormSheet,
    Select,
    Switch,
    TextInput,
    errorMessage,
} from '@deployer/ui/dashboard'

import { useCreateAlertRule, useUpdateAlertRule } from '../alert-control-hooks'

const SCOPES = [
    { value: 'platform', label: 'Platform (everything)' },
    { value: 'project', label: 'One project' },
    { value: 'service', label: 'One service' },
] as const

const KINDS = [
    {
        value: 'event',
        label: 'Event',
        description: 'A type from the notification vocabulary.',
    },
    {
        value: 'metric',
        label: 'Metric',
        description: 'A metric key, optionally above or below a threshold.',
    },
    {
        value: 'health',
        label: 'Health',
        description: 'A health probe or dependency signal.',
    },
    {
        value: 'slo',
        label: 'SLO',
        description: 'An SLO burn-rate signal.',
    },
    {
        value: 'budget',
        label: 'Error budget',
        description: 'An error-budget signal.',
    },
    {
        value: 'engine',
        label: 'Engine',
        description: 'A node or cluster-engine signal.',
    },
] as const

const SEVERITIES = [
    {
        value: 'critical',
        label: 'Critical',
        description: 'Pages; a matching event is never downgraded.',
    },
    { value: 'warning', label: 'Warning' },
    { value: 'info', label: 'Info' },
] as const

const COMPARATORS = [
    { value: 'none', label: 'Presence only' },
    { value: 'gt', label: 'Greater than' },
    { value: 'gte', label: 'Greater than or equal' },
    { value: 'lt', label: 'Less than' },
    { value: 'lte', label: 'Less than or equal' },
    { value: 'eq', label: 'Equal to' },
    { value: 'neq', label: 'Not equal to' },
] as const

const parseLabels = (value: string): Record<string, string> => {
    const labels: Record<string, string> = {}
    for (const entry of value.split(/[,\n]+/)) {
        const separator = entry.indexOf('=')
        if (separator <= 0) continue
        const key = entry.slice(0, separator).trim()
        const label = entry.slice(separator + 1).trim()
        if (key !== '' && label !== '') labels[key] = label
    }
    return labels
}

const labelsText = (labels: Readonly<Record<string, string>>): string =>
    Object.entries(labels)
        .map(([key, value]) => `${key}=${value}`)
        .join(', ')

/**
 * One row of the AND editor. A row is a draft until it has a metric, a
 * comparison and a threshold; an incomplete row blocks submit rather than being
 * silently dropped (a condition the operator typed must not disappear).
 */
interface ConditionDraft {
    metric: string
    comparator: AlertRuleComparator
    threshold: string
    durationSeconds: string
}

const conditionDrafts = (rule: AlertRule | null): ConditionDraft[] =>
    (rule?.conditions ?? [])
        .filter((condition) => condition.enabled)
        .map((condition) => ({
            metric: condition.metric,
            comparator: condition.comparator,
            threshold: String(condition.threshold),
            durationSeconds: String(condition.durationSeconds),
        }))

const conditionDraftIsComplete = (draft: ConditionDraft): boolean =>
    draft.metric.trim() !== '' && draft.threshold.trim() !== ''

const toConditionInput = (draft: ConditionDraft): AlertRuleConditionInput => ({
    kind: 'metric',
    metric: draft.metric.trim(),
    comparator: draft.comparator,
    threshold: Number(draft.threshold),
    durationSeconds: Math.max(0, Number(draft.durationSeconds) || 0),
    enabled: true,
})

export function AlertRuleSheet({
    rule,
    overview,
    onClose,
}: {
    /** Null adds a new rule. */
    rule: AlertRule | null
    overview: AlertRulesOverview
    onClose: () => void
}) {
    const [name, setName] = useState(rule?.name ?? '')
    const [description, setDescription] = useState(rule?.description ?? '')
    const [scope, setScope] = useState<AlertRuleScope>(
        rule?.scope ?? 'platform'
    )
    const [projectId, setProjectId] = useState(rule?.projectId ?? '')
    const [serviceId, setServiceId] = useState(rule?.serviceId ?? '')
    const [environmentId, setEnvironmentId] = useState(
        rule?.environmentId ?? ''
    )
    const [kind, setKind] = useState<AlertRuleConditionKind>(
        rule?.condition.kind ?? 'event'
    )
    const [eventType, setEventType] = useState(
        rule?.condition.eventType ?? overview.events[0]?.type ?? ''
    )
    const [metric, setMetric] = useState(rule?.condition.metric ?? '')
    const [comparator, setComparator] = useState<AlertRuleComparator | 'none'>(
        rule?.condition.comparator ?? 'none'
    )
    const [threshold, setThreshold] = useState(
        rule?.condition.threshold === null ||
            rule?.condition.threshold === undefined
            ? ''
            : String(rule.condition.threshold)
    )
    const [durationSeconds, setDurationSeconds] = useState(
        String(rule?.condition.durationSeconds ?? 0)
    )
    const [conditions, setConditions] = useState<ConditionDraft[]>(() =>
        conditionDrafts(rule)
    )
    const [escalationPolicyId, setEscalationPolicyId] = useState(
        rule?.escalationPolicyId ?? ''
    )
    const [formError, setFormError] = useState<string | null>(null)
    const [severity, setSeverity] = useState<AlertRuleSeverity>(
        rule?.severity ?? 'warning'
    )
    const [allChannels, setAllChannels] = useState(
        rule?.routing.allChannels ?? true
    )
    const [channelIds, setChannelIds] = useState<string[]>(
        rule?.routing.channelIds ?? []
    )
    const [labels, setLabels] = useState(labelsText(rule?.labels ?? {}))
    const [cooldownSeconds, setCooldownSeconds] = useState(
        String(rule?.cooldownSeconds ?? 900)
    )
    const [enabled, setEnabled] = useState(rule?.enabled ?? true)

    const create = useCreateAlertRule(onClose)
    const update = useUpdateAlertRule(onClose)
    const pending = create.isPending || update.isPending
    const error = create.error ?? update.error ?? null

    const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
        event.preventDefault()
        setFormError(null)
        const incomplete = conditions.some(
            (draft) => !conditionDraftIsComplete(draft)
        )
        if (incomplete) {
            setFormError(
                'Every additional condition needs a metric, a comparison and a threshold.'
            )
            return
        }
        if (conditions.length > 0 && scope !== 'service') {
            setFormError(
                'Additional metric conditions are only available on a service-scoped rule.'
            )
            return
        }
        const comparison =
            comparator === 'none' || threshold.trim() === '' ? null : comparator
        const condition =
            kind === 'event'
                ? {
                      kind,
                      eventType: eventType.trim() || null,
                      metric: null,
                      comparator: null,
                      threshold: null,
                      durationSeconds: 0,
                  }
                : {
                      kind,
                      eventType: null,
                      metric: metric.trim() || null,
                      comparator: comparison,
                      threshold: comparison === null ? null : Number(threshold),
                      durationSeconds: Math.max(
                          0,
                          Number(durationSeconds) || 0
                      ),
                  }
        const payload: AlertRuleCreate = {
            name: name.trim(),
            description: description.trim() === '' ? null : description.trim(),
            scope,
            projectId: scope === 'project' ? projectId.trim() || null : null,
            serviceId: scope === 'service' ? serviceId.trim() || null : null,
            environmentId: environmentId.trim() || null,
            condition,
            ...(conditions.length === 0
                ? {}
                : { conditions: conditions.map(toConditionInput) }),
            escalationPolicyId:
                escalationPolicyId === '' ? null : escalationPolicyId,
            severity,
            routing: { channelIds, allChannels },
            labels: parseLabels(labels),
            cooldownSeconds: Math.max(0, Number(cooldownSeconds) || 0),
            enabled,
        }
        if (rule === null) create.mutate(payload)
        else update.mutate({ id: rule.id, body: payload })
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={rule === null ? 'Add alert rule' : `Edit ${rule.name}`}
            description="A rule says what condition to watch, where it applies, how severe it is, where it routes and how often it may repeat. The dispatcher and the alerts screen evaluate the same row."
            submitLabel={rule === null ? 'Add rule' : 'Save rule'}
            pending={pending}
            error={
                formError ?? (error === null ? undefined : errorMessage(error))
            }
            onSubmit={submit}
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Name" required>
                    <TextInput
                        value={name}
                        onChange={(event) => {
                            setName(event.target.value)
                        }}
                        placeholder="Database p95 latency"
                        autoComplete="off"
                    />
                </Field>
                <Field label="Severity" required>
                    <Select
                        value={severity}
                        onValueChange={(value) => {
                            setSeverity(value as AlertRuleSeverity)
                        }}
                        options={[...SEVERITIES]}
                    />
                </Field>
                <Field label="Scope" required>
                    <Select
                        value={scope}
                        onValueChange={(value) => {
                            setScope(value as AlertRuleScope)
                        }}
                        options={[...SCOPES]}
                    />
                </Field>
                <Field
                    label="Environment id"
                    hint="Optional; a rule with one only matches events that name this environment (a deployment event)."
                    optional
                >
                    <TextInput
                        value={environmentId}
                        onChange={(event) => {
                            setEnvironmentId(event.target.value)
                        }}
                        autoComplete="off"
                    />
                </Field>
                {scope === 'project' ? (
                    <Field label="Project id" required>
                        <TextInput
                            value={projectId}
                            onChange={(event) => {
                                setProjectId(event.target.value)
                            }}
                            autoComplete="off"
                        />
                    </Field>
                ) : null}
                {scope === 'service' ? (
                    <Field label="Service id" required>
                        <TextInput
                            value={serviceId}
                            onChange={(event) => {
                                setServiceId(event.target.value)
                            }}
                            autoComplete="off"
                        />
                    </Field>
                ) : null}
                <Field label="Description" optional>
                    <TextInput
                        value={description}
                        onChange={(event) => {
                            setDescription(event.target.value)
                        }}
                        placeholder="Why this rule exists"
                        autoComplete="off"
                    />
                </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Condition"
                    hint="An event is a transition; a signal is measured on every evaluation."
                    required
                >
                    <Select
                        value={kind}
                        onValueChange={(value) => {
                            setKind(value as AlertRuleConditionKind)
                        }}
                        options={[...KINDS]}
                    />
                </Field>
                {kind === 'event' ? (
                    <Field
                        label="Event type"
                        hint="Only types a producer writes can fire."
                        required
                    >
                        <Select
                            value={eventType}
                            onValueChange={setEventType}
                            options={overview.events.map((event) => ({
                                value: event.type,
                                label: event.type,
                            }))}
                        />
                    </Field>
                ) : (
                    <Field
                        label="Signal key"
                        hint="A platform alert is platform.alert.<code>, e.g. platform.alert.node-down."
                        required
                    >
                        <TextInput
                            value={metric}
                            onChange={(event) => {
                                setMetric(event.target.value)
                            }}
                            placeholder="platform.alert.slo-burn-rate"
                            autoComplete="off"
                        />
                    </Field>
                )}
                {kind === 'event' ? null : (
                    <>
                        <Field label="Comparison">
                            <Select
                                value={comparator}
                                onValueChange={(value) => {
                                    setComparator(
                                        value as AlertRuleComparator | 'none'
                                    )
                                }}
                                options={[...COMPARATORS]}
                            />
                        </Field>
                        <Field
                            label="Threshold"
                            hint="Required with a comparison; leave empty for presence."
                            optional
                        >
                            <TextInput
                                type="number"
                                value={threshold}
                                onChange={(event) => {
                                    setThreshold(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                        <Field
                            label="Must hold for (seconds)"
                            hint="The condition is measured from the first evaluation that saw it."
                        >
                            <TextInput
                                type="number"
                                min={0}
                                value={durationSeconds}
                                onChange={(event) => {
                                    setDurationSeconds(event.target.value)
                                }}
                            />
                        </Field>
                    </>
                )}
            </div>

            <Field
                label="Escalation policy"
                hint="A bound policy wins over the platform default for this rule's incidents."
                optional
            >
                <Select
                    value={
                        escalationPolicyId === ''
                            ? 'default'
                            : escalationPolicyId
                    }
                    onValueChange={(value) => {
                        setEscalationPolicyId(value === 'default' ? '' : value)
                    }}
                    options={[
                        { value: 'default', label: 'Default policy' },
                        ...overview.escalationPolicies.map((policy) => ({
                            value: policy.id,
                            label: policy.isDefault
                                ? `${policy.name} (default)`
                                : policy.name,
                        })),
                    ]}
                    aria-label="Escalation policy"
                />
            </Field>

            <Field
                label="Additional metric conditions (AND)"
                hint="Every added condition must hold before the rule fires. Available on a service-scoped rule; the condition above stays the legacy first condition."
                optional
            >
                <div className="space-y-3">
                    {conditions.map((draft, index) => (
                        <div
                            key={String(index)}
                            className="grid gap-2 sm:grid-cols-[2fr_1.3fr_1fr_1fr_auto]"
                        >
                            <TextInput
                                value={draft.metric}
                                placeholder="container.cpu"
                                aria-label={`Condition ${String(index + 1)} metric`}
                                onChange={(event) => {
                                    const next = [...conditions]
                                    next[index] = {
                                        ...draft,
                                        metric: event.target.value,
                                    }
                                    setConditions(next)
                                }}
                                autoComplete="off"
                                mono
                            />
                            <Select
                                value={draft.comparator}
                                onValueChange={(value) => {
                                    const next = [...conditions]
                                    next[index] = {
                                        ...draft,
                                        comparator:
                                            value as AlertRuleComparator,
                                    }
                                    setConditions(next)
                                }}
                                options={COMPARATORS.filter(
                                    (entry) => entry.value !== 'none'
                                )}
                                aria-label={`Condition ${String(index + 1)} comparison`}
                            />
                            <TextInput
                                type="number"
                                value={draft.threshold}
                                placeholder="Threshold"
                                aria-label={`Condition ${String(index + 1)} threshold`}
                                onChange={(event) => {
                                    const next = [...conditions]
                                    next[index] = {
                                        ...draft,
                                        threshold: event.target.value,
                                    }
                                    setConditions(next)
                                }}
                                autoComplete="off"
                            />
                            <TextInput
                                type="number"
                                min={0}
                                value={draft.durationSeconds}
                                placeholder="For (s)"
                                aria-label={`Condition ${String(index + 1)} duration seconds`}
                                onChange={(event) => {
                                    const next = [...conditions]
                                    next[index] = {
                                        ...draft,
                                        durationSeconds: event.target.value,
                                    }
                                    setConditions(next)
                                }}
                            />
                            <Button
                                type="button"
                                variant="quiet"
                                size="sm"
                                onClick={() => {
                                    setConditions(
                                        conditions.filter(
                                            (_, position) => position !== index
                                        )
                                    )
                                }}
                            >
                                Remove
                            </Button>
                        </div>
                    ))}
                    <Button
                        type="button"
                        variant="quiet"
                        size="sm"
                        onClick={() => {
                            setConditions([
                                ...conditions,
                                {
                                    metric: '',
                                    comparator: 'gt',
                                    threshold: '',
                                    durationSeconds: '0',
                                },
                            ])
                        }}
                    >
                        Add condition
                    </Button>
                </div>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Routing"
                    hint="A rule without explicit channels sends to every channel that accepts the event."
                >
                    <Switch
                        checked={allChannels}
                        onCheckedChange={setAllChannels}
                        label="Every accepting channel"
                    />
                </Field>
                <Field
                    label="Cooldown (seconds)"
                    hint="Minimum time between two pages for the same resource."
                >
                    <TextInput
                        type="number"
                        min={0}
                        value={cooldownSeconds}
                        onChange={(event) => {
                            setCooldownSeconds(event.target.value)
                        }}
                    />
                </Field>
                <Field label="Enabled">
                    <Switch
                        checked={enabled}
                        onCheckedChange={setEnabled}
                        label="Enabled"
                    />
                </Field>
                <Field
                    label="Labels"
                    hint="key=value pairs a label silence can match, e.g. team=database."
                    optional
                >
                    <TextInput
                        value={labels}
                        onChange={(event) => {
                            setLabels(event.target.value)
                        }}
                        placeholder="team=database, tier=critical"
                        autoComplete="off"
                    />
                </Field>
            </div>

            {allChannels ? null : (
                <Field
                    label="Channels"
                    hint="Only these channels receive the rule's match."
                >
                    {overview.channels.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No channel exists yet. Add one under Settings →
                            Integrations → Notifications.
                        </p>
                    ) : (
                        <div className="grid gap-2 sm:grid-cols-2">
                            {overview.channels.map((channel) => (
                                <Checkbox
                                    key={channel.id}
                                    checked={channelIds.includes(channel.id)}
                                    onCheckedChange={(checked) => {
                                        setChannelIds((current) =>
                                            checked
                                                ? [...current, channel.id]
                                                : current.filter(
                                                      (id) => id !== channel.id
                                                  )
                                        )
                                    }}
                                    label={`${channel.name} (${channel.kind})`}
                                />
                            ))}
                        </div>
                    )}
                </Field>
            )}
        </FormSheet>
    )
}
