'use client'

import { useState } from 'react'

import type {
    AlertRulesOverview,
    AlertSilence,
    AlertSilenceCreate,
    AlertSilenceScope,
} from '@deployer/bff-contracts/modules/alerts'
import {
    Field,
    FormSheet,
    Select,
    TextInput,
    errorMessage,
} from '@deployer/ui/dashboard'

import {
    useCreateAlertSilence,
    useUpdateAlertSilence,
} from '../alert-control-hooks'

const SCOPES = [
    { value: 'platform', label: 'Platform (everything)' },
    { value: 'project', label: 'One project' },
    { value: 'service', label: 'One service' },
    { value: 'rule', label: 'One rule' },
    { value: 'label', label: 'A label' },
] as const

/** `2026-06-10T12:00:00.000Z` → the local `datetime-local` representation. */
function localInputValue(iso: string | null): string {
    if (iso === null) return ''
    const date = new Date(iso)
    if (!Number.isFinite(date.getTime())) return ''
    const offset = date.getTimezoneOffset() * 60_000
    return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

function isoValue(value: string): string {
    const date = new Date(value)
    return Number.isFinite(date.getTime())
        ? date.toISOString()
        : new Date().toISOString()
}

export function AlertSilenceSheet({
    silence,
    overview,
    now,
    onClose,
}: {
    /** Null adds a new silence. */
    silence: AlertSilence | null
    overview: AlertRulesOverview
    /** The server's generatedAt, used to seed a new window without a render-time clock. */
    now: string
    onClose: () => void
}) {
    const [name, setName] = useState(silence?.name ?? '')
    const [scope, setScope] = useState<AlertSilenceScope>(
        silence?.scope ?? 'platform'
    )
    const [projectId, setProjectId] = useState(silence?.projectId ?? '')
    const [serviceId, setServiceId] = useState(silence?.serviceId ?? '')
    const [ruleId, setRuleId] = useState(
        silence?.ruleId ?? overview.rules[0]?.id ?? ''
    )
    const [labelKey, setLabelKey] = useState(silence?.labelKey ?? '')
    const [labelValue, setLabelValue] = useState(silence?.labelValue ?? '')
    const [startsAt, setStartsAt] = useState(
        localInputValue(silence?.startsAt ?? now)
    )
    const [endsAt, setEndsAt] = useState(
        localInputValue(
            silence?.endsAt ??
                new Date(Date.parse(now) + 60 * 60 * 1000).toISOString()
        )
    )
    const [reason, setReason] = useState(silence?.reason ?? '')

    const create = useCreateAlertSilence(onClose)
    const update = useUpdateAlertSilence(onClose)
    const pending = create.isPending || update.isPending
    const error = create.error ?? update.error ?? null

    const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
        event.preventDefault()
        const nowMs = Date.now()
        const startsAtIso =
            startsAt.trim() === ''
                ? new Date(nowMs).toISOString()
                : isoValue(startsAt)
        const endsAtIso =
            endsAt.trim() === ''
                ? new Date(nowMs + 60 * 60 * 1000).toISOString()
                : isoValue(endsAt)
        const payload: AlertSilenceCreate = {
            name: name.trim(),
            scope,
            projectId: scope === 'project' ? projectId.trim() || null : null,
            serviceId: scope === 'service' ? serviceId.trim() || null : null,
            ruleId: scope === 'rule' ? ruleId.trim() || null : null,
            labelKey: scope === 'label' ? labelKey.trim() || null : null,
            labelValue:
                scope === 'label' && labelValue.trim() !== ''
                    ? labelValue.trim()
                    : null,
            startsAt: startsAtIso,
            endsAt: endsAtIso,
            reason: reason.trim(),
        }
        if (silence === null) create.mutate(payload)
        else update.mutate({ id: silence.id, body: payload })
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={silence === null ? 'Add silence' : `Edit ${silence.name}`}
            description="A silence is the short, explicit stop: bounded, scoped, and always carrying a reason. It is evaluated before delivery, so saving one takes effect on the next event."
            submitLabel={silence === null ? 'Add silence' : 'Save silence'}
            pending={pending}
            error={error === null ? undefined : errorMessage(error)}
            onSubmit={submit}
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Name" required>
                    <TextInput
                        value={name}
                        onChange={(event) => {
                            setName(event.target.value)
                        }}
                        placeholder="Database migration"
                        autoComplete="off"
                    />
                </Field>
                <Field label="Scope" required>
                    <Select
                        value={scope}
                        onValueChange={(value) => {
                            setScope(value as AlertSilenceScope)
                        }}
                        options={[...SCOPES]}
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
                {scope === 'rule' ? (
                    <Field label="Rule" required>
                        <Select
                            value={ruleId}
                            onValueChange={setRuleId}
                            options={overview.rules.map((rule) => ({
                                value: rule.id,
                                label: rule.name,
                            }))}
                        />
                    </Field>
                ) : null}
                {scope === 'label' ? (
                    <>
                        <Field
                            label="Label key"
                            hint="For example team, service or alert."
                            required
                        >
                            <TextInput
                                value={labelKey}
                                onChange={(event) => {
                                    setLabelKey(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                        <Field
                            label="Label value"
                            hint="Empty matches every value of the key."
                            optional
                        >
                            <TextInput
                                value={labelValue}
                                onChange={(event) => {
                                    setLabelValue(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                    </>
                ) : null}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Starts" required>
                    <TextInput
                        type="datetime-local"
                        value={startsAt}
                        onChange={(event) => {
                            setStartsAt(event.target.value)
                        }}
                    />
                </Field>
                <Field label="Ends" required>
                    <TextInput
                        type="datetime-local"
                        value={endsAt}
                        onChange={(event) => {
                            setEndsAt(event.target.value)
                        }}
                    />
                </Field>
            </div>

            <Field
                label="Reason"
                hint="Shown on the suppressed delivery so the quiet is explainable."
                required
            >
                <TextInput
                    value={reason}
                    onChange={(event) => {
                        setReason(event.target.value)
                    }}
                    placeholder="Investigating elevated latency"
                    autoComplete="off"
                />
            </Field>
        </FormSheet>
    )
}
