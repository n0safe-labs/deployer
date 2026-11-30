'use client'

import { useState } from 'react'

import {
    useAddPresets,
    useAlertRules,
    useCreateSilence,
    useDeleteRule,
    useExpireSilence,
    useSaveRule,
    useSendTestAlert,
    useSilences,
    useToggleRule,
} from '@/domains/alerts/hooks'
import {
    describeScope,
    RULE_PRESETS,
    type AlertMetric,
    type AlertOperator,
    type AlertSeverity,
} from '@/domains/alerts/model'
import type { AlertRule, AlertRuleInput, Silence } from '@/domains/alerts/mock-data'
import { AppLink } from '@/lib/app-link'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'
import { PreviewNote } from '@/mocks/preview-note'

import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Section,
    SegmentedControl,
    Select,
    Skeleton,
    StatusMark,
    Switch,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

/**
 * Alerts: the rules that watch the platform, and the silences that pause them.
 *
 * There is no alerts procedure yet, so rules and silences are sample data behind
 * hooks shaped like the ones they will replace. Where an alert is DELIVERED is a
 * real screen: the notification channels under Integrations.
 */

const TABS = ['rules', 'silences'] as const
type Tab = (typeof TABS)[number]

const TAB_LABEL: Record<Tab, string> = { rules: 'Rules', silences: 'Silences' }
const VIEW = { tab: param.oneOf(TABS, 'rules') }

const METRICS: readonly { value: AlertMetric; label: string }[] = [
    { value: 'cpu', label: 'CPU %' },
    { value: 'memory', label: 'Memory %' },
    { value: 'disk', label: 'Disk %' },
    { value: 'error_rate', label: 'Error rate %' },
    { value: 'p95_latency', label: 'p95 latency (ms)' },
    { value: 'health_check_failing', label: 'Health check failing' },
    { value: 'release_failed', label: 'Release failed' },
    { value: 'certificate_expiring', label: 'Certificate expiring' },
]

const OPERATORS: readonly { value: AlertOperator; label: string }[] = [
    { value: 'above', label: 'is above' },
    { value: 'below', label: 'is below' },
]

const SEVERITIES: readonly { value: AlertSeverity; label: string }[] = [
    { value: 'warn', label: 'Warning' },
    { value: 'critical', label: 'Critical' },
]

const SEVERITY_TONE: Record<AlertSeverity, 'motion' | 'fault'> = {
    warn: 'motion',
    critical: 'fault',
}

function ruleFrom(rule: AlertRule): AlertRuleInput {
    return {
        name: rule.name,
        metric: rule.metric,
        operator: rule.operator,
        threshold: rule.threshold,
        durationMinutes: rule.durationMinutes,
        scope: rule.scope,
        severity: rule.severity,
        allChannels: rule.allChannels,
        channelIds: rule.channelIds,
        renotifyMinutes: rule.renotifyMinutes,
        autoResolve: rule.autoResolve,
        enabled: rule.enabled,
    }
}

