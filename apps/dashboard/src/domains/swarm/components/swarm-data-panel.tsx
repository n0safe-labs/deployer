'use client'

import { useMemo, useState } from 'react'

import type {
    NetworkSwarmData,
    NetworkSwarmDataKind,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    FormSheet,
    NotChecked,
    Panel,
    ReadError,
    SegmentedControl,
    SkeletonRows,
    TextInput,
    Textarea,
    Time,
    type ActionMenuItem,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { Audit } from '@/routes'

import {
    useCreateSwarmData,
    useMountSwarmData,
    useRemoveSwarmData,
    useRotateSwarmData,
    useSwarmData,
    useUnmountSwarmData,
} from '../swarm-data-hooks'

/**
 * Swarm secrets and configs: create, rotate, mount on this service, remove.
 *
 * The value is write-only. The list the table renders is the redacted summary
 * the runtime answered with, and no control on this screen offers to reveal
 * one; a rotation asks for the new value and gets back only the new name.
 */
export function SwarmDataPanel({
    serviceName,
}: {
    /** When present, mount/unmount act on this service. */
    serviceName?: string
}) {
    const query = useSwarmData()
    const create = useCreateSwarmData()
    const rotate = useRotateSwarmData()
    const remove = useRemoveSwarmData()
    const mount = useMountSwarmData()
    const unmount = useUnmountSwarmData()

    const [kind, setKind] = useState<NetworkSwarmDataKind>('secret')
    const [creating, setCreating] = useState(false)
    const [rotating, setRotating] = useState<NetworkSwarmData | null>(null)
    const [mounting, setMounting] = useState<NetworkSwarmData | null>(null)
    const [removing, setRemoving] = useState<NetworkSwarmData | null>(null)
    const [name, setName] = useState('')
    const [value, setValue] = useState('')
    const [target, setTarget] = useState('')
    const [failure, setFailure] = useState<string | null>(null)

    const data = query.data
    const rows = useMemo(
        () =>
            kind === 'secret' ? (data?.secrets ?? []) : (data?.configs ?? []),
        [data, kind]
    )
    const unread =
        data?.notChecked.includes(kind === 'secret' ? 'secrets' : 'configs') ??
        false

    function reset() {
        setName('')
        setValue('')
        setTarget('')
        setFailure(null)
    }

    async function submitCreate() {
        setFailure(null)
        try {
            await create.mutateAsync({
                kind,
                name: name.trim(),
                data: value,
            })
            setCreating(false)
            reset()
        } catch (error) {
            setFailure(errorMessage(error))
        }
    }

    async function submitRotate() {
        if (rotating === null) return
        setFailure(null)
        try {
            await rotate.mutateAsync({
                kind: rotating.kind,
                name: rotating.name,
                data: value,
            })
            setRotating(null)
            reset()
        } catch (error) {
            setFailure(errorMessage(error))
        }
    }

    async function submitMount() {
        if (mounting === null) return
        setFailure(null)
        try {
            await mount.mutateAsync({
                kind: mounting.kind,
                serviceName: serviceName ?? '',
                name: mounting.name,
                ...(target.trim() === '' ? {} : { target: target.trim() }),
            })
            setMounting(null)
            reset()
        } catch (error) {
            setFailure(errorMessage(error))
        }
    }

    function actions(row: NetworkSwarmData): ActionMenuItem[] {
        const items: ActionMenuItem[] = []
        if (serviceName !== undefined) {
            items.push(
                {
                    label: 'Mount on this service',
                    onSelect: () => {
                        setFailure(null)
                        setValue('')
                        setTarget('')
                        setMounting(row)
                    },
                },
                {
                    label: 'Unmount from this service',
                    onSelect: () => {
                        unmount.mutate({
                            kind: row.kind,
                            serviceName,
                            name: row.name,
                        })
                    },
                }
            )
        }
        items.push(
            {
                label: 'Rotate value',
                onSelect: () => {
                    setFailure(null)
                    setValue('')
                    setRotating(row)
                },
            },
            {
                label: 'Remove',
                tone: 'danger',
                separatorBefore: true,
                onSelect: () => {
                    setRemoving(row)
                },
            }
        )
        return items
    }

    return (
        <Panel
            title="Secrets and configs"
            description="Cluster-scoped files a service mounts. Values are write-only: the list shows names, labels and times, never the stored data."
            actions={
                <Button
                    size="sm"
                    disabled={unread}
                    onClick={() => {
                        reset()
                        setCreating(true)
                    }}
                >
                    {kind === 'secret' ? 'Create secret' : 'Create config'}
                </Button>
            }
            padded={false}
        >
            <div className="border-border flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
                <SegmentedControl
                    aria-label="Swarm data kind"
                    value={kind}
                    onValueChange={(next) => {
                        setKind(next as NetworkSwarmDataKind)
                    }}
                    options={[
                        {
                            value: 'secret',
                            label: `Secrets${data === undefined ? '' : ` (${String(data.secrets.length)})`}`,
                        },
                        {
                            value: 'config',
                            label: `Configs${data === undefined ? '' : ` (${String(data.configs.length)})`}`,
                        },
                    ]}
                />
                {serviceName === undefined ? (
                    <span className="text-muted-foreground text-sm">
                        Open a service to mount one.
                    </span>
                ) : (
                    <span className="text-muted-foreground text-sm">
                        Mount actions target{' '}
                        <span className="font-mono">{serviceName}</span>.
                    </span>
                )}
            </div>

            {data === undefined ? (
                query.isError ? (
                    <ReadError
                        what="the swarm data"
                        onRetry={() => void query.refetch()}
                    />
                ) : (
                    <SkeletonRows rows={4} />
                )
            ) : unread ? (
                <div className="p-4">
                    <NotChecked
                        sources={[
                            kind === 'secret'
                                ? 'the swarm secrets'
                                : 'the swarm configs',
                        ]}
                        onRetry={() => void query.refetch()}
                    >
                        {data.detail ??
                            'The runtime did not answer, so this list is empty rather than empty of objects.'}
                    </NotChecked>
                </div>
            ) : (
                <DataTable
                    caption={`Swarm ${kind === 'secret' ? 'secrets' : 'configs'}`}
                    rows={rows}
                    getRowId={(row) => row.id}
                    maxHeight="none"
                    columns={[
                        {
                            id: 'name',
                            header: 'Name',
                            primary: true,
                            cell: (row) => (
                                <span className="font-mono text-sm">
                                    {row.name}
                                </span>
                            ),
                        },
                        {
                            id: 'labels',
                            header: 'Labels',
                            hideBelow: 'lg',
                            cell: (row) => {
                                const entries = Object.entries(row.labels)
                                if (entries.length === 0) {
                                    return (
                                        <span className="text-muted-foreground text-sm">
                                            None
                                        </span>
                                    )
                                }
                                return (
                                    <span className="flex flex-wrap gap-1">
                                        {entries
                                            .slice(0, 3)
                                            .map(([key, value]) => (
                                                <Badge key={key}>
                                                    {key}={value}
                                                </Badge>
                                            ))}
                                        {entries.length > 3 ? (
                                            <Badge>+{entries.length - 3}</Badge>
                                        ) : null}
                                    </span>
                                )
                            },
                        },
                        {
                            id: 'updated',
                            header: 'Updated',
                            align: 'end',
                            hideBelow: 'sm',
                            cell: (row) => <Time value={row.updatedAt} />,
                        },
                    ]}
                    rowActions={actions}
                    rowActionsLabel={(row) => `Actions for ${row.name}`}
                    empty={
                        <EmptyState
                            title={
                                kind === 'secret'
                                    ? 'No swarm secrets'
                                    : 'No swarm configs'
                            }
                            hint="Create one here; it becomes a mountable file in every service on the cluster."
                            action={
                                <Button
                                    size="sm"
                                    onClick={() => {
                                        reset()
                                        setCreating(true)
                                    }}
                                >
                                    {kind === 'secret'
                                        ? 'Create secret'
                                        : 'Create config'}
                                </Button>
                            }
                        />
                    }
                />
            )}

            <p className="text-muted-foreground border-border border-t px-4 py-3 text-sm">
                Every create, rotation, mount and removal is recorded in the{' '}
                <AppLink href={Audit()} className="underline">
                    platform audit log
                </AppLink>
                . The audit row names the object and the service, never the
                value.
            </p>

            <FormSheet
                open={creating}
                onOpenChange={(open) => {
                    setCreating(open)
                    if (!open) reset()
                }}
                title={
                    kind === 'secret' ? 'Create a secret' : 'Create a config'
                }
                description="The value is stored by the cluster and never returned. Name it after what reads it."
                submitLabel="Create"
                pending={create.isPending}
                error={failure ?? undefined}
                onSubmit={(event) => {
                    event.preventDefault()
                    void submitCreate()
                }}
            >
                <Field
                    label="Name"
                    hint="Letters, digits, dash, underscore or dot; the mounted default is /run/secrets/<name>."
                    required
                >
                    <TextInput
                        value={name}
                        mono
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(event) => {
                            setName(event.target.value)
                        }}
                    />
                </Field>
                <Field
                    label="Value"
                    hint="Sent once to the cluster and never shown again."
                    required
                >
                    <Textarea
                        value={value}
                        mono
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(event) => {
                            setValue(event.target.value)
                        }}
                    />
                </Field>
            </FormSheet>

            <FormSheet
                open={rotating !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setRotating(null)
                        reset()
                    }
                }}
                title={`Rotate ${rotating?.name ?? 'value'}`}
                description="A new versioned object is created, every service that mounted the old name is repointed, and the old object is dropped only when nothing still references it."
                submitLabel="Rotate"
                pending={rotate.isPending}
                error={failure ?? undefined}
                onSubmit={(event) => {
                    event.preventDefault()
                    void submitRotate()
                }}
            >
                <Field
                    label="New value"
                    hint="The previous value stays in the old object until it is no longer mounted."
                    required
                >
                    <Textarea
                        value={value}
                        mono
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(event) => {
                            setValue(event.target.value)
                        }}
                    />
                </Field>
            </FormSheet>

            <FormSheet
                open={mounting !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setMounting(null)
                        reset()
                    }
                }}
                title={`Mount ${mounting?.name ?? 'object'}`}
                description={
                    serviceName === undefined
                        ? 'Open a service first.'
                        : `Mount it on ${serviceName}. The service spec is updated in place.`
                }
                submitLabel="Mount"
                pending={mount.isPending}
                submitDisabled={serviceName === undefined}
                error={failure ?? undefined}
                onSubmit={(event) => {
                    event.preventDefault()
                    void submitMount()
                }}
            >
                <Field
                    label="Container path"
                    hint="Leave empty for the engine default: /run/secrets/<name>."
                    optional
                >
                    <TextInput
                        value={target}
                        mono
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="/run/secrets/api-token"
                        onChange={(event) => {
                            setTarget(event.target.value)
                        }}
                    />
                </Field>
            </FormSheet>

            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoving(null)
                }}
                title={`Remove ${removing?.name ?? 'this object'}?`}
                consequence="The cluster object is deleted. A service that still mounts it keeps its current task until the next update, then fails to start."
                confirmLabel="Remove"
                confirmPhrase={removing?.name}
                pending={remove.isPending}
                onConfirm={() => {
                    if (removing === null) return
                    void remove
                        .mutateAsync({
                            kind: removing.kind,
                            name: removing.name,
                        })
                        .then(() => {
                            setRemoving(null)
                        })
                        .catch(() => undefined)
                }}
            />
        </Panel>
    )
}
