'use client'

import { useState } from 'react'

import type {
    PlatformSecretKind,
    PlatformSecretReveal,
    PlatformSecretVersionView,
    PlatformSecretView,
} from '@deployer/bff-contracts/modules/secrets-providers'
import {
    Button,
    CopyButton,
    DataTable,
    Dialog,
    DialogContent,
    EmptyState,
    Field,
    InlineAlert,
    Panel,
    Select,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import {
    useCreatePlatformSecret,
    useDeletePlatformSecret,
    usePlatformSecretHistory,
    usePlatformSecrets,
    useRevealPlatformSecret,
    useRotatePlatformSecret,
} from '../hooks'
import {
    emptyPlatformSecretForm,
    PLATFORM_SECRET_KIND_LABEL,
    PLATFORM_SECRET_KINDS,
    platformSecretCreateBody,
    platformSecretFormErrors,
    platformSecretScopeLabel,
    type PlatformSecretForm,
} from '../model'

/**
 * Settings → Secrets → Named platform secrets.
 *
 * The list/history carry metadata only. A value enters this component only
 * through the guarded reveal answer and is shown in a one-shot dialog.
 */
export function PlatformSecretsPanel() {
    const secrets = usePlatformSecrets()
    const create = useCreatePlatformSecret(() => {
        setForm(emptyPlatformSecretForm())
        setCreating(false)
    })
    const rotate = useRotatePlatformSecret(() => {
        setRotating(null)
        setRotateValue('')
    })
    const remove = useDeletePlatformSecret()
    const [creating, setCreating] = useState(false)
    const [form, setForm] = useState<PlatformSecretForm>(
        emptyPlatformSecretForm()
    )
    const [rotating, setRotating] = useState<string | null>(null)
    const [rotateValue, setRotateValue] = useState('')
    const [historyFor, setHistoryFor] = useState<string | null>(null)
    const [revealed, setRevealed] = useState<PlatformSecretReveal | null>(null)
    const reveal = useRevealPlatformSecret(setRevealed)
    const history = usePlatformSecretHistory(historyFor)
    const errors = platformSecretFormErrors(form)
    const canCreate = Object.keys(errors).length === 0
    const rows: readonly PlatformSecretView[] = secrets.data?.secrets ?? []

    return (
        <Panel
            title="Named platform secrets"
            description="Tenant/project/environment-scoped named secrets with immutable sealed versions. Values are write-only except through a guarded reveal."
            actions={
                <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                        setCreating((value) => !value)
                    }}
                >
                    {creating ? 'Close' : 'New secret'}
                </Button>
            }
            padded
        >
            <div className="space-y-4">
                {secrets.isError ? (
                    <InlineAlert tone="danger" title="Couldn’t read secrets">
                        <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void secrets.refetch()}
                        >
                            Try again
                        </Button>
                    </InlineAlert>
                ) : null}
                {creating ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Key" error={errors.key}>
                            <TextInput
                                value={form.key}
                                onChange={(event) => {
                                    setForm({
                                        ...form,
                                        key: event.target.value,
                                    })
                                }}
                                placeholder="DATABASE_PASSWORD"
                                autoComplete="off"
                            />
                        </Field>
                        <Field label="Kind">
                            <Select
                                value={form.kind}
                                onValueChange={(value) => {
                                    setForm({
                                        ...form,
                                        kind: value as PlatformSecretKind,
                                    })
                                }}
                                options={PLATFORM_SECRET_KINDS.map((kind) => ({
                                    value: kind,
                                    label: PLATFORM_SECRET_KIND_LABEL[kind],
                                }))}
                            />
                        </Field>
                        <Field label="Description">
                            <TextInput
                                value={form.description}
                                onChange={(event) => {
                                    setForm({
                                        ...form,
                                        description: event.target.value,
                                    })
                                }}
                                autoComplete="off"
                            />
                        </Field>
                        <Field label="Project id (optional)">
                            <TextInput
                                value={form.projectId}
                                onChange={(event) => {
                                    setForm({
                                        ...form,
                                        projectId: event.target.value,
                                    })
                                }}
                                mono
                                autoComplete="off"
                            />
                        </Field>
                        <Field label="Environment id (optional)">
                            <TextInput
                                value={form.environmentId}
                                onChange={(event) => {
                                    setForm({
                                        ...form,
                                        environmentId: event.target.value,
                                    })
                                }}
                                mono
                                autoComplete="off"
                            />
                        </Field>
                        <div className="sm:col-span-2">
                            <Field
                                label="Value"
                                hint="Sealed at rest; never shown again in the list."
                                error={errors.value}
                            >
                                <TextInput
                                    type="password"
                                    value={form.value}
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            value: event.target.value,
                                        })
                                    }}
                                    autoComplete="new-password"
                                />
                            </Field>
                        </div>
                        {errors.projectId !== undefined ||
                        errors.environmentId !== undefined ? (
                            <p className="text-fault text-sm sm:col-span-2">
                                {errors.projectId ?? errors.environmentId}
                            </p>
                        ) : null}
                        <div className="sm:col-span-2">
                            <Button
                                loading={create.pending}
                                disabled={!canCreate}
                                onClick={() => {
                                    create.mutate(
                                        platformSecretCreateBody(form)
                                    )
                                }}
                            >
                                Create secret
                            </Button>
                        </div>
                    </div>
                ) : null}
                <DataTable
                    caption="Named platform secrets"
                    rows={rows}
                    getRowId={(row) => row.id}
                    columns={[
                        {
                            id: 'key',
                            header: 'Key',
                            primary: true,
                            cell: (row) => row.key,
                        },
                        {
                            id: 'kind',
                            header: 'Kind',
                            cell: (row) => PLATFORM_SECRET_KIND_LABEL[row.kind],
                        },
                        {
                            id: 'scope',
                            header: 'Scope',
                            cell: (row) => platformSecretScopeLabel(row),
                        },
                        {
                            id: 'version',
                            header: 'Version',
                            align: 'end',
                            cell: (row) => `v${String(row.currentVersion)}`,
                        },
                        {
                            id: 'updated',
                            header: 'Updated',
                            cell: (row) => <Time value={row.updatedAt} />,
                        },
                        {
                            id: 'actions',
                            header: 'Actions',
                            cell: (row) => (
                                <div className="flex flex-wrap gap-2">
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        loading={reveal.pending}
                                        onClick={() => {
                                            reveal.mutate(row.id)
                                        }}
                                    >
                                        Reveal
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        onClick={() => {
                                            setRotating(row.id)
                                            setRotateValue('')
                                        }}
                                    >
                                        Rotate
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        onClick={() => {
                                            setHistoryFor(
                                                historyFor === row.id
                                                    ? null
                                                    : row.id
                                            )
                                        }}
                                    >
                                        Versions
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="danger"
                                        loading={remove.pending}
                                        onClick={() => {
                                            remove.mutate(row.id)
                                        }}
                                    >
                                        Delete
                                    </Button>
                                </div>
                            ),
                        },
                    ]}
                    empty={
                        <EmptyState
                            title="No named secrets"
                            hint="Create one here; it is sealed with the platform codec and versioned."
                        />
                    }
                />
                {historyFor !== null ? (
                    <div className="space-y-2">
                        <h3 className="text-sm font-medium">Versions</h3>
                        {history.isPending ? (
                            <p className="text-muted-foreground text-sm">
                                Loading versions…
                            </p>
                        ) : history.isError ? (
                            <p className="text-fault text-sm">
                                Versions could not be read.
                            </p>
                        ) : (
                            <ul className="space-y-1 text-sm">
                                {history.data?.versions.map(
                                    (version: PlatformSecretVersionView) => (
                                        <li key={version.id}>
                                            v{String(version.version)} ·{' '}
                                            {version.origin} ·{' '}
                                            {String(version.sizeBytes)} bytes ·{' '}
                                            <Time value={version.createdAt} />
                                        </li>
                                    )
                                )}
                            </ul>
                        )}
                    </div>
                ) : null}
            </div>
            <Dialog
                open={rotating !== null}
                onOpenChange={(open) => {
                    if (!open) setRotating(null)
                }}
            >
                <DialogContent
                    title="Rotate platform secret"
                    footer={
                        <Button
                            loading={rotate.pending}
                            disabled={rotateValue === ''}
                            onClick={() => {
                                if (rotating === null) return
                                rotate.mutate({
                                    secretId: rotating,
                                    body: { value: rotateValue },
                                })
                            }}
                        >
                            Rotate
                        </Button>
                    }
                >
                    <Field label="New value">
                        <TextInput
                            type="password"
                            value={rotateValue}
                            onChange={(event) => {
                                setRotateValue(event.target.value)
                            }}
                            autoComplete="new-password"
                        />
                    </Field>
                </DialogContent>
            </Dialog>
            <Dialog
                open={revealed !== null}
                onOpenChange={(open) => {
                    if (!open) setRevealed(null)
                }}
            >
                <DialogContent
                    title="Revealed value"
                    footer={
                        <Button
                            onClick={() => {
                                setRevealed(null)
                            }}
                        >
                            Close
                        </Button>
                    }
                >
                    {revealed === null ? null : (
                        <div className="space-y-2">
                            <p className="text-sm">
                                {revealed.key} · v{String(revealed.version)} ·
                                shown once; the reveal was audited.
                            </p>
                            <div className="flex items-start gap-2">
                                <code className="break-all">
                                    {revealed.value}
                                </code>
                                <CopyButton value={revealed.value} />
                            </div>
                        </div>
                    )}
                </DialogContent>
            </Dialog>
        </Panel>
    )
}
