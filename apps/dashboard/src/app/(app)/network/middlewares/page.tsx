'use client'

import { useState } from 'react'

import type {
    IngressEnvKind,
    IngressKind,
    IngressMiddleware,
    IngressScopeKind,
    IngressValue,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    Checkbox,
    CodeBlock,
    ConfirmDialog,
    EmptyState,
    Field,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Select,
    Stack,
    Switch,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

import { ChainsPanel } from '@/domains/ingress/chains-panel'
import {
    useCreateIngressMiddleware,
    useDeleteIngressMiddleware,
    useDeleteIngressValue,
    useIngressKinds,
    useIngressMiddlewares,
    useIngressValues,
    usePreviewIngress,
    useUpdateIngressMiddleware,
    useUpsertIngressValue,
} from '@/domains/ingress/hooks'
import {
    INGRESS_ENV_KIND_OPTIONS,
    parseIngressEnvKind,
} from '@/domains/ingress/routes-model'
import { ConfigFields } from '@/domains/ingress/schema-form'
import { GroupPicker } from '@/domains/tree/components/groups-projects/group-picker'
import { useTree } from '@/domains/tree/core/store'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { NetworkRoutes } from '@/routes'

const LIST = { sel: param.string() }

const SCOPES: { value: IngressScopeKind; label: string }[] = [
    { value: 'global', label: 'Every service' },
    { value: 'group', label: 'One group' },
    { value: 'service', label: 'One service' },
]

/**
 * Middleware: typed, named Traefik objects with a base config and scoped deltas.
 *
 * The form is generated from each kind's JSON Schema — the same object the server validates with —
 * so the editor gains a field when the kind does. Preview runs the server's own resolution and
 * shows the exact Traefik object with provenance and refusals before anything is published.
 */
export default function MiddlewaresPage() {
    const kinds = useIngressKinds()
    const list = useIngressMiddlewares()
    const { state: view, set: setView } = useUrlState(LIST)

    // Selection lives in the URL so a reload or a shared link keeps the open editor.
    const creating = view.sel === 'new'
    const selectedId = view.sel === '' || creating ? null : view.sel
    const selected = list.data?.items.find((item) => item.id === selectedId)
    const editorKey = creating ? 'new' : (selected?.id ?? 'none')
    const failed =
        (kinds.isError && kinds.data === undefined) ||
        (list.isError && list.data === undefined)

    return (
        <PageFrame>
            <PageHeader
                title="Middleware"
                description="Named Traefik middleware: a typed base config and per-group/service/environment deltas. Middleware and chain edits are drafts until you publish from Routes; live traffic keeps the last published config."
                actions={
                    <>
                        <Button
                            variant="primary"
                            onClick={() => {
                                setView({ sel: 'new' })
                            }}
                        >
                            New middleware
                        </Button>
                        <Button variant="quiet" asChild>
                            <AppLink href={NetworkRoutes()}>
                                Publish from Routes
                            </AppLink>
                        </Button>
                    </>
                }
            />

            {failed ? (
                <ReadError
                    what="the middleware"
                    onRetry={() => {
                        if (kinds.isError) void kinds.refetch()
                        if (list.isError) void list.refetch()
                    }}
                />
            ) : (
                <Panel
                    title="Definitions"
                    meta={list.data?.items.length ?? undefined}
                    padded
                >
                    {list.isLoading ? (
                        <p className="text-muted-foreground text-sm">
                            Loading…
                        </p>
                    ) : (list.data?.items.length ?? 0) === 0 && !creating ? (
                        <EmptyState
                            title="No middleware yet"
                            hint="A middleware is a rate limit, a redirect, a header set — configured once, then attached by a chain."
                            action={
                                <Button
                                    onClick={() => {
                                        setView({ sel: 'new' })
                                    }}
                                >
                                    New middleware
                                </Button>
                            }
                        />
                    ) : (
                        <Stack gap={2}>
                            {(list.data?.items ?? []).map((item) => (
                                <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => {
                                        setView({ sel: item.id })
                                    }}
                                    className={`border-border flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left ${
                                        item.id === selectedId
                                            ? 'bg-muted'
                                            : 'hover:bg-muted/50'
                                    }`}
                                >
                                    <span className="min-w-0">
                                        <span className="font-medium">
                                            {item.name}
                                        </span>
                                        <span className="text-muted-foreground ml-2 text-sm">
                                            {item.kind}
                                        </span>
                                    </span>
                                    <span className="flex shrink-0 items-center gap-2">
                                        <Badge>
                                            {SCOPES.find(
                                                (scope) =>
                                                    scope.value ===
                                                    item.scopeKind
                                            )?.label ?? item.scopeKind}
                                        </Badge>
                                        {item.enabled ? null : (
                                            <Badge>Off</Badge>
                                        )}
                                    </span>
                                </button>
                            ))}
                        </Stack>
                    )}
                </Panel>
            )}

            {creating || selected !== undefined ? (
                <Editor
                    key={editorKey}
                    kinds={kinds.data?.kinds ?? []}
                    middleware={selected}
                    onDone={(id) => {
                        setView({ sel: id ?? '' })
                    }}
                    onCancel={() => {
                        setView({ sel: '' })
                    }}
                />
            ) : null}

            <ChainsPanel kinds={kinds.data?.kinds ?? []} />
        </PageFrame>
    )
}

