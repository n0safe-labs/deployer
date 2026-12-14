'use client'

import { Plus } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    EmptyState,
    errorMessage,
    Field,
    FormSheet,
    Panel,
    ReadError,
    Select,
    Textarea,
    TextInput,
    Time,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useAddStatusIncidentUpdate,
    useCreateStatusIncident,
    useStatusIncidents,
} from '@/domains/status-page/hooks'
import {
    STATUS_INCIDENT_UPDATE_KINDS,
    statusIncidentStatusWord,
    type StatusAdminIncident,
    type StatusIncidentStatus,
    type StatusIncidentUpdateKind,
} from '@/domains/status-page/model'

const SEVERITIES = [
    { value: 'blocking', label: 'Blocking' },
    { value: 'action', label: 'Needs action' },
] as const

type Severity = (typeof SEVERITIES)[number]['value']

const STATUS_OPTIONS = STATUS_INCIDENT_UPDATE_KINDS.map((kind) => ({
    value: kind,
    label: statusIncidentStatusWord(kind),
}))

/**
 * Open one incident, then post its first update.
 *
 * The contract keeps the two writes separate (an incident row, then an update
 * row), so the sheet chains them: if the update is refused the incident still
 * exists and the error names the step that failed.
 */
function CreateIncidentSheet({
    rootId,
    onClose,
}: {
    rootId: string
    onClose: () => void
}) {
    const form = useFormState<{
        title: string
        severity: Severity
        status: StatusIncidentUpdateKind
        body: string
    }>({
        initial: {
            title: '',
            severity: 'action',
            status: 'investigating',
            body: '',
        },
        rules: {
            title: [rules.required('Enter a title visitors will read')],
            body: [rules.required('Write the first update')],
        },
    })
    const create = useCreateStatusIncident()
    const addUpdate = useAddStatusIncidentUpdate()
    const pending = create.pending || addUpdate.pending
    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="New incident"
            description="The title and severity appear on the public page with your first update. Write for visitors, not operators."
            submitLabel="Create incident"
            pending={pending}
            error={
                create.error
                    ? errorMessage(create.error)
                    : addUpdate.error
                      ? errorMessage(addUpdate.error)
                      : undefined
            }
            onSubmit={form.submit((values) => {
                create.mutate(
                    {
                        rootId,
                        title: values.title.trim(),
                        severity: values.severity,
                        status: values.status as StatusIncidentStatus,
                    },
                    {
                        onSuccess: (incident: StatusAdminIncident) => {
                            addUpdate.mutate(
                                {
                                    rootId,
                                    incidentId: incident.id,
                                    kind: values.status,
                                    body: values.body.trim(),
                                },
                                { onSuccess: onClose }
                            )
                        },
                    }
                )
            })}
        >
            <Field label="Title" error={form.error('title')} required>
                <TextInput {...form.bind('title')} autoComplete="off" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Severity" required>
                    <Select
                        value={form.values.severity}
                        onValueChange={(value) => {
                            form.set('severity', value as Severity)
                        }}
                        options={[...SEVERITIES]}
                    />
                </Field>
                <Field label="Status" required>
                    <Select
                        value={form.values.status}
                        onValueChange={(value) => {
                            form.set(
                                'status',
                                value as StatusIncidentUpdateKind
                            )
                        }}
                        options={STATUS_OPTIONS}
                    />
                </Field>
            </div>
            <Field label="First update" error={form.error('body')} required>
                <Textarea {...form.bind('body')} rows={4} />
            </Field>
        </FormSheet>
    )
}

