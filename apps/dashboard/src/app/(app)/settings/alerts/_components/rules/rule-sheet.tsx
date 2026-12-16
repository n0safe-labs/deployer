'use client'

import { useState } from 'react'

import type {
    AlertRule,
    AlertRuleCondition,
    AlertRuleConditionInput,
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
    InlineAlert,
    Select,
    Switch,
    TextInput,
    errorMessage,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/alerts/copy'
import {
    MAX_RULE_CONDITIONS,
    comparatorOptions,
    conditionDraftIsComplete,
    conditionDraftsFromRule,
    dryRunRefusalOf,
    emptyConditionDraft,
    legacyConditionSummaryOf,
    ruleTypeOptions,
    scopeOptions,
    severityOptions,
    signalKeyHint,
    signalKeyPlaceholder,
    signalKindOptions,
    toConditionInput,
    type ConditionDraft,
    type RuleMode,
} from '@/domains/alerts/model'

import {
    useCreateAlertRule,
    useDryRunAlertRule,
    useUpdateAlertRule,
} from '../alert-control-hooks'
import { RuleDryRunResultView } from './rule-dry-run-result'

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
    const [mode, setMode] = useState<RuleMode>(
        rule === null || rule.condition.kind === 'event' ? 'event' : 'signal'
    )
    const [eventType, setEventType] = useState(
        rule?.condition.eventType ?? overview.events[0]?.type ?? ''
    )
    const [conditions, setConditions] = useState<ConditionDraft[]>(() => [
        ...conditionDraftsFromRule(rule),
    ])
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
    const preview = useDryRunAlertRule()
    const pending = create.isPending || update.isPending
    const error = create.error ?? update.error ?? null

    const updateCondition = (
        index: number,
        patch: Partial<ConditionDraft>
    ): void => {
        setConditions((current) =>
            current.map((draft, position) =>
                position === index ? { ...draft, ...patch } : draft
            )
        )
    }

    const changeMode = (value: string): void => {
        const next = value as RuleMode
        setMode(next)
        if (next === 'signal' && conditions.length === 0) {
            setConditions([emptyConditionDraft()])
        }
    }

    const buildPayload = (): AlertRuleCreate | null => {
        setFormError(null)
        const trimmedName = name.trim()
        if (trimmedName === '') {
            setFormError(copy.ruleSheet.errors.name)
            return null
        }
        if (scope === 'project' && projectId.trim() === '') {
            setFormError(copy.ruleSheet.errors.projectId)
            return null
        }
        if (scope === 'service' && serviceId.trim() === '') {
            setFormError(copy.ruleSheet.errors.serviceId)
            return null
        }

        let condition: AlertRuleCondition | undefined
        let conditionList: AlertRuleConditionInput[]
        if (mode === 'event') {
            if (eventType.trim() === '') {
                setFormError(copy.ruleSheet.errors.eventType)
                return null
            }
            condition = {
                kind: 'event',
                eventType: eventType.trim(),
                metric: null,
                comparator: null,
                threshold: null,
                durationSeconds: 0,
            }
            // An explicit empty list clears any AND rows when a signal rule is
            // edited into an event rule; event rules need `condition` only.
            conditionList = []
        } else {
            if (conditions.length === 0) {
                setFormError(copy.ruleSheet.errors.noConditions)
                return null
            }
            if (conditions.length > MAX_RULE_CONDITIONS) {
                setFormError(copy.ruleSheet.errors.tooManyConditions)
                return null
            }
            if (!conditions.some((draft) => draft.enabled)) {
                setFormError(copy.ruleSheet.errors.noEnabledCondition)
                return null
            }
            for (const [index, draft] of conditions.entries()) {
                if (!conditionDraftIsComplete(draft)) {
                    setFormError(
                        copy.ruleSheet.errors.incompleteCondition(index + 1)
                    )
                    return null
                }
            }
            conditionList = conditions.map(toConditionInput)
            condition = legacyConditionSummaryOf(conditions)
        }

        const payload: AlertRuleCreate = {
            name: trimmedName,
            description: description.trim() === '' ? null : description.trim(),
            scope,
            projectId: scope === 'project' ? projectId.trim() : null,
            serviceId: scope === 'service' ? serviceId.trim() : null,
            environmentId:
                environmentId.trim() === '' ? null : environmentId.trim(),
            ...(condition === undefined ? {} : { condition }),
            conditions: conditionList,
            escalationPolicyId:
                escalationPolicyId === '' ? null : escalationPolicyId,
            severity,
            routing: { channelIds, allChannels },
            labels: parseLabels(labels),
            cooldownSeconds: Math.max(0, Number(cooldownSeconds) || 0),
            enabled,
        }
        return payload
    }

    const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
        event.preventDefault()
        const payload = buildPayload()
        if (payload === null) return
        if (rule === null) create.mutate(payload)
        else update.mutate({ id: rule.id, body: payload })
    }

    const runPreview = (): void => {
        const payload = buildPayload()
        if (payload === null) return
        preview.mutate({ rule: payload })
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={
                rule === null
                    ? copy.ruleSheet.titleAdd
                    : copy.ruleSheet.titleEdit(rule.name)
            }
            description={copy.ruleSheet.description}
            submitLabel={
                rule === null
                    ? copy.ruleSheet.submitAdd
                    : copy.ruleSheet.submitSave
            }
            pending={pending}
            error={
                formError ?? (error === null ? undefined : errorMessage(error))
            }
            onSubmit={submit}
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label={copy.ruleSheet.fields.name.label} required>
                    <TextInput
                        value={name}
                        onChange={(event) => {
                            setName(event.target.value)
                        }}
                        placeholder={copy.ruleSheet.placeholders.name}
                        autoComplete="off"
                    />
                </Field>
                <Field label={copy.ruleSheet.fields.severity.label} required>
                    <Select
                        value={severity}
                        onValueChange={(value) => {
                            setSeverity(value as AlertRuleSeverity)
                        }}
                        options={severityOptions}
                    />
                </Field>
                <Field label={copy.ruleSheet.fields.scope.label} required>
                    <Select
                        value={scope}
                        onValueChange={(value) => {
                            setScope(value as AlertRuleScope)
                        }}
                        options={scopeOptions}
                    />
                </Field>
                <Field
                    label={copy.ruleSheet.fields.environmentId.label}
                    hint={copy.ruleSheet.fields.environmentId.hint}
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
                    <Field
                        label={copy.ruleSheet.fields.projectId.label}
                        required
                    >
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
                    <Field
                        label={copy.ruleSheet.fields.serviceId.label}
                        required
                    >
                        <TextInput
                            value={serviceId}
                            onChange={(event) => {
                                setServiceId(event.target.value)
                            }}
                            autoComplete="off"
                        />
                    </Field>
                ) : null}
                <Field label={copy.ruleSheet.fields.description.label} optional>
                    <TextInput
                        value={description}
                        onChange={(event) => {
                            setDescription(event.target.value)
                        }}
                        placeholder={copy.ruleSheet.placeholders.description}
                        autoComplete="off"
                    />
                </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label={copy.ruleSheet.fields.ruleType.label}
                    hint={copy.ruleSheet.fields.ruleType.hint}
                    required
                >
                    <Select
                        value={mode}
                        onValueChange={changeMode}
                        options={ruleTypeOptions}
                    />
                </Field>
                {mode === 'event' ? (
                    <Field
                        label={copy.ruleSheet.fields.eventType.label}
                        hint={copy.ruleSheet.fields.eventType.hint}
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
                ) : null}
            </div>

            {mode === 'signal' ? (
                <Field
                    label={copy.ruleSheet.fields.conditions.label}
                    hint={copy.ruleSheet.fields.conditions.hint}
                    required
                >
                    <div className="space-y-3">
                        {conditions.map((draft, index) => (
                            <div
                                key={String(index)}
                                className="border-border space-y-2 rounded-lg border p-3"
                            >
                                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1.8fr_1fr_0.8fr_0.8fr_auto] lg:items-center">
                                    <Select
                                        value={draft.kind}
                                        onValueChange={(value) => {
                                            updateCondition(index, {
                                                kind: value as ConditionDraft['kind'],
                                            })
                                        }}
                                        options={signalKindOptions}
                                        aria-label={copy.ruleSheet.condition.kindAria(
                                            index + 1
                                        )}
                                    />
                                    <TextInput
                                        value={draft.metric}
                                        placeholder={signalKeyPlaceholder(
                                            draft.kind
                                        )}
                                        aria-label={copy.ruleSheet.condition.metricAria(
                                            index + 1
                                        )}
                                        onChange={(event) => {
                                            updateCondition(index, {
                                                metric: event.target.value,
                                            })
                                        }}
                                        autoComplete="off"
                                        mono
                                    />
                                    <Select
                                        value={draft.comparator}
                                        onValueChange={(value) => {
                                            updateCondition(index, {
                                                comparator:
                                                    value as ConditionDraft['comparator'],
                                            })
                                        }}
                                        options={comparatorOptions}
                                        aria-label={copy.ruleSheet.condition.comparatorAria(
                                            index + 1
                                        )}
                                    />
                                    <TextInput
                                        type="number"
                                        value={draft.threshold}
                                        placeholder={
                                            copy.ruleSheet.placeholders
                                                .threshold
                                        }
                                        aria-label={copy.ruleSheet.condition.thresholdAria(
                                            index + 1
                                        )}
                                        onChange={(event) => {
                                            updateCondition(index, {
                                                threshold: event.target.value,
                                            })
                                        }}
                                        autoComplete="off"
                                    />
                                    <TextInput
                                        type="number"
                                        min={0}
                                        value={draft.durationSeconds}
                                        placeholder={
                                            copy.ruleSheet.placeholders.duration
                                        }
                                        aria-label={copy.ruleSheet.condition.durationAria(
                                            index + 1
                                        )}
                                        onChange={(event) => {
                                            updateCondition(index, {
                                                durationSeconds:
                                                    event.target.value,
                                            })
                                        }}
                                    />
                                    <Button
                                        type="button"
                                        variant="quiet"
                                        size="sm"
                                        onClick={() => {
                                            setConditions((current) =>
                                                current.filter(
                                                    (_, position) =>
                                                        position !== index
                                                )
                                            )
                                        }}
                                    >
                                        {copy.ruleSheet.condition.remove}
                                    </Button>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <Checkbox
                                        checked={draft.enabled}
                                        onCheckedChange={(checked) => {
                                            updateCondition(index, {
                                                enabled: checked,
                                            })
                                        }}
                                        label={copy.ruleSheet.condition.enabled(
                                            index + 1
                                        )}
                                    />
                                    <p className="text-muted-foreground text-xs">
                                        {signalKeyHint(draft.kind, scope)}
                                    </p>
                                </div>
                            </div>
                        ))}
                        <Button
                            type="button"
                            variant="quiet"
                            size="sm"
                            disabled={conditions.length >= MAX_RULE_CONDITIONS}
                            onClick={() => {
                                setConditions((current) => [
                                    ...current,
                                    emptyConditionDraft(),
                                ])
                            }}
                        >
                            {copy.ruleSheet.condition.add}
                        </Button>
                    </div>
                </Field>
            ) : null}

            <div className="border-border space-y-3 rounded-lg border p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                        <p className="text-sm font-medium">
                            {copy.dryRun.sectionTitle}
                        </p>
                        <p className="text-muted-foreground text-sm">
                            {copy.dryRun.sectionHint}
                        </p>
                    </div>
                    <Button
                        type="button"
                        variant="secondary"
                        loading={preview.isPending}
                        onClick={runPreview}
                    >
                        {copy.dryRun.button}
                    </Button>
                </div>
                {preview.error === null ? null : dryRunRefusalOf(
                      preview.error
                  ) !== null ? (
                    <InlineAlert
                        tone="warn"
                        title={
                            dryRunRefusalOf(preview.error)?.title ??
                            copy.dryRun.refused.title
                        }
                    >
                        <p>
                            {copy.dryRun.refused.reason(
                                dryRunRefusalOf(preview.error)?.reason ??
                                    'event_rule_not_dry_runnable'
                            )}
                        </p>
                        <p>
                            {copy.dryRun.refused.manualPath(
                                dryRunRefusalOf(preview.error)?.manualPath ??
                                    copy.dryRun.refused.fallback
                            )}
                        </p>
                        <p>{copy.dryRun.refused.fallback}</p>
                    </InlineAlert>
                ) : (
                    <InlineAlert tone="danger" title={copy.dryRun.errorTitle}>
                        {errorMessage(preview.error)}
                    </InlineAlert>
                )}
                {preview.data !== undefined && !preview.isPending ? (
                    <RuleDryRunResultView result={preview.data} />
                ) : null}
            </div>

            <Field
                label={copy.ruleSheet.fields.escalationPolicy.label}
                hint={copy.ruleSheet.fields.escalationPolicy.hint}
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
                        {
                            value: 'default',
                            label: copy.ruleSheet.placeholders
                                .escalationDefault,
                        },
                        ...overview.escalationPolicies.map((policy) => ({
                            value: policy.id,
                            label: policy.isDefault
                                ? `${policy.name} ${copy.ruleSheet.placeholders.escalationDefaultSuffix}`
                                : policy.name,
                        })),
                    ]}
                    aria-label={copy.ruleSheet.fields.escalationPolicy.label}
                />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label={copy.ruleSheet.fields.routing.label}
                    hint={copy.ruleSheet.fields.routing.hint}
                >
                    <Switch
                        checked={allChannels}
                        onCheckedChange={setAllChannels}
                        label={
                            copy.ruleSheet.placeholders.everyAcceptingChannel
                        }
                    />
                </Field>
                <Field
                    label={copy.ruleSheet.fields.cooldown.label}
                    hint={copy.ruleSheet.fields.cooldown.hint}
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
                <Field label={copy.ruleSheet.fields.enabled.label}>
                    <Switch
                        checked={enabled}
                        onCheckedChange={setEnabled}
                        label={copy.ruleSheet.fields.enabled.label}
                    />
                </Field>
                <Field
                    label={copy.ruleSheet.fields.labels.label}
                    hint={copy.ruleSheet.fields.labels.hint}
                    optional
                >
                    <TextInput
                        value={labels}
                        onChange={(event) => {
                            setLabels(event.target.value)
                        }}
                        placeholder={copy.ruleSheet.placeholders.labels}
                        autoComplete="off"
                    />
                </Field>
            </div>

            {allChannels ? null : (
                <Field
                    label={copy.ruleSheet.fields.channels.label}
                    hint={copy.ruleSheet.fields.channels.hint}
                >
                    {overview.channels.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            {copy.ruleSheet.placeholders.channelsEmpty}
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
                                    label={copy.ruleSheet.placeholders.channelOption(
                                        channel.name,
                                        channel.kind
                                    )}
                                />
                            ))}
                        </div>
                    )}
                </Field>
            )}
        </FormSheet>
    )
}