function Editor({
    kinds,
    middleware,
    onDone,
    onCancel,
}: {
    kinds: readonly IngressKind[]
    middleware: IngressMiddleware | undefined
    onDone: (id: string | null) => void
    onCancel: () => void
}) {
    const [name, setName] = useState(middleware?.name ?? '')
    const [kindId, setKindId] = useState(middleware?.kind ?? kinds[0]?.id ?? '')
    const [scopeKind, setScopeKind] = useState<IngressScopeKind>(
        middleware?.scopeKind ?? 'global'
    )
    const [groupId, setGroupId] = useState(middleware?.groupId ?? '')
    const [serviceId, setServiceId] = useState(middleware?.serviceId ?? '')
    const [config, setConfig] = useState<Record<string, unknown>>(
        middleware?.config ?? {}
    )
    const [description, setDescription] = useState(
        middleware?.description ?? ''
    )
    const [enabled, setEnabled] = useState(middleware?.enabled ?? true)
    const tree = useTree()

    const kind = kinds.find((entry) => entry.id === kindId)
    const schema = kind?.configSchema ?? { type: 'object', properties: {} }
    const serviceOptions = tree.state.services.map((service) => ({
        value: service.id,
        label: service.name,
        description: service.slug,
    }))
    const create = useCreateIngressMiddleware({
        onDone: () => {
            onDone(null)
        },
    })
    const update = useUpdateIngressMiddleware({
        onDone: () => {
            onDone(middleware?.id ?? null)
        },
    })
    const remove = useDeleteIngressMiddleware({
        onDone: () => {
            onDone(null)
        },
    })
    const [doomed, setDoomed] = useState(false)

    const pending = create.pending || update.pending
    const validScope =
        scopeKind === 'global' ||
        (scopeKind === 'group' && groupId.trim() !== '') ||
        (scopeKind === 'service' && serviceId.trim() !== '')

    const save = () => {
        if (middleware === undefined) {
            create.mutate({
                name: name.trim(),
                kind: kindId,
                scopeKind,
                ...(scopeKind === 'group' ? { groupId } : {}),
                ...(scopeKind === 'service' ? { serviceId } : {}),
                config,
                enabled,
                ...(description.trim() === ''
                    ? {}
                    : { description: description.trim() }),
            })
            return
        }
        update.mutate({
            id: middleware.id,
            body: {
                name: name.trim(),
                config,
                enabled,
                description:
                    description.trim() === '' ? null : description.trim(),
                rowVersion: middleware.rowVersion,
            },
        })
    }

    return (
        <Panel
            title={
                middleware === undefined ? 'New middleware' : middleware.name
            }
            meta={
                middleware === undefined
                    ? undefined
                    : `v${String(middleware.rowVersion)}`
            }
            actions={
                <div className="flex items-center gap-2">
                    <Button variant="quiet" onClick={onCancel}>
                        Cancel
                    </Button>
                    <Button
                        loading={pending}
                        disabled={!validScope || name.trim() === ''}
                        onClick={save}
                    >
                        {middleware === undefined ? 'Create' : 'Save'}
                    </Button>
                </div>
            }
            padded
        >
            <Stack gap={4}>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Name" required>
                        <TextInput
                            value={name}
                            onChange={(event) => {
                                setName(event.target.value)
                            }}
                            placeholder="strip-api-prefix"
                        />
                    </Field>
                    <Field
                        label="Kind"
                        hint={
                            kind === undefined
                                ? undefined
                                : `${kind.phase} · ${kind.traefikKey}`
                        }
                        required
                    >
                        <Select
                            value={kindId}
                            onValueChange={setKindId}
                            options={kinds.map((entry) => ({
                                value: entry.id,
                                label: entry.label,
                                description: entry.id,
                            }))}
                            disabled={middleware !== undefined}
                        />
                    </Field>
                    <Field
                        label="Scope"
                        hint="A definition is resolved at its own scope."
                    >
                        <Select
                            value={scopeKind}
                            onValueChange={(next) => {
                                setScopeKind(next as IngressScopeKind)
                            }}
                            options={[...SCOPES]}
                            disabled={middleware !== undefined}
                        />
                    </Field>
                    {scopeKind === 'group' ? (
                        <Field label="Group" required>
                            <GroupPicker
                                value={groupId}
                                onChange={setGroupId}
                                disabled={middleware !== undefined}
                            />
                        </Field>
                    ) : null}
                    {scopeKind === 'service' ? (
                        <Field label="Service" required>
                            <Select
                                value={serviceId}
                                onValueChange={setServiceId}
                                options={serviceOptions}
                                placeholder="Choose a service…"
                                disabled={middleware !== undefined}
                            />
                        </Field>
                    ) : null}
                    <Field label="Description" optional>
                        <TextInput
                            value={description}
                            onChange={(event) => {
                                setDescription(event.target.value)
                            }}
                        />
                    </Field>
                </div>

                <Field label="Enabled" group>
                    <Switch
                        checked={enabled}
                        onCheckedChange={setEnabled}
                        label="Used by the chains that name it"
                    />
                </Field>

                <ConfigFields
                    schema={schema}
                    value={config}
                    onChange={setConfig}
                />

                {kind?.secret === true ? (
                    <InlineAlert
                        tone="info"
                        title="Stored credentials stay masked"
                    >
                        <p>
                            A saved credential reads back as{' '}
                            <code>user:***</code> (or <code>***</code>). Leave
                            the mask unchanged to keep the stored hash; enter a
                            new <code>user:hash</code> to replace it.
                        </p>
                    </InlineAlert>
                ) : null}

                {middleware === undefined ? null : (
                    <>
                        <Values definitionId={middleware.id} kind={kind} />
                        <Preview
                            definitionId={middleware.id}
                            scopeKind={middleware.scopeKind}
                            groupId={middleware.groupId}
                            serviceId={middleware.serviceId}
                        />
                        <div className="border-border flex justify-end border-t pt-4">
                            <Button
                                variant="danger"
                                loading={remove.pending}
                                onClick={() => {
                                    setDoomed(true)
                                }}
                            >
                                Delete middleware
                            </Button>
                        </div>
                        <ConfirmDialog
                            open={doomed}
                            onOpenChange={setDoomed}
                            title={`Delete ${middleware.name}?`}
                            consequence="The middleware leaves the draft. Live traffic keeps applying the last published config until you publish; after that publish, chains that name it no longer apply it."
                            confirmLabel="Delete middleware"
                            pending={remove.pending}
                            onConfirm={() => remove.mutateAsync(middleware.id)}
                        />
                    </>
                )}
            </Stack>
        </Panel>
    )
}

