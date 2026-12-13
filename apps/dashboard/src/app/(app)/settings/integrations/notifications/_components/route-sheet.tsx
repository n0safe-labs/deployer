'use client'

import type {
    NotificationRoute,
    NotificationRouteCreate,
    NotificationRouteEscalationPolicyOption,
    NotificationRouteEventOption,
    NotificationRouteScope,
    NotificationRouteUpdate,
} from '@deployer/bff-contracts/modules/notifications'
import {
    Checkbox,
    Field,
    type FormErrors,
    FormSheet,
    Select,
    Switch,
    Textarea,
    TextInput,
    errorMessage,
    useFormState,
} from '@deployer/ui/dashboard'

import { useChannels } from '@/domains/integrations/hooks'
import { CHANNEL_KIND_LABEL } from '@/domains/integrations/model'

import { useCreateRoute, useUpdateRoute } from './hooks'
import {
    ROUTE_FLOORS,
    ROUTE_SCOPE_LABELS,
    ROUTE_SCOPES,
    severitiesForFloor,
    severityFloorFrom,
    type RouteFloor,
} from './model'

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type Values = {
    name: string
    description: string
    enabled: boolean
    scope: NotificationRouteScope
    targetId: string
    eventTypes: string[]
    minimumSeverity: RouteFloor
    channelIds: string[]
    cooldownSeconds: string
    escalationPolicyId: string
    acknowledgeWithinMinutes: string
    digestWindowMinutes: string
}

const TARGET_LABEL: Record<
    Exclude<NotificationRouteScope, 'platform'>,
    string
> = {
    project: 'Project id',
    service: 'Service id',
    environment: 'Environment id',
}

const TARGET_HINT: Record<
    Exclude<NotificationRouteScope, 'platform'>,
    string
> = {
    project: 'Every service in this project. Paste the project id.',
    service: 'One service. Paste the service id.',
    environment: 'Every service in this environment. Paste the environment id.',
}

function initialValues(route: NotificationRoute | null): Values {
    return {
        name: route?.name ?? '',
        description: route?.description ?? '',
        enabled: route?.enabled ?? true,
        scope: route?.scope ?? 'platform',
        targetId:
            route?.projectId ?? route?.serviceId ?? route?.environmentId ?? '',
        eventTypes: route?.eventTypes ?? [],
        minimumSeverity: severityFloorFrom(route?.severities ?? ['critical']),
        channelIds: route?.channelIds ?? [],
        cooldownSeconds: String(route?.cooldownSeconds ?? 900),
        escalationPolicyId: route?.escalationPolicyId ?? '',
        acknowledgeWithinMinutes: String(route?.acknowledgeWithinMinutes ?? 0),
        digestWindowMinutes: String(route?.digestWindowMinutes ?? 0),
    }
}

function toggle(
    list: readonly string[],
    value: string,
    checked: boolean
): string[] {
    return checked
        ? [...new Set([...list, value])]
        : list.filter((entry) => entry !== value)
}