/** Append one update to an existing incident. */
function AddUpdateSheet({
    rootId,
    incident,
    onClose,
}: {
    rootId: string
    incident: StatusAdminIncident
    onClose: () => void
}) {
    const form = useFormState<{
        kind: StatusIncidentUpdateKind
        body: string
    }>({
        initial: {
            kind: 'investigating',
            body: '',
        },
        rules: {
            body: [rules.required('Write the update')],
        },
    })
    const add = useAddStatusIncidentUpdate()
    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Update “${incident.title}”`}
            description="Appended to the incident timeline visitors read; confirmed subscribers are notified."
            submitLabel="Post update"
            pending={add.pending}
            error={add.error ? errorMessage(add.error) : undefined}
            onSubmit={form.submit((values) => {
                add.mutate(
                    {
                        rootId,
                        incidentId: incident.id,
                        kind: values.kind,
                        body: values.body.trim(),
                    },
                    { onSuccess: onClose }
                )
            })}
        >
            <Field label="Status" required>
                <Select
                    value={form.values.kind}
                    onValueChange={(value) => {
                        form.set('kind', value as StatusIncidentUpdateKind)
                    }}
                    options={STATUS_OPTIONS}
                />
            </Field>
            <Field label="Update" error={form.error('body')} required>
                <Textarea {...form.bind('body')} rows={4} />
            </Field>
        </FormSheet>
    )
}

/**
 * Settings → Status page → Incidents.
 *
 * Lists the persisted incidents the public page shows, each with its update
 * timeline, and carries the two writes an operator needs: open an incident
 * and post an update. Reads and writes go through the status-page domain
 * hooks, scoped to the published root.
 */
export function IncidentsPanel({ rootId }: { rootId: string | undefined }) {
    const query = useStatusIncidents(rootId)
    const [creating, setCreating] = useState(false)
    const [updating, setUpdating] = useState<StatusAdminIncident | null>(null)
    const incidents: readonly StatusAdminIncident[] = query.data ?? []

    return (
        <Panel
            title="Incidents"
            description="Persisted incidents and their updates, as published. Opening one puts it on the public page; posting an update appends to its timeline."
            meta={
                query.data === undefined
                    ? undefined
                    : `${String(incidents.length)} ${incidents.length === 1 ? 'incident' : 'incidents'}`
            }
            actions={
                rootId === undefined ? undefined : (
                    <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                            setCreating(true)
                        }}
                    >
                        <Plus aria-hidden />
                        New incident
                    </Button>
                )
            }
        >
            {rootId === undefined ? (
                <p className="text-muted-foreground px-4 py-6 text-sm">
                    The published root has not loaded yet.
                </p>
            ) : query.isPending ? (
                <p className="text-muted-foreground px-4 py-6 text-sm">
                    Loading incidents…
                </p>
            ) : query.isError && query.data === undefined ? (
                <div className="px-4 py-6">
                    <ReadError
                        what="the status incidents"
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                </div>
            ) : incidents.length === 0 ? (
                <EmptyState
                    title="No incident is posted"
                    hint="An incident you open here appears on the public page with your updates. The incident ledger's own alerts keep working as before."
                    action={
                        <Button
                            variant="primary"
                            onClick={() => {
                                setCreating(true)
                            }}
                        >
                            <Plus aria-hidden />
                            New incident
                        </Button>
                    }
                />
            ) : (
                <ul className="divide-border divide-y">
                    {incidents.map((incident) => (
                        <li key={incident.id} className="space-y-3 px-4 py-4">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0 space-y-1">
                                    <p className="font-medium break-words">
                                        {incident.title}
                                    </p>
                                    <p className="text-muted-foreground text-sm">
                                        {statusIncidentStatusWord(
                                            incident.status
                                        )}{' '}
                                        · opened{' '}
                                        <Time value={incident.openedAt} />
                                    </p>
                                </div>
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => {
                                        setUpdating(incident)
                                    }}
                                >
                                    Add update
                                </Button>
                            </div>
                            {incident.updates.length > 0 ? (
                                <ol className="space-y-2">
                                    {incident.updates.map((update) => (
                                        <li
                                            key={update.id}
                                            className="space-y-0.5"
                                        >
                                            <p className="text-sm break-words">
                                                {update.body}
                                            </p>
                                            <p className="text-muted-foreground text-xs">
                                                {statusIncidentStatusWord(
                                                    update.kind
                                                )}{' '}
                                                · <Time value={update.at} />
                                            </p>
                                        </li>
                                    ))}
                                </ol>
                            ) : null}
                        </li>
                    ))}
                </ul>
            )}

            {creating && rootId !== undefined ? (
                <CreateIncidentSheet
                    rootId={rootId}
                    onClose={() => {
                        setCreating(false)
                    }}
                />
            ) : null}
            {updating !== null && rootId !== undefined ? (
                <AddUpdateSheet
                    rootId={rootId}
                    incident={updating}
                    onClose={() => {
                        setUpdating(null)
                    }}
                />
            ) : null}
        </Panel>
    )
}