function RuleForm({
    initial,
    onSubmit,
    onCancel,
}: {
    initial: AlertRuleInput
    onSubmit: (input: AlertRuleInput) => void
    onCancel: () => void
}) {
    const [draft, setDraft] = useState<AlertRuleInput>(initial)
    const [problem, setProblem] = useState<string | null>(null)
    const set = (patch: Partial<AlertRuleInput>) => {
        setDraft((current) => ({ ...current, ...patch }))
    }

    return (
        <div className="space-y-4">
            {problem === null ? null : (
                <InlineAlert tone="danger" title="Check the rule">
                    {problem}
                </InlineAlert>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-sm">
                    <span className="font-medium">Name</span>
                    <TextInput
                        value={draft.name}
                        onChange={(event) => set({ name: event.target.value })}
                        placeholder="High CPU"
                    />
                </label>
                <label className="space-y-1 text-sm">
                    <span className="font-medium">Severity</span>
                    <Select
                        value={draft.severity}
                        onValueChange={(value) => set({ severity: value as AlertSeverity })}
                        options={SEVERITIES}
                    />
                </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
                <label className="space-y-1 text-sm">
                    <span className="font-medium">Metric</span>
                    <Select
                        value={draft.metric}
                        onValueChange={(value) => set({ metric: value as AlertMetric })}
                        options={METRICS}
                    />
                </label>
                <label className="space-y-1 text-sm">
                    <span className="font-medium">Condition</span>
                    <Select
                        value={draft.operator}
                        onValueChange={(value) => set({ operator: value as AlertOperator })}
                        options={OPERATORS}
                    />
                </label>
                <label className="space-y-1 text-sm">
                    <span className="font-medium">Threshold</span>
                    <TextInput
                        type="number"
                        value={String(draft.threshold)}
                        onChange={(event) => set({ threshold: Number(event.target.value) })}
                    />
                </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-sm">
                    <span className="font-medium">For (minutes above the threshold)</span>
                    <TextInput
                        type="number"
                        min={0}
                        value={String(draft.durationMinutes)}
                        onChange={(event) =>
                            set({ durationMinutes: Number(event.target.value) })
                        }
                    />
                </label>
                <label className="space-y-1 text-sm">
                    <span className="font-medium">Re-notify every (minutes)</span>
                    <TextInput
                        type="number"
                        min={0}
                        value={String(draft.renotifyMinutes)}
                        onChange={(event) =>
                            set({ renotifyMinutes: Number(event.target.value) })
                        }
                    />
                </label>
            </div>

            <label className="flex items-center justify-between gap-4 text-sm">
                <span>
                    Resolve on its own
                    <span className="text-muted-foreground block text-xs">
                        The alert closes when the metric returns under the threshold, instead of
                        staying until someone acknowledges it.
                    </span>
                </span>
                <Switch
                    checked={draft.autoResolve}
                    onCheckedChange={(checked) => set({ autoResolve: checked })}
                    aria-label="Resolve on its own"
                />
            </label>

            <div className="flex justify-end gap-2">
                <Button size="sm" variant="quiet" onClick={onCancel}>
                    Cancel
                </Button>
                <Button
                    size="sm"
                    onClick={() => {
                        if (draft.name.trim() === '') {
                            setProblem('Give the rule a name.')
                            return
                        }
                        if (!Number.isFinite(draft.threshold)) {
                            setProblem('The threshold has to be a number.')
                            return
                        }
                        setProblem(null)
                        onSubmit(draft)
                    }}
                >
                    Save rule
                </Button>
            </div>
        </div>
    )
}

function RulesTab() {
    const rules = useAlertRules()
    const presets = useAddPresets()
    const save = useSaveRule()
    const toggle = useToggleRule()
    const remove = useDeleteRule()
    const test = useSendTestAlert()
    const [editing, setEditing] = useState<AlertRule | null>(null)
    const [creating, setCreating] = useState(false)

    if (rules.isError && rules.data === undefined) {
        return <ReadError what="the alert rules" onRetry={() => void rules.refetch()} />
    }
    const rows = rules.data ?? []
    const existing = new Set(rows.map((rule) => rule.metric))
    const available = RULE_PRESETS.filter((preset) => !existing.has(preset.metric))

    return (
        <div className="space-y-6">
            <Section
                title="Rules"
                description="A rule watches one metric and fires when it stays past its threshold."
                actions={
                    <Button size="sm" onClick={() => setCreating(true)} disabled={creating}>
                        New rule
                    </Button>
                }
            >
                {creating ? (
                    <Panel title="New rule" className="mb-4">
                        <RuleForm
                            initial={{
                                name: '',
                                metric: 'cpu',
                                operator: 'above',
                                threshold: 85,
                                durationMinutes: 5,
                                scope: { kind: 'all' },
                                severity: 'warn',
                                allChannels: true,
                                channelIds: [],
                                renotifyMinutes: 240,
                                autoResolve: true,
                            }}
                            onSubmit={(input) =>
                                save.mutate({ input }, { onSuccess: () => setCreating(false) })
                            }
                            onCancel={() => setCreating(false)}
                        />
                    </Panel>
                ) : null}

                {editing !== null ? (
                    <Panel title={`Edit ${editing.name}`} className="mb-4">
                        <RuleForm
                            initial={ruleFrom(editing)}
                            onSubmit={(input) =>
                                save.mutate(
                                    { id: editing.id, input },
                                    { onSuccess: () => setEditing(null) }
                                )
                            }
                            onCancel={() => setEditing(null)}
                        />
                    </Panel>
                ) : null}

                {rules.isPending ? (
                    <Skeleton className="h-40 w-full" />
                ) : rows.length === 0 ? (
                    <EmptyState
                        title="No alert rules"
                        hint="Start from a common rule below, or write your own."
                    />
                ) : (
                    <DataTable
                        caption="Alert rules"
                        rows={rows}
                        getRowId={(rule) => rule.id}
                        columns={[
                            {
                                id: 'name',
                                header: 'Rule',
                                primary: true,
                                cell: (rule) => (
                                    <span className="flex flex-col">
                                        <span className="font-medium">{rule.name}</span>
                                        <span className="text-muted-foreground text-xs">
                                            {describeScope(rule.scope)}
                                        </span>
                                    </span>
                                ),
                            },
                            {
                                id: 'condition',
                                header: 'Fires when',
                                cell: (rule) => (
                                    <span className="font-mono text-xs">
                                        {METRICS.find((entry) => entry.value === rule.metric)
                                            ?.label ?? rule.metric}{' '}
                                        {rule.operator} {rule.threshold} for{' '}
                                        {rule.durationMinutes}m
                                    </span>
                                ),
                            },
                            {
                                id: 'severity',
                                header: 'Severity',
                                cell: (rule) => (
                                    <StatusMark
                                        tone={SEVERITY_TONE[rule.severity]}
                                        word={rule.severity}
                                    />
                                ),
                            },
                            {
                                id: 'last',
                                header: 'Last fired',
                                cell: (rule) =>
                                    rule.lastTriggeredAt === null ? (
                                        <span className="text-muted-foreground text-sm">Never</span>
                                    ) : (
                                        <Time value={rule.lastTriggeredAt} />
                                    ),
                            },
                            {
                                id: 'enabled',
                                header: 'On',
                                cell: (rule) => (
                                    <Switch
                                        checked={rule.enabled}
                                        aria-label={`Enable ${rule.name}`}
                                        onCheckedChange={(checked) =>
                                            toggle.mutate({
                                                id: rule.id,
                                                name: rule.name,
                                                enabled: checked,
                                            })
                                        }
                                    />
                                ),
                            },
                            {
                                id: 'actions',
                                header: '',
                                cell: (rule) => (
                                    <span className="flex justify-end gap-1">
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            onClick={() => test.mutate({ name: rule.name })}
                                        >
                                            Test
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            onClick={() => setEditing(rule)}
                                        >
                                            Edit
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            onClick={() => remove.mutate({ id: rule.id, name: rule.name })}
                                        >
                                            Delete
                                        </Button>
                                    </span>
                                ),
                            },
                        ]}
                    />
                )}
            </Section>

            {available.length > 0 ? (
                <Section
                    title="Common rules"
                    description="One click each. They apply to every service in the platform."
                >
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {available.map((preset) => (
                            <Panel key={preset.id} title={preset.name}>
                                <p className="text-muted-foreground text-sm">
                                    {preset.description}
                                </p>
                                <p className="text-muted-foreground mt-2 font-mono text-xs">
                                    {METRICS.find((entry) => entry.value === preset.metric)
                                        ?.label ?? preset.metric}{' '}
                                    {preset.operator} {preset.threshold} for{' '}
                                    {preset.durationMinutes}m
                                </p>
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    className="mt-3"
                                    disabled={presets.isPending}
                                    onClick={() => presets.mutate([preset.id])}
                                >
                                    Add rule
                                </Button>
                            </Panel>
                        ))}
                    </div>
                </Section>
            ) : null}
        </div>
    )
}

function SilencesTab() {
    const silences = useSilences()
    const create = useCreateSilence()
    const expire = useExpireSilence()
    const [reason, setReason] = useState('')
    const [minutes, setMinutes] = useState('60')

    if (silences.isError && silences.data === undefined) {
        return <ReadError what="the silences" onRetry={() => void silences.refetch()} />
    }
    const rows: Silence[] = silences.data ?? []
    const active = rows.filter((row) => row.expiredAt === null && new Date(row.until) > new Date())
    const past = rows.filter((row) => !active.includes(row))

    return (
        <div className="space-y-6">
            <Section
                title="Silence alerts"
                description="A silence pauses delivery for its window. The rule keeps evaluating; nothing is sent."
            >
                <Panel title="New silence">
                    <div className="grid gap-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
                        <label className="space-y-1 text-sm">
                            <span className="font-medium">Reason</span>
                            <TextInput
                                value={reason}
                                onChange={(event) => setReason(event.target.value)}
                                placeholder="Deploying a migration — expect noise"
                            />
                        </label>
                        <label className="space-y-1 text-sm">
                            <span className="font-medium">For (minutes)</span>
                            <TextInput
                                type="number"
                                min={1}
                                value={minutes}
                                onChange={(event) => setMinutes(event.target.value)}
                            />
                        </label>
                        <Button
                            size="sm"
                            disabled={create.isPending || reason.trim() === ''}
                            onClick={() => {
                                create.mutate(
                                    {
                                        scope: { kind: 'all' },
                                        reason: reason.trim(),
                                        minutes: Math.max(1, Number(minutes) || 60),
                                    },
                                    { onSuccess: () => setReason('') }
                                )
                            }}
                        >
                            Silence
                        </Button>
                    </div>
                </Panel>
            </Section>

            <Section title="Active" description="No alert is delivered while these windows run.">
                {silences.isPending ? (
                    <Skeleton className="h-32 w-full" />
                ) : active.length === 0 ? (
                    <EmptyState
                        title="Nothing is silenced"
                        hint="Alerts are delivered as their rules fire."
                    />
                ) : (
                    <div className="space-y-3">
                        {active.map((row) => (
                            <Panel key={row.id} title={row.reason}>
                                <KeyValueList
                                    items={[
                                        { label: 'Scope', value: describeScope(row.scope) },
                                        {
                                            label: 'Until',
                                            value: <Time value={row.until} />,
                                        },
                                    ]}
                                />
                                <Button
                                    size="sm"
                                    variant="quiet"
                                    className="mt-3"
                                    onClick={() => expire.mutate({ id: row.id })}
                                >
                                    End now
                                </Button>
                            </Panel>
                        ))}
                    </div>
                )}
            </Section>

            {past.length === 0 ? null : (
                <Section title="Ended" description="The last silences, kept for the audit trail.">
                    <DataTable
                        caption="Ended silences"
                        rows={past}
                        getRowId={(row) => row.id}
                        columns={[
                            { id: 'reason', header: 'Reason', primary: true, cell: (row) => row.reason },
                            { id: 'scope', header: 'Scope', cell: (row) => describeScope(row.scope) },
                            { id: 'until', header: 'Ended', cell: (row) => <Time value={row.until} /> },
                        ]}
                    />
                </Section>
            )}
        </div>
    )
}

export default function AlertsPage() {
    const { state, set } = useUrlState(VIEW)
    return (
        <PageFrame>
            <PageHeader
                title="Alerts"
                description="Rules that watch the platform, and the windows where they stay quiet."
                meta={
                    <Badge>
                        <AppLink href="/settings/integrations/notifications">
                            Delivery: notification channels
                        </AppLink>
                    </Badge>
                }
            />
            <div className="mb-4">
                <SegmentedControl
                    aria-label="Alerts section"
                    value={state.tab}
                    onValueChange={(value) => set({ tab: value as Tab })}
                    options={TABS.map((entry) => ({ value: entry, label: TAB_LABEL[entry] }))}
                />
            </div>
            <PreviewNote what="The rules, their thresholds and the silences">
                <p>Delivery to notification channels is real; rules and silences are sample data.</p>
            </PreviewNote>
            <div className="mt-4">
                {state.tab === 'rules' ? <RulesTab /> : <SilencesTab />}
            </div>
        </PageFrame>
    )
}
