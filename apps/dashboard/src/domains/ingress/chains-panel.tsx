'use client'

import { useState } from 'react'

import type {
    IngressChain,
    IngressEnvKind,
    IngressKind,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    CodeBlock,
    ConfirmDialog,
    EmptyState,
    Field,
    Panel,
    Select,
    Stack,
    Switch,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

import { GroupPicker } from '@/domains/tree/components/groups-projects/group-picker'
import { useTree } from '@/domains/tree/core/store'

import { INGRESS_ENV_KIND_OPTIONS, parseIngressEnvKind } from './routes-model'
import {
    useCreateIngressChain,
    useDeleteIngressChain,
    useIngressChains,
    useIngressMiddlewares,
    usePreviewIngressChain,
    useUpdateIngressChain,
} from './hooks'

type ScopeKind = 'global' | 'group' | 'service'

const SCOPES: { value: ScopeKind; label: string }[] = [
    { value: 'global', label: 'Every service' },
    { value: 'group', label: 'One group' },
    { value: 'service', label: 'One service' },
]

const kindLabel = (kinds: readonly IngressKind[], id: string): string =>
    kinds.find((kind) => kind.id === id)?.label ?? id

/**
 * A chain is an ordered set of middleware definitions: the thing a route attaches.
 *
 * Entries are ordered by their position in the array (the server assigns it), a definition appears
 * once, and each entry may carry an override delta over the definition's resolved config. Preview
 * renders the chain in order, so an operator sees exactly what a route would publish.
 */
export function ChainsPanel({ kinds }: { kinds: readonly IngressKind[] }) {
    const chains = useIngressChains()
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [creating, setCreating] = useState(false)
    const selected = chains.data?.items.find((item) => item.id === selectedId)
    const key = creating ? 'new' : (selected?.id ?? 'none')

    return (
        <Panel
            title="Chains"
            meta={chains.data?.items.length ?? undefined}
            description="Ordered middleware a route attaches. A definition appears once; an entry may override part of it."
            actions={
                <Button
                    onClick={() => {
                        setCreating(true)
                        setSelectedId(null)
                    }}
                >
                    New chain
                </Button>
            }
            padded
        >
            <Stack gap={3}>
                {(chains.data?.items ?? []).length === 0 && !creating ? (
                    <EmptyState
                        title="No chains yet"
                        hint="A chain is what a route names: security, then rewrites, then buffering."
                        action={
                            <Button
                                onClick={() => {
                                    setCreating(true)
                                }}
                            >
                                New chain
                            </Button>
                        }
                    />
                ) : (
                    (chains.data?.items ?? []).map((chain) => (
                        <button
                            key={chain.id}
                            type="button"
                            onClick={() => {
                                setCreating(false)
                                setSelectedId(chain.id)
                            }}
                            className={`border-border flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left ${
                                chain.id === selectedId
                                    ? 'bg-muted'
                                    : 'hover:bg-muted/50'
                            }`}
                        >
                            <span className="font-medium">{chain.name}</span>
                            <span className="flex items-center gap-2">
                                <Badge>
                                    {chain.entries.length} entr
                                    {chain.entries.length === 1 ? 'y' : 'ies'}
                                </Badge>
                                <Badge>{chain.scopeKind}</Badge>
                            </span>
                        </button>
                    ))
                )}

                {creating || selected !== undefined ? (
                    <ChainEditor
                        key={key}
                        chain={selected}
                        kinds={kinds}
                        onDone={(id) => {
                            setCreating(false)
                            setSelectedId(id ?? null)
                        }}
                        onCancel={() => {
                            setCreating(false)
                            setSelectedId(null)
                        }}
                    />
                ) : null}
            </Stack>
        </Panel>
    )
}

function ChainEditor({
    chain,
    kinds,
    onDone,
    onCancel,
}: {
    chain: IngressChain | undefined
    kinds: readonly IngressKind[]
    onDone: (id: string | null) => void
    onCancel: () => void
}) {
    const definitions = useIngressMiddlewares()
    const tree = useTree()
    const create = useCreateIngressChain({
        onDone: () => {
            onDone(null)
        },
    })
    const update = useUpdateIngressChain({
        onDone: () => {
            onDone(chain?.id ?? null)
        },
    })
    const remove = useDeleteIngressChain({
        onDone: () => {
            onDone(null)
        },
    })

    const [name, setName] = useState(chain?.name ?? '')
    const [scopeKind, setScopeKind] = useState<ScopeKind>(
        chain?.scopeKind ?? 'global'
    )
    const [groupId, setGroupId] = useState(chain?.groupId ?? '')
    const [serviceId, setServiceId] = useState(chain?.serviceId ?? '')
    const [entries, setEntries] = useState(
        chain?.entries.map((entry) => ({
            definitionId: entry.definitionId,
            overrides: entry.overrides,
            enabled: entry.enabled,
        })) ?? []
    )
    const [adding, setAdding] = useState('')
    const [doomed, setDoomed] = useState(false)
    const serviceOptions = tree.state.services.map((service) => ({
        value: service.id,
        label: service.name,
        description: service.slug,
    }))

    const available = (definitions.data?.items ?? []).filter(
        (definition) =>
            !entries.some((entry) => entry.definitionId === definition.id)
    )

    const save = () => {
        if (chain === undefined) {
            create.mutate({
                name: name.trim(),
                scopeKind,
                enabled: true,
                ...(scopeKind === 'group' ? { groupId } : {}),
                ...(scopeKind === 'service' ? { serviceId } : {}),
                entries,
            })
            return
        }
        update.mutate({
            id: chain.id,
            body: {
                name: name.trim(),
                entries,
                rowVersion: chain.rowVersion,
            },
        })
    }

    return (
        <div className="border-border grid gap-4 rounded-md border p-3">
            <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Name" required>
                    <TextInput
                        value={name}
                        onChange={(event) => {
                            setName(event.target.value)
                        }}
                        placeholder="public-security"
                    />
                </Field>
                <Field label="Scope">
                    <Select
                        value={scopeKind}
                        onValueChange={(next) => {
                            setScopeKind(next as ScopeKind)
                        }}
                        options={[...SCOPES]}
                        disabled={chain !== undefined}
                    />
                </Field>
                {scopeKind === 'group' ? (
                    <Field label="Group">
                        <GroupPicker
                            value={groupId}
                            onChange={setGroupId}
                            disabled={chain !== undefined}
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
                            disabled={chain !== undefined}
                        />
                    </Field>
                ) : null}
            </div>

            <div className="grid gap-2">
                <p className="text-muted-foreground text-sm">
                    Entries run in this order.
                </p>
                {entries.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No entries yet.
                    </p>
                ) : (
                    entries.map((entry, index) => (
                        <div
                            key={`${entry.definitionId}-${String(index)}`}
                            className="border-border grid gap-2 rounded-md border px-3 py-2"
                        >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="flex items-center gap-2">
                                    <Badge>{index + 1}</Badge>
                                    <span className="font-medium">
                                        {definitions.data?.items.find(
                                            (definition) =>
                                                definition.id ===
                                                entry.definitionId
                                        )?.name ?? entry.definitionId}
                                    </span>
                                </span>
                                <span className="flex items-center gap-2">
                                    <Switch
                                        checked={entry.enabled}
                                        onCheckedChange={(checked) => {
                                            setEntries((current) =>
                                                current.map((item, at) =>
                                                    at === index
                                                        ? {
                                                              ...item,
                                                              enabled: checked,
                                                          }
                                                        : item
                                                )
                                            )
                                        }}
                                        aria-label="Entry enabled"
                                    />
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        onClick={() => {
                                            setEntries((current) =>
                                                current.filter(
                                                    (_, at) => at !== index
                                                )
                                            )
                                        }}
                                    >
                                        Remove
                                    </Button>
                                </span>
                            </div>
                            <OverrideField
                                value={entry.overrides}
                                onChange={(overrides) => {
                                    setEntries((current) =>
                                        current.map((item, at) =>
                                            at === index
                                                ? { ...item, overrides }
                                                : item
                                        )
                                    )
                                }}
                            />
                        </div>
                    ))
                )}

                <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-56 flex-1">
                        <Field label="Add middleware">
                            <Select
                                value={adding}
                                onValueChange={setAdding}
                                options={available.map((definition) => ({
                                    value: definition.id,
                                    label: `${definition.name} · ${definition.kind}`,
                                }))}
                                placeholder="Choose a definition…"
                            />
                        </Field>
                    </div>
                    <Button
                        disabled={adding === ''}
                        onClick={() => {
                            setEntries((current) => [
                                ...current,
                                {
                                    definitionId: adding,
                                    overrides: {},
                                    enabled: true,
                                },
                            ])
                            setAdding('')
                        }}
                    >
                        Add entry
                    </Button>
                </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <div className="flex gap-2">
                    <Button variant="quiet" onClick={onCancel}>
                        Cancel
                    </Button>
                    <Button
                        loading={create.pending || update.pending}
                        disabled={name.trim() === ''}
                        onClick={save}
                    >
                        {chain === undefined ? 'Create chain' : 'Save chain'}
                    </Button>
                </div>
                {chain === undefined ? null : (
                    <>
                        <Button
                            variant="danger"
                            loading={remove.pending}
                            onClick={() => {
                                setDoomed(true)
                            }}
                        >
                            Delete chain
                        </Button>
                        <ConfirmDialog
                            open={doomed}
                            onOpenChange={setDoomed}
                            title={`Delete chain ${chain.name}?`}
                            consequence="Routes that name this chain keep its id, and the next publish refuses until you remove it from them. The server refuses to delete a chain a route still names."
                            confirmLabel="Delete chain"
                            pending={remove.pending}
                            onConfirm={() => remove.mutateAsync(chain.id)}
                        />
                    </>
                )}
            </div>

            {chain === undefined ? null : (
                <ChainPreview chainId={chain.id} kinds={kinds} />
            )}
        </div>
    )
}