function Values({
    definitionId,
    kind,
}: {
    definitionId: string
    kind: IngressKind | undefined
}) {
    const values = useIngressValues(definitionId)
    const upsert = useUpsertIngressValue()
    const remove = useDeleteIngressValue()
    const [scopeKind, setScopeKind] = useState<IngressScopeKind>('global')
    const [groupId, setGroupId] = useState('')
    const [serviceId, setServiceId] = useState('')
    const [envKind, setEnvKind] = useState<IngressEnvKind | null>(null)
    const [enforced, setEnforced] = useState(false)
    const [config, setConfig] = useState<Record<string, unknown>>({})
    const tree = useTree()
    const serviceOptions = tree.state.services.map((service) => ({
        value: service.id,
        label: service.name,
        description: service.slug,
    }))

    const save = () => {
        upsert.mutate({
            id: definitionId,
            body: {
                scopeKind,
                ...(scopeKind === 'group' ? { groupId } : {}),
                ...(scopeKind === 'service' ? { serviceId } : {}),
                envKind,
                config,
                enforced,
            },
        })
        setConfig({})
    }

    return (
        <Panel title="Values" description="Deltas over the base config.">
            <div className="grid gap-3 px-4 py-4">
                {values.isPending ? (
                    <p className="text-muted-foreground text-sm">Reading…</p>
                ) : values.isError ? (
                    <ReadError
                        what="the value deltas"
                        onRetry={() => void values.refetch()}
                    />
                ) : values.data.items.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No deltas: the base config applies everywhere.
                    </p>
                ) : (
                    values.data.items.map((value) => (
                        <ValueRow
                            key={value.id}
                            value={value}
                            pending={remove.pending}
                            onDelete={() =>
                                remove.mutateAsync({
                                    id: definitionId,
                                    valueId: value.id,
                                })
                            }
                        />
                    ))
                )}

                <div className="border-border grid gap-3 border-t pt-4 sm:grid-cols-3">
                    <Field label="Scope">
                        <Select
                            value={scopeKind}
                            onValueChange={(next) => {
                                setScopeKind(next as IngressScopeKind)
                            }}
                            options={[...SCOPES]}
                        />
                    </Field>
                    {scopeKind === 'group' ? (
                        <Field label="Group">
                            <GroupPicker
                                value={groupId}
                                onChange={setGroupId}
                            />
                        </Field>
                    ) : null}
                    {scopeKind === 'service' ? (
                        <Field label="Service">
                            <Select
                                value={serviceId}
                                onValueChange={setServiceId}
                                options={serviceOptions}
                                placeholder="Choose a service…"
                            />
                        </Field>
                    ) : null}
                    <Field
                        label="Environment"
                        hint="Empty means every environment."
                        optional
                    >
                        <Select
                            value={envKind ?? 'all'}
                            onValueChange={(next) => {
                                setEnvKind(
                                    next === 'all'
                                        ? null
                                        : parseIngressEnvKind(next)
                                )
                            }}
                            options={[
                                { value: 'all', label: 'Every environment' },
                                ...INGRESS_ENV_KIND_OPTIONS,
                            ]}
                        />
                    </Field>
                </div>

                <ConfigFields
                    schema={kind?.configSchema ?? {}}
                    value={config}
                    onChange={setConfig}
                />

                {kind?.secret === true ? (
                    <InlineAlert
                        tone="info"
                        title="Stored credentials stay masked"
                    >
                        <p>
                            A saved credential reads back as{' '}
                            <code>user:***</code> (or <code>***</code>). Leave
                            the mask unchanged to keep the stored hash; enter a
                            new <code>user:hash</code> to replace it.
                        </p>
                    </InlineAlert>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-3">
                    <Checkbox
                        label="Enforced"
                        description="A more specific scope cannot change these keys."
                        checked={enforced}
                        onCheckedChange={setEnforced}
                    />
                    <Button loading={upsert.pending} onClick={save}>
                        Save value
                    </Button>
                </div>
            </div>
        </Panel>
    )
}

function ValueRow({
    value,
    pending,
    onDelete,
}: {
    value: IngressValue
    pending: boolean
    onDelete: () => Promise<unknown>
}) {
    const [doomed, setDoomed] = useState(false)
    const scope =
        value.envKind === null
            ? value.scopeKind
            : `${value.scopeKind} ${value.envKind}`

    return (
        <div className="border-border flex items-start justify-between gap-3 rounded-md border px-3 py-2">
            <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                    <Badge>{value.scopeKind}</Badge>
                    {value.envKind === null ? null : (
                        <Badge>{value.envKind}</Badge>
                    )}
                    {value.enforced ? <Badge>Enforced</Badge> : null}
                </div>
                <pre className="text-muted-foreground mt-1 overflow-auto text-xs">
                    {JSON.stringify(value.config)}
                </pre>
            </div>
            <Button
                size="sm"
                variant="quiet"
                onClick={() => {
                    setDoomed(true)
                }}
            >
                Remove
            </Button>
            <ConfirmDialog
                open={doomed}
                onOpenChange={setDoomed}
                title={`Remove the ${scope} delta?`}
                consequence="The delta leaves the draft. Live traffic keeps the last published config until you publish; after that publish the base config applies to these keys."
                confirmLabel="Remove value"
                pending={pending}
                onConfirm={onDelete}
            />
        </div>
    )
}

function Preview({
    definitionId,
    scopeKind,
    groupId,
    serviceId,
}: {
    definitionId: string
    scopeKind: IngressScopeKind
    groupId: string | null
    serviceId: string | null
}) {
    const preview = usePreviewIngress()
    const [envKind, setEnvKind] = useState<IngressEnvKind>('production')

    const run = () => {
        preview.mutate({
            envKind,
            ...(scopeKind !== 'global' && groupId !== null ? { groupId } : {}),
            ...(scopeKind === 'service' && serviceId !== null
                ? { serviceId }
                : {}),
            definitionIds: [definitionId],
        })
    }

    return (
        <Panel
            title="Preview"
            description="The exact config for one environment, with where each key came from."
            actions={
                <Button
                    loading={preview.isPending}
                    disabled={envKind.trim() === ''}
                    onClick={run}
                >
                    Preview
                </Button>
            }
        >
            <div className="grid gap-3 px-4 py-4">
                <Field label="Environment" required>
                    <Select
                        value={envKind}
                        onValueChange={(next) => {
                            const parsed = parseIngressEnvKind(next)
                            if (parsed !== null) setEnvKind(parsed)
                        }}
                        options={INGRESS_ENV_KIND_OPTIONS}
                    />
                </Field>

                {preview.isError ? (
                    <p className="text-sm text-destructive">
                        {preview.error instanceof Error
                            ? preview.error.message
                            : 'Preview failed.'}
                    </p>
                ) : null}

                {(preview.data?.issues ?? []).map((issue) => (
                    <p
                        key={`${issue.definitionId}-${issue.code}`}
                        className="text-sm text-destructive"
                    >
                        {issue.message}
                    </p>
                ))}

                {(preview.data?.items ?? []).map((item) => (
                    <div key={item.definitionId} className="grid gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{item.name}</span>
                            <Badge>{item.kind}</Badge>
                            {item.suppressed.map((entry) => (
                                <Badge key={`${entry.key}-${entry.valueId}`}>
                                    {entry.key} held by enforcement
                                </Badge>
                            ))}
                        </div>
                        {item.rendered === null ? (
                            <p className="text-sm text-destructive">
                                {item.issues
                                    .map(
                                        (issue) =>
                                            `${issue.path}: ${issue.message}`
                                    )
                                    .join('; ')}
                            </p>
                        ) : (
                            <CodeBlock
                                label={`${item.name} rendered`}
                                code={JSON.stringify(item.rendered, null, 2)}
                                lang="json"
                            />
                        )}
                        <Textarea
                            readOnly
                            value={JSON.stringify(item.config, null, 2)}
                            rows={3}
                            aria-label="Effective config"
                        />
                    </div>
                ))}
            </div>
        </Panel>
    )
}
