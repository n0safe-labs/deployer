'use client'

import type { EdgeFunction } from '@deployer/bff-contracts/modules/edge'
import {
    errorMessage,
    Field,
    FormSheet,
    rules,
    Select,
    Textarea,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useEdgeFunctionChoices,
    useSaveEdgeFunction,
} from '@/domains/edge/hooks'
import {
    EDGE_RUNTIMES,
    EDGE_SOURCE_KINDS,
    envRefsToText,
    parseEnvRefLines,
    slugFromName,
} from '@/domains/edge/model'

const NONE = '__none__'

/** Add or edit an edge function. Mounted with a `key` per target, so state starts fresh. */
export function EdgeFunctionSheet({
    fn,
    onClose,
}: {
    /** The function being edited; null adds a new one. */
    fn: EdgeFunction | null
    onClose: () => void
}) {
    const choices = useEdgeFunctionChoices()
    const form = useFormState({
        initial: {
            name: fn?.name ?? '',
            slug: fn?.slug ?? '',
            projectId: fn?.projectId ?? '',
            serviceId: fn?.serviceId ?? NONE,
            runtime: fn?.runtime ?? ('javascript' as const),
            route: fn?.route ?? '/',
            domain: fn?.domain ?? '',
            sourceKind: fn?.sourceKind ?? ('inline' as const),
            source: fn?.source ?? '',
            envRefsText: envRefsToText(fn?.envRefs ?? []),
        },
        rules: {
            name: [rules.required('Enter a name for this function')],
            route: [rules.required('Enter the route the function answers')],
            domain: [rules.required('Enter the hostname it is served on')],
            source: [rules.required('Enter the source or its reference')],
        },
        validate: (values) => ({
            ...(fn === null && values.projectId === ''
                ? { projectId: 'Choose the project this function belongs to' }
                : {}),
            ...(fn === null &&
            !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(values.slug)
                ? {
                      slug: 'Use lowercase letters, digits and dashes',
                  }
                : {}),
            ...(values.route.startsWith('/') && !/\s/.test(values.route)
                ? {}
                : {
                      route: 'The route must start with / and contain no spaces',
                  }),
            ...(isHostname(values.domain)
                ? {}
                : {
                      domain: 'Enter a lowercase hostname such as api.example.com',
                  }),
            ...envRefsIssue(values.envRefsText),
        }),
    })
    const save = useSaveEdgeFunction(fn, onClose)
    const serviceOptions = choices.services.filter(
        (service) =>
            fn !== null ||
            form.values.projectId === '' ||
            service.projectId === form.values.projectId
    )

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={fn ? `Edit ${fn.name}` : 'Add edge function'}
            description="A versioned definition the provider deploys outside the container path. Env entries are NAMES and secret references; no value is stored."
            submitLabel={fn ? 'Save function' : 'Add function'}
            pending={save.pending}
            error={save.error ? errorMessage(save.error) : undefined}
            onSubmit={form.submit((values) => {
                const envRefs = parseEnvRefLines(values.envRefsText)
                const common = {
                    name: values.name.trim(),
                    runtime: values.runtime,
                    route: values.route.trim(),
                    domain: values.domain.trim().toLowerCase(),
                    sourceKind: values.sourceKind,
                    source: values.source,
                    envRefs,
                }
                if (fn === null) {
                    save.mutate({
                        ...common,
                        projectId: values.projectId,
                        serviceId:
                            values.serviceId === NONE ? null : values.serviceId,
                        slug: values.slug.trim(),
                    })
                    return
                }
                save.mutate({
                    ...common,
                    expectedRowVersion: fn.rowVersion,
                })
            })}
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Name"
                    hint="How this function is listed here."
                    error={form.error('name')}
                    required
                >
                    <TextInput {...form.bind('name')} autoComplete="off" />
                </Field>
                <Field
                    label="Slug"
                    hint={
                        fn
                            ? 'The slug is immutable after creation.'
                            : 'Unique within the project; lowercase letters, digits and dashes.'
                    }
                    error={form.error('slug')}
                    required
                >
                    <TextInput
                        {...(fn
                            ? { value: fn.slug, readOnly: true, name: 'slug' }
                            : {
                                  ...form.bind('slug'),
                                  onBlur: () => {
                                      form.set(
                                          'slug',
                                          slugFromName(form.values.slug)
                                      )
                                  },
                              })}
                        mono
                        autoComplete="off"
                    />
                </Field>
            </div>
            {fn === null ? (
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Project"
                        hint="The same projects the tree shows."
                        error={form.error('projectId')}
                        required
                    >
                        <Select
                            value={form.values.projectId || undefined}
                            onValueChange={(value) => {
                                form.setValues({
                                    projectId: value,
                                    serviceId: NONE,
                                })
                            }}
                            options={choices.projectOptions}
                            placeholder="Choose a project"
                        />
                    </Field>
                    <Field
                        label="Service"
                        hint="Optional. A service function always belongs to its project."
                    >
                        <Select
                            value={form.values.serviceId}
                            onValueChange={(value) => {
                                form.set('serviceId', value)
                            }}
                            options={[
                                { value: NONE, label: 'No service' },
                                ...serviceOptions,
                            ]}
                        />
                    </Field>
                </div>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Runtime" required>
                    <Select
                        value={form.values.runtime}
                        onValueChange={(value) => {
                            form.set(
                                'runtime',
                                value as (typeof EDGE_RUNTIMES)[number]['value']
                            )
                        }}
                        options={EDGE_RUNTIMES.map((runtime) => ({
                            value: runtime.value,
                            label: runtime.label,
                            description: runtime.hint,
                        }))}
                    />
                </Field>
                <Field label="Source kind" required>
                    <Select
                        value={form.values.sourceKind}
                        onValueChange={(value) => {
                            form.set(
                                'sourceKind',
                                value as (typeof EDGE_SOURCE_KINDS)[number]['value']
                            )
                        }}
                        options={EDGE_SOURCE_KINDS.map((kind) => ({
                            value: kind.value,
                            label: kind.label,
                            description: kind.hint,
                        }))}
                    />
                </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Route"
                    hint="A path on the published host; always starts with /."
                    error={form.error('route')}
                    required
                >
                    <TextInput
                        {...form.bind('route')}
                        mono
                        placeholder="/functions/handler"
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label="Domain"
                    hint="An EXISTING published ingress host. This screen never creates ingress."
                    error={form.error('domain')}
                    required
                >
                    <TextInput
                        {...form.bind('domain')}
                        mono
                        placeholder="api.example.com"
                        autoComplete="off"
                    />
                </Field>
            </div>
            <Field
                label={
                    form.values.sourceKind === 'inline'
                        ? 'Source'
                        : 'Artifact reference'
                }
                hint={
                    form.values.sourceKind === 'inline'
                        ? 'The exact text the provider receives; a deploy snapshots it as a version.'
                        : 'A reference the provider resolves; the text is stored verbatim.'
                }
                error={form.error('source')}
                required
            >
                <Textarea
                    {...form.bind('source')}
                    mono
                    rows={8}
                    placeholder={
                        form.values.sourceKind === 'inline'
                            ? 'export default { fetch(request) { return new Response("ok") } }'
                            : 'artifact://functions/handler@sha256:…'
                    }
                />
            </Field>
            <Field
                label="Environment references"
                hint="One KEY or KEY=secret-reference per line. Values are never entered or stored here."
                error={form.error('envRefsText')}
            >
                <Textarea
                    {...form.bind('envRefsText')}
                    mono
                    rows={4}
                    placeholder={'API_BASE_URL\nDATABASE_URL=prod/database'}
                />
            </Field>
            {fn !== null ? (
                <p className="text-muted-foreground text-sm">
                    Editing source, env, route, domain, runtime or source kind
                    bumps the version. Current version {fn.version}; last
                    deployed{' '}
                    {fn.deployedVersion === null
                        ? 'never'
                        : `v${String(fn.deployedVersion)}`}
                    .
                </p>
            ) : null}
        </FormSheet>
    )
}

function isHostname(value: string): boolean {
    return /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(
        value.trim().toLowerCase()
    )
}

function envRefsIssue(text: string): { envRefsText?: string } {
    if (text.trim() === '') return {}
    try {
        parseEnvRefLines(text)
        return {}
    } catch (error) {
        return {
            envRefsText:
                error instanceof Error
                    ? error.message
                    : 'Invalid env references',
        }
    }
}
