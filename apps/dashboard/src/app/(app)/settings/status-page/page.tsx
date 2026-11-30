'use client'

import { useState } from 'react'

import { useResolveIncident, useSaveStatusPageSettings, useStatusIncidents, useStatusPageSettings } from '@/domains/status-page/hooks'
import {
    IMPACT_LABEL,
    INCIDENT_STATE_LABEL,
    statusUrl,
    type StatusIncident,
    type StatusPageSettings,
} from '@/domains/status-page/mock-data'
import { PreviewNote } from '@/mocks/preview-note'

import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    Field,
    Form,
    FormActions,
    MonoId,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    rules,
    Skeleton,
    StatusMark,
    Switch,
    Textarea,
    TextInput,
    Time,
    useFormState,
} from '@deployer/ui/dashboard'

import { IncidentSheet } from './_incident-sheet'

/** The settings the form edits, as one comparable value. */
function signature(settings: StatusPageSettings): string {
    return JSON.stringify({
        enabled: settings.enabled,
        showHistory: settings.showHistory,
        shown: settings.components.filter((component) => component.shown).map((c) => c.id),
    })
}

function SettingsForm({ settings }: { settings: StatusPageSettings }) {
    const form = useFormState({
        initial: { slug: settings.slug, title: settings.title, message: settings.message },
        rules: {
            slug: [rules.required('Enter an address'), rules.slug('Use lowercase letters, digits and dashes')],
            title: [rules.required('Enter a title'), rules.maxLength(80)],
            message: [rules.maxLength(500)],
        },
    })
    const [enabled, setEnabled] = useState(settings.enabled)
    const [showHistory, setShowHistory] = useState(settings.showHistory)
    const [shown, setShown] = useState<ReadonlySet<string>>(
        new Set(settings.components.filter((component) => component.shown).map((c) => c.id))
    )

    const draft: StatusPageSettings = {
        enabled,
        showHistory,
        slug: form.values.slug.trim(),
        title: form.values.title.trim(),
        message: form.values.message.trim(),
        components: settings.components.map((component) => ({
            ...component,
            shown: shown.has(component.id),
        })),
    }
    const dirty = form.dirty || signature(draft) !== signature(settings)

    const save = useSaveStatusPageSettings({
        onSuccess: () => {
            form.reset({
                slug: draft.slug,
                title: draft.title,
                message: draft.message,
            })
        },
    })

    const discard = () => {
        form.reset()
        setEnabled(settings.enabled)
        setShowHistory(settings.showHistory)
        setShown(new Set(settings.components.filter((c) => c.shown).map((c) => c.id)))
    }

    return (
        <Form
            onSubmit={form.submit((values) => {
                save.mutate({
                    ...draft,
                    slug: values.slug.trim(),
                    title: values.title.trim(),
                    message: values.message.trim(),
                })
            })}
        >
            <Panel title="Public page" padded description="A page anyone can open, without signing in.">
                <div className="space-y-4">
                    <Switch
                        label="Publish the status page"
                        description="Off: the address answers “not found” and nothing is shown."
                        checked={enabled}
                        onCheckedChange={setEnabled}
                    />
                    <Field label="Address" hint="Lowercase letters, digits and dashes." error={form.error('slug')} required>
                        <TextInput {...form.bind('slug')} mono autoComplete="off" />
                    </Field>
                    <div className="text-sm">
                        <span className="text-muted-foreground">Public URL </span>
                        <MonoId value={statusUrl(form.values.slug.trim() === '' ? 'your-address' : form.values.slug.trim())} />
                    </div>
                    <Field label="Page title" error={form.error('title')} required>
                        <TextInput {...form.bind('title')} autoComplete="off" />
                    </Field>
                    <Field
                        label="Message"
                        hint="Shown above the services, for example a maintenance window. Leave empty for none."
                        error={form.error('message')}
                        optional
                    >
                        <Textarea {...form.bind('message')} rows={3} />
                    </Field>
                </div>
            </Panel>

            <Panel
                title="What it shows"
                description="Pick the services and environments that appear on the page. Everything else stays private."
                meta={`${String(shown.size)} of ${String(settings.components.length)} shown`}
            >
                <DataTable
                    caption="Services and environments on the status page"
                    rows={settings.components}
                    getRowId={(component) => component.id}
                    minWidth={480}
                    columns={[
                        {
                            id: 'service',
                            header: 'Service',
                            primary: true,
                            cell: (component) => component.service,
                        },
                        {
                            id: 'environment',
                            header: 'Environment',
                            cell: (component) => <Badge>{component.environment}</Badge>,
                        },
                        {
                            id: 'shown',
                            header: 'Shown',
                            align: 'end',
                            width: '6rem',
                            cell: (component) => (
                                <Switch
                                    aria-label={`Show ${component.service} in ${component.environment}`}
                                    checked={shown.has(component.id)}
                                    onCheckedChange={(on) => {
                                        setShown((current) => {
                                            const next = new Set(current)
                                            if (on) next.add(component.id)
                                            else next.delete(component.id)
                                            return next
                                        })
                                    }}
                                />
                            ),
                        },
                    ]}
                    empty={
                        <EmptyState
                            title="No services to show"
                            hint="Services appear here once a service runs in an environment."
                        />
                    }
                    footer={
                        <div className="px-4 py-3">
                            <Switch
                                label="Show past incidents on the page"
                                description="Readers see the last 90 days of the history below."
                                checked={showHistory}
                                onCheckedChange={setShowHistory}
                            />
                        </div>
                    }
                />
            </Panel>

            <FormActions>
                <Button disabled={!dirty || save.pending} onClick={discard}>
                    Discard changes
                </Button>
                <Button type="submit" variant="primary" loading={save.pending} disabled={!dirty}>
                    Save status page
                </Button>
            </FormActions>
        </Form>
    )
}