/** A route the sheet is editing, or a new one. */
export function RouteSheet({
    open,
    route,
    events,
    policies,
    onOpenChange,
}: {
    open: boolean
    route: NotificationRoute | null
    events: readonly NotificationRouteEventOption[]
    policies: readonly NotificationRouteEscalationPolicyOption[]
    onOpenChange: (open: boolean) => void
}) {
    const editing = route !== null
    const channels = useChannels()
    const channelOptions = channels.data?.channels ?? []
    const create = useCreateRoute()
    const update = useUpdateRoute()

    const form = useFormState<Values>({
        initial: initialValues(route),
        validate: (values) => {
            const errors: FormErrors<Values> = {}
            if (values.name.trim() === '') errors.name = 'Enter a name'
            if (values.scope !== 'platform' && values.targetId.trim() === '')
                errors.targetId = `Enter the ${TARGET_LABEL[values.scope].toLowerCase()}`
            if (values.eventTypes.length === 0)
                errors.eventTypes = 'Choose at least one event'
            if (values.channelIds.length === 0)
                errors.channelIds = 'Choose at least one channel'
            const cooldown = Number(values.cooldownSeconds)
            if (!Number.isFinite(cooldown) || cooldown < 0)
                errors.cooldownSeconds = 'Use a whole number of seconds'
            const ack = Number(values.acknowledgeWithinMinutes)
            if (!Number.isFinite(ack) || ack < 0)
                errors.acknowledgeWithinMinutes =
                    'Use a whole number of minutes'
            if (ack > 0 && values.escalationPolicyId === '')
                errors.escalationPolicyId =
                    'A deadline needs an escalation policy'
            const digest = Number(values.digestWindowMinutes)
            if (!Number.isFinite(digest) || digest < 0)
                errors.digestWindowMinutes = 'Use a whole number of minutes'
            return errors
        },
    })
    const mutation = editing ? update : create

    const close = (next: boolean) => {
        if (!next) {
            form.reset()
            create.reset()
            update.reset()
        }
        onOpenChange(next)
    }

    const submit = form.submit((values) => {
        const body: NotificationRouteCreate = {
            name: values.name.trim(),
            description:
                values.description.trim() === ''
                    ? null
                    : values.description.trim(),
            enabled: values.enabled,
            scope: values.scope,
            projectId:
                values.scope === 'project' ? values.targetId.trim() : null,
            serviceId:
                values.scope === 'service' ? values.targetId.trim() : null,
            environmentId:
                values.scope === 'environment' ? values.targetId.trim() : null,
            eventTypes: values.eventTypes,
            severities: severitiesForFloor(values.minimumSeverity),
            channelIds: values.channelIds,
            cooldownSeconds: Math.max(
                0,
                Math.trunc(Number(values.cooldownSeconds))
            ),
            escalationPolicyId:
                values.escalationPolicyId === ''
                    ? null
                    : values.escalationPolicyId,
            acknowledgeWithinMinutes: Math.max(
                0,
                Math.trunc(Number(values.acknowledgeWithinMinutes))
            ),
            digestWindowMinutes: Math.max(
                0,
                Math.trunc(Number(values.digestWindowMinutes))
            ),
        }
        const done = {
            onSuccess: () => {
                close(false)
            },
        }
        if (route === null) {
            create.mutate(body, done)
            return
        }
        const patch: NotificationRouteUpdate = { ...body }
        update.mutate({ params: { id: route.id }, body: patch }, done)
    })

    const scope = form.values.scope
    const policyOptions = [
        { value: '', label: 'No escalation policy' },
        ...policies.map((policy) => ({
            value: policy.id,
            label: policy.enabled ? policy.name : `${policy.name} (off)`,
        })),
    ]

    return (
        <FormSheet
            open={open}
            onOpenChange={close}
            title={editing ? `Edit ${route.name}` : 'Add a routing rule'}
            description="A route says which events reach which channels for one scope. Saving projects it into the alert rules the dispatcher already evaluates; deleting the route removes only the rules it created."
            submitLabel={editing ? 'Save rule' : 'Add rule'}
            pending={mutation.isPending}
            error={mutation.error ? errorMessage(mutation.error) : undefined}
            onSubmit={submit}
            size="lg"
        >
            <Field label="Name" error={form.error('name')} required>
                <TextInput
                    {...form.bind('name')}
                    placeholder="Production pages"
                    autoComplete="off"
                />
            </Field>

            <Field
                label="Description"
                hint="What this route is for, so a later reader knows why it exists."
                optional
            >
                <Textarea
                    {...form.bind('description')}
                    rows={2}
                    placeholder="Pages the database team for production incidents."
                />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Scope"
                    hint="What the rule covers. One target, chosen below."
                >
                    <Select
                        value={scope}
                        onValueChange={(value) => {
                            const next = ROUTE_SCOPES.find(
                                (entry) => entry === value
                            )
                            if (next !== undefined)
                                form.setValues({ scope: next, targetId: '' })
                        }}
                        options={ROUTE_SCOPES.map((entry) => ({
                            value: entry,
                            label: ROUTE_SCOPE_LABELS[entry],
                        }))}
                    />
                </Field>
                <Field
                    label="Enabled"
                    hint="A switched-off route projects a disabled rule."
                >
                    <Switch
                        checked={form.values.enabled}
                        onCheckedChange={(enabled) => {
                            form.setValues({ enabled })
                        }}
                        label="Enabled"
                    />
                </Field>
            </div>

            {scope === 'platform' ? null : (
                <Field
                    label={TARGET_LABEL[scope]}
                    hint={TARGET_HINT[scope]}
                    error={form.error('targetId')}
                    required
                >
                    <TextInput
                        {...form.bind('targetId')}
                        mono
                        placeholder="00000000-0000-0000-0000-000000000000"
                        autoComplete="off"
                    />
                </Field>
            )}

            <Field
                label="Events"
                hint="One projected alert rule is written per event type. Planned events have no producer yet and cannot fire."
                error={form.error('eventTypes')}
                required
            >
                <div className="grid gap-2 sm:grid-cols-2">
                    {events.map((event) => {
                        const planned = event.producer !== 'live'
                        return (
                            <Checkbox
                                key={event.type}
                                checked={form.values.eventTypes.includes(
                                    event.type
                                )}
                                disabled={planned}
                                onCheckedChange={(checked) => {
                                    form.setValues({
                                        eventTypes: toggle(
                                            form.values.eventTypes,
                                            event.type,
                                            checked
                                        ),
                                    })
                                }}
                                label={event.type}
                                description={
                                    planned
                                        ? 'Planned: no producer yet'
                                        : event.severity
                                }
                            />
                        )
                    })}
                </div>
            </Field>

            <Field
                label="Minimum severity"
                hint="The projected alert rule uses the chosen level as its floor, so warning and above delivers warning and critical but not info. A recovery is never held back by the floor."
                required
            >
                <Select
                    value={form.values.minimumSeverity}
                    onValueChange={(value) => {
                        const next = ROUTE_FLOORS.find(
                            (floor) => floor.value === value
                        )
                        if (next !== undefined)
                            form.setValues({ minimumSeverity: next.value })
                    }}
                    options={ROUTE_FLOORS.map((floor) => ({
                        value: floor.value,
                        label: floor.label,
                    }))}
                />
            </Field>

            <Field
                label="Channels"
                hint="A channel that needs setup still saves; its readiness is reported instead of pretending it delivers."
                error={form.error('channelIds')}
                required
            >
                <div className="grid gap-2 sm:grid-cols-2">
                    {channelOptions.map((channel) => (
                        <Checkbox
                            key={channel.id}
                            checked={form.values.channelIds.includes(
                                channel.id
                            )}
                            onCheckedChange={(checked) => {
                                form.setValues({
                                    channelIds: toggle(
                                        form.values.channelIds,
                                        channel.id,
                                        checked
                                    ),
                                })
                            }}
                            label={channel.name}
                            description={`${CHANNEL_KIND_LABEL[channel.kind]}${
                                channel.configured ? '' : ' · needs setup'
                            }`}
                        />
                    ))}
                </div>
                {channelOptions.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        Add a channel above first. A rule with no channel cannot
                        deliver.
                    </p>
                ) : null}
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Escalation policy"
                    hint="The policy binding is written for the existing worker; the worker does not read alert_rule_escalation_bindings yet, so it still pages its configured default/bound policy. A deadline needs a policy."
                    error={form.error('escalationPolicyId')}
                >
                    <Select
                        value={form.values.escalationPolicyId}
                        onValueChange={(value) => {
                            form.setValues({ escalationPolicyId: value })
                        }}
                        options={policyOptions}
                    />
                </Field>
                <Field
                    label="Cooldown (seconds)"
                    hint="Minimum time between two notifications for the same resource."
                    error={form.error('cooldownSeconds')}
                >
                    <TextInput
                        {...form.bind('cooldownSeconds')}
                        type="number"
                        min={0}
                        inputMode="numeric"
                    />
                </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Acknowledge within (minutes)"
                    hint="0 disables the deadline. A matching event opens one acknowledgement row per route."
                    error={form.error('acknowledgeWithinMinutes')}
                >
                    <TextInput
                        {...form.bind('acknowledgeWithinMinutes')}
                        type="number"
                        min={0}
                        inputMode="numeric"
                    />
                </Field>
                <Field
                    label="Digest window (minutes)"
                    hint="0 sends immediately and keeps the projected alert rule on. A window holds the event, switches the projected rule off, and sends one digest when flushed after it is due."
                    error={form.error('digestWindowMinutes')}
                >
                    <TextInput
                        {...form.bind('digestWindowMinutes')}
                        type="number"
                        min={0}
                        inputMode="numeric"
                    />
                </Field>
            </div>
        </FormSheet>
    )
}