function OverrideField({
    value,
    onChange,
}: {
    value: Record<string, unknown>
    onChange: (value: Record<string, unknown>) => void
}) {
    const [text, setText] = useState(() =>
        Object.keys(value).length === 0 ? '' : JSON.stringify(value, null, 2)
    )
    const [error, setError] = useState<string | null>(null)

    return (
        <div className="grid gap-1">
            <Textarea
                value={text}
                rows={2}
                aria-label="Entry overrides"
                placeholder='Override part of the config, e.g. { "average": 50 }'
                onChange={(event) => {
                    setText(event.target.value)
                    if (event.target.value.trim() === '') {
                        setError(null)
                        onChange({})
                        return
                    }
                    try {
                        const parsed = JSON.parse(event.target.value) as unknown
                        if (
                            typeof parsed !== 'object' ||
                            parsed === null ||
                            Array.isArray(parsed)
                        ) {
                            setError('An override is a JSON object.')
                            return
                        }
                        onChange(parsed as Record<string, unknown>)
                        setError(null)
                    } catch {
                        setError('Not valid JSON.')
                    }
                }}
            />
            {error === null ? null : (
                <p className="text-xs text-destructive">{error}</p>
            )}
        </div>
    )
}

function ChainPreview({
    chainId,
    kinds,
}: {
    chainId: string
    kinds: readonly IngressKind[]
}) {
    const preview = usePreviewIngressChain()
    const [envKind, setEnvKind] = useState<IngressEnvKind>('production')

    return (
        <div className="grid gap-3 border-t pt-3">
            <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-48 flex-1">
                    <Field label="Preview environment">
                        <Select
                            value={envKind}
                            onValueChange={(next) => {
                                const parsed = parseIngressEnvKind(next)
                                if (parsed !== null) setEnvKind(parsed)
                            }}
                            options={INGRESS_ENV_KIND_OPTIONS}
                        />
                    </Field>
                </div>
                <Button
                    loading={preview.isPending}
                    onClick={() => {
                        preview.mutate({ id: chainId, envKind })
                    }}
                >
                    Preview chain
                </Button>
            </div>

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
                <div
                    key={`${item.definitionId}-${String(item.position)}`}
                    className="grid gap-2"
                >
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge>{item.position + 1}</Badge>
                        <span className="font-medium">{item.name}</span>
                        <Badge>{kindLabel(kinds, item.kind)}</Badge>
                        {item.enabled ? null : <Badge>Off</Badge>}
                    </div>
                    {item.rendered === null ? (
                        <p className="text-sm text-destructive">
                            {item.issues
                                .map(
                                    (issue) => `${issue.path}: ${issue.message}`
                                )
                                .join('; ') || 'Not rendered.'}
                        </p>
                    ) : (
                        <CodeBlock
                            label={`${item.name} rendered`}
                            code={JSON.stringify(item.rendered, null, 2)}
                            lang="json"
                        />
                    )}
                </div>
            ))}
        </div>
    )
}