function IncidentHistory() {
    const query = useStatusIncidents()
    const resolve = useResolveIncident()
    const [posting, setPosting] = useState(false)
    const data = query.data

    return (
        <>
            <Panel
                title="Incident history"
                description="What readers of the page have been told."
                actions={
                    <Button
                        variant="secondary"
                        onClick={() => {
                            setPosting(true)
                        }}
                    >
                        Post an incident
                    </Button>
                }
            >
                <DataTable
                    caption="Incident history"
                    rows={data ?? []}
                    getRowId={(incident) => incident.id}
                    columns={[
                        {
                            id: 'title',
                            header: 'Incident',
                            primary: true,
                            cell: (incident: StatusIncident) => (
                                <span>
                                    {incident.title}
                                    <span className="text-muted-foreground block text-xs font-normal">
                                        {incident.update}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            id: 'state',
                            header: 'Status',
                            cell: (incident) => (
                                <StatusMark
                                    tone={incident.state === 'resolved' ? 'live' : 'motion'}
                                    word={INCIDENT_STATE_LABEL[incident.state]}
                                />
                            ),
                        },
                        {
                            id: 'impact',
                            header: 'Impact',
                            hideBelow: 'md',
                            cell: (incident) => IMPACT_LABEL[incident.impact],
                        },
                        {
                            id: 'started',
                            header: 'Started',
                            align: 'end',
                            hideBelow: 'sm',
                            cell: (incident) => <Time value={incident.startedAt} />,
                        },
                    ]}
                    rowActions={(incident) =>
                        incident.state === 'resolved'
                            ? []
                            : [
                                  {
                                      label: 'Mark as resolved',
                                      onSelect: () => {
                                          resolve.mutate(incident)
                                      },
                                  },
                              ]
                    }
                    rowActionsLabel={(incident) => `Actions for ${incident.title}`}
                    loading={query.isPending && !query.isError}
                    error={
                        query.isError && !data ? (
                            <ReadError what="the incident history" onRetry={() => void query.refetch()} />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="No incidents yet"
                            hint="Incidents you post, and ones opened from an outage, are listed here."
                            action={
                                <Button
                                    variant="secondary"
                                    onClick={() => {
                                        setPosting(true)
                                    }}
                                >
                                    Post an incident
                                </Button>
                            }
                        />
                    }
                />
            </Panel>
            <IncidentSheet open={posting} onOpenChange={setPosting} />
        </>
    )
}

/**
 * Status page: the public page that tells your users whether the services they use are up.
 * Switch it on, pick an address, choose which services and environments it shows, add a
 * message, and keep the incident history.
 */
export default function StatusPageSettingsPage() {
    const query = useStatusPageSettings()
    const data = query.data

    return (
        <PageFrame>
            <PageHeader
                title="Status page"
                description="A public page that shows whether your services are up."
                {...(data === undefined
                    ? {}
                    : {
                          meta: (
                              <StatusMark
                                  tone={data.enabled ? 'live' : 'idle'}
                                  word={data.enabled ? 'Published' : 'Not published'}
                              />
                          ),
                      })}
            />
            <PreviewNote what="The status page and its incidents">
                <p>
                    The status page and its incidents are sample data and reset on reload. Nothing
                    is published to a public address yet.
                </p>
            </PreviewNote>
            {query.isError && !data ? (
                <ReadError what="the status page settings" onRetry={() => void query.refetch()} />
            ) : data === undefined ? (
                <Skeleton className="h-64 w-full" />
            ) : (
                <SettingsForm settings={data} />
            )}
            <IncidentHistory />
        </PageFrame>
    )
}
