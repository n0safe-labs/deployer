'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type {
    CloudAccountView,
    CloudAccountValidation,
    CloudJoinReadiness,
    CloudProvider,
    CloudServerStatus,
    CloudServerView,
} from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    MonoId,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    rules,
    Select,
    StatusMark,
    TextInput,
    Time,
    type Tone,
    useFormState,
} from '@deployer/ui/dashboard'

import { PasswordInput } from '@/components/forms/password-input'
import { formatMemoryMb } from '@/domains/fleet/models/labels'
import {
    useAccountValidations,
    useAdoptCloudServer,
    useCreateCloudAccount,
    useCreateCloudServer,
    useDeleteCloudAccount,
    useDestroyCloudServer,
    useProvisioningOptions,
    useProvisioningOverview,
    useReconcileCloudServers,
    useUpdateCloudAccount,
    useValidateCloudAccount,
} from '@/domains/fleet/hooks/provision-hooks'
import {
    adoptionProofHint,
    validationOutcomeLabel,
    validationTimelineSummary,
} from '@/domains/fleet/models/provisioning-model'

import { FleetTabs } from '../_components/fleet-tabs'

const PROVIDERS: { value: CloudProvider; label: string }[] = [
    { value: 'hetzner', label: 'Hetzner Cloud' },
    { value: 'digitalocean', label: 'DigitalOcean' },
]

const SERVER_STATUS: Record<CloudServerStatus, { tone: Tone; word: string }> = {
    requested: { tone: 'idle', word: 'Requested' },
    creating: { tone: 'motion', word: 'Creating' },
    running: { tone: 'live', word: 'Running' },
    failed: { tone: 'fault', word: 'Failed' },
    destroyed: { tone: 'idle', word: 'Destroyed' },
}

function providerLabel(provider: CloudProvider): string {
    return (
        PROVIDERS.find((entry) => entry.value === provider)?.label ?? provider
    )
}

function AccountSheet({
    account,
    onClose,
}: {
    account: CloudAccountView | null
    onClose: () => void
}) {
    const create = useCreateCloudAccount()
    const update = useUpdateCloudAccount()
    const form = useFormState({
        initial: {
            provider: account?.provider ?? 'hetzner',
            label: account?.label ?? '',
            apiToken: '',
            state:
                account === null
                    ? 'active'
                    : account.isActive
                      ? 'active'
                      : 'disabled',
        },
        rules: {
            label: [rules.required('Enter a label for this account')],
            apiToken: [
                (value: string) =>
                    account !== null || value.trim().length > 0
                        ? undefined
                        : 'Enter the provider API token',
            ],
        },
    })
    const pending = account === null ? create.pending : update.pending
    const failure = account === null ? create.error : update.error

    function submit() {
        const values = {
            label: form.values.label.trim(),
            apiToken: form.values.apiToken.trim(),
            isActive: form.values.state === 'active',
        }
        if (account === null) {
            create.mutate(
                {
                    provider: form.values.provider,
                    label: values.label,
                    apiToken: values.apiToken,
                    isActive: values.isActive,
                },
                { onSuccess: onClose }
            )
            return
        }
        update.mutate(
            {
                id: account.id,
                label: values.label,
                isActive: values.isActive,
                ...(values.apiToken === ''
                    ? {}
                    : { apiToken: values.apiToken }),
            },
            { onSuccess: onClose }
        )
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={
                account === null
                    ? 'Add a cloud account'
                    : `Edit ${account.label}`
            }
            description="The API token is encrypted at rest and never returned. Creating an account proves it against the provider first."
            submitLabel={account === null ? 'Add account' : 'Save account'}
            pending={pending}
            error={failure ? errorMessage(failure) : undefined}
            onSubmit={form.submit(submit)}
        >
            {account === null ? (
                <Field label="Provider" required>
                    <Select
                        value={form.values.provider}
                        onValueChange={(provider) => {
                            form.set('provider', provider as CloudProvider)
                        }}
                        options={PROVIDERS}
                    />
                </Field>
            ) : (
                <Field label="Provider">
                    <p className="text-sm">{providerLabel(account.provider)}</p>
                </Field>
            )}
            <Field
                label="Label"
                hint="How this account is listed on the Provision page."
                error={form.error('label')}
                required
            >
                <TextInput {...form.bind('label')} autoComplete="off" />
            </Field>
            <Field
                label={account === null ? 'API token' : 'New API token'}
                hint={
                    account === null
                        ? 'A read/write token that can create and delete servers.'
                        : 'Leave empty to keep the saved token.'
                }
                error={form.error('apiToken')}
                required={account === null}
            >
                <PasswordInput
                    {...form.bind('apiToken')}
                    autoComplete="new-password"
                />
            </Field>
            <Field label="State">
                <Select
                    value={form.values.state}
                    onValueChange={(state) => {
                        form.set('state', state)
                    }}
                    options={[
                        { value: 'active', label: 'Active' },
                        { value: 'disabled', label: 'Disabled' },
                    ]}
                />
            </Field>
        </FormSheet>
    )
}

function CreateServerSheet({
    accounts,
    joinReadiness,
    onClose,
}: {
    accounts: readonly CloudAccountView[]
    joinReadiness: CloudJoinReadiness | null
    onClose: () => void
}) {
    const create = useCreateCloudServer()
    const form = useFormState({
        initial: {
            accountId: accounts[0]?.id ?? '',
            name: '',
            region: '',
            size: '',
            image: '',
            sshKeys: '',
        },
        rules: {
            accountId: [rules.required('Choose an account')],
            name: [rules.required('Enter a server name')],
            region: [rules.required('Choose a region')],
            size: [rules.required('Choose a size')],
            image: [rules.required('Choose an image')],
        },
    })
    const options = useProvisioningOptions(
        form.values.accountId === '' ? null : form.values.accountId,
        form.values.region === '' ? undefined : form.values.region
    )
    const data = options.data
    const regions = data?.regions ?? []
    const sizes = data?.sizes ?? []
    const images = data?.images ?? []

    function changeAccount(accountId: string) {
        form.setValues({
            ...form.values,
            accountId,
            region: '',
            size: '',
            image: '',
        })
    }

    function changeRegion(region: string) {
        form.setValues({ ...form.values, region, size: '', image: '' })
    }

    const submit = form.submit((values) => {
        const keys = values.sshKeys
            .split(',')
            .map((key) => key.trim())
            .filter((key) => key.length > 0)
        create.mutate(
            {
                accountId: values.accountId,
                name: values.name.trim(),
                region: values.region,
                size: values.size,
                image: values.image,
                ...(keys.length === 0 ? {} : { sshKeys: keys }),
            },
            { onSuccess: onClose }
        )
    })

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Create a cloud server"
            description="The server joins the swarm with a worker token and starts the node agent from this fleet's image. It is created only when every join prerequisite is present."
            submitLabel="Create server"
            pending={create.pending}
            error={create.error ? errorMessage(create.error) : undefined}
            onSubmit={submit}
        >
            {joinReadiness !== null && !joinReadiness.ready ? (
                <InlineAlert tone="warn" title="The join path is incomplete">
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                        {joinReadiness.gaps.map((gap) => (
                            <li key={gap.key}>
                                <span className="font-mono text-xs">
                                    {gap.env}
                                </span>{' '}
                                — {gap.message}
                            </li>
                        ))}
                    </ul>
                </InlineAlert>
            ) : null}
            <Field label="Account" error={form.error('accountId')} required>
                <Select
                    value={form.values.accountId}
                    onValueChange={changeAccount}
                    options={accounts.map((account) => ({
                        value: account.id,
                        label: `${account.label} (${providerLabel(account.provider)})`,
                    }))}
                />
            </Field>
            <Field
                label="Name"
                hint="The provider's hostname for this machine."
                error={form.error('name')}
                required
            >
                <TextInput
                    {...form.bind('name')}
                    autoComplete="off"
                    placeholder="node-eu-1"
                />
            </Field>
            <Field
                label="Region"
                error={form.error('region')}
                required
                hint={
                    data?.notChecked.includes('regions')
                        ? 'Regions could not be read from the provider.'
                        : undefined
                }
            >
                <Select
                    value={form.values.region}
                    onValueChange={changeRegion}
                    options={regions.map((region) => ({
                        value: region.id,
                        label: region.name,
                    }))}
                />
            </Field>
            <Field
                label="Size"
                error={form.error('size')}
                required
                hint={
                    data?.notChecked.includes('sizes')
                        ? 'Sizes could not be read from the provider.'
                        : undefined
                }
            >
                <Select
                    value={form.values.size}
                    onValueChange={(size) => {
                        form.set('size', size)
                    }}
                    options={sizes.map((size) => ({
                        value: size.id,
                        label: `${size.name} — ${String(size.cpu)} vCPU, ${formatMemoryMb(size.memoryMb)}, ${String(size.diskGb)} GB`,
                    }))}
                />
            </Field>
            <Field
                label="Image"
                error={form.error('image')}
                required
                hint={
                    data?.notChecked.includes('images')
                        ? 'Images could not be read from the provider.'
                        : undefined
                }
            >
                <Select
                    value={form.values.image}
                    onValueChange={(image) => {
                        form.set('image', image)
                    }}
                    options={images.map((image) => ({
                        value: image.id,
                        label: image.description ?? image.name,
                    }))}
                />
            </Field>
            <Field
                label="SSH keys"
                hint="Optional provider key ids, names or fingerprints, comma separated."
            >
                <TextInput {...form.bind('sshKeys')} autoComplete="off" />
            </Field>
        </FormSheet>
    )
}

function AdoptServerSheet({
    accounts,
    onClose,
}: {
    accounts: readonly CloudAccountView[]
    onClose: () => void
}) {
    const adopt = useAdoptCloudServer()
    const form = useFormState({
        initial: {
            accountId: accounts[0]?.id ?? '',
            providerServerId: '',
            proof: '',
        },
        rules: {
            accountId: [rules.required('Choose an account')],
            providerServerId: [rules.required('Enter the provider server id')],
            proof: [
                (value: string) =>
                    value.trim().length >= 8
                        ? undefined
                        : 'Enter the ownership proof you wrote to the provider (at least 8 characters)',
            ],
        },
    })
    const selected = accounts.find(
        (account) => account.id === form.values.accountId
    )
    const hint = selected
        ? adoptionProofHint(selected.provider, form.values.proof)
        : 'The proof label you added to the machine at the provider.'

    const submit = form.submit((values) => {
        adopt.mutate(
            {
                accountId: values.accountId,
                providerServerId: values.providerServerId.trim(),
                proof: values.proof.trim(),
            },
            { onSuccess: onClose }
        )
    })

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Adopt an unowned cloud server"
            description="Adoption requires proof the machine belongs to you: the provider-reported server must carry the proof label/tag you name here. No provider label is changed and the machine must not already belong to another tracked row."
            submitLabel="Adopt server"
            pending={adopt.pending}
            error={adopt.error ? errorMessage(adopt.error) : undefined}
            onSubmit={submit}
        >
            <Field label="Account" error={form.error('accountId')} required>
                <Select
                    value={form.values.accountId}
                    onValueChange={(accountId) => {
                        form.set('accountId', accountId)
                    }}
                    options={accounts.map((account) => ({
                        value: account.id,
                        label: `${account.label} (${providerLabel(account.provider)})`,
                    }))}
                />
            </Field>
            <Field
                label="Provider server id"
                hint="The provider's id for the machine, not its local row id."
                error={form.error('providerServerId')}
                required
            >
                <TextInput
                    {...form.bind('providerServerId')}
                    autoComplete="off"
                    placeholder="123456"
                />
            </Field>
            <Field
                label="Ownership proof"
                hint={hint}
                error={form.error('proof')}
                required
            >
                <TextInput
                    {...form.bind('proof')}
                    autoComplete="off"
                    placeholder="adopt-proof-2026"
                />
            </Field>
            <InlineAlert tone="info" title="Manual path remains available">
                If you cannot add the proof label/tag at the provider, manage
                the machine manually; the platform refuses adoption without a
                matching proof.
            </InlineAlert>
        </FormSheet>
    )
}

function ValidationHistoryPanel({
    account,
    onClose,
}: {
    account: CloudAccountView
    onClose: () => void
}) {
    const query = useAccountValidations(account.id)
    const rows = query.data?.validations ?? []
    const summary = validationTimelineSummary(rows)
    return (
        <Panel
            title={`Validation history — ${account.label}`}
            description="Persisted provider credential checks, newest first. Details are redacted and never include the API token."
            meta={
                query.data === undefined
                    ? undefined
                    : `${String(summary.total)} attempts · ${String(summary.valid)} valid · ${String(summary.invalid)} refused`
            }
            actions={
                <Button size="sm" variant="secondary" onClick={onClose}>
                    Close history
                </Button>
            }
            padded
        >
            {query.isError && query.data === undefined ? (
                <ReadError
                    what="the validation history"
                    onRetry={() => void query.refetch()}
                />
            ) : query.isPending ? (
                <p className="text-muted-foreground text-sm">
                    Reading validation history
                </p>
            ) : rows.length === 0 ? (
                <EmptyState
                    title="No validation attempt recorded"
                    hint="Run Test token or update the credential to persist a validation attempt."
                />
            ) : (
                <ol className="divide-border divide-y rounded-md border">
                    {rows.map((row) => (
                        <li
                            key={row.id}
                            className="flex flex-col gap-1 px-3 py-2 text-sm"
                        >
                            <span className="flex flex-wrap items-center gap-2">
                                <StatusMark
                                    tone={row.valid ? 'live' : 'fault'}
                                    word={validationOutcomeLabel(row.valid)}
                                />
                                <Time value={row.checkedAt} />
                                {row.actorId === null ? null : (
                                    <span className="text-muted-foreground text-xs">
                                        by {row.actorId}
                                    </span>
                                )}
                            </span>
                            {row.detail === null ? null : (
                                <span className="text-muted-foreground text-xs">
                                    {row.detail}
                                </span>
                            )}
                        </li>
                    ))}
                </ol>
            )}
        </Panel>
    )
}

export default function FleetProvisionPage() {
    const query = useProvisioningOverview()
    const data = query.data
    const retry = () => void query.refetch()
    const accounts = data?.accounts ?? []
    const servers = data?.servers ?? []
    const joinReadiness = data?.joinReadiness ?? null
    const [accountSheet, setAccountSheet] = useState<
        CloudAccountView | null | undefined
    >(undefined)
    const [serverSheet, setServerSheet] = useState(false)
    const [adoptSheet, setAdoptSheet] = useState(false)
    const [historyAccount, setHistoryAccount] =
        useState<CloudAccountView | null>(null)
    const [doomedAccount, setDoomedAccount] = useState<CloudAccountView | null>(
        null
    )
    const [doomedServer, setDoomedServer] = useState<CloudServerView | null>(
        null
    )
    const [probes, setProbes] = useState<
        Record<string, CloudAccountValidation>
    >({})
    const validate = useValidateCloudAccount()
    const removeAccount = useDeleteCloudAccount()
    const destroy = useDestroyCloudServer()
    const reconcile = useReconcileCloudServers()

    const notChecked = data?.notChecked ?? []
    const partial = notChecked.filter(
        (source) => !(source === 'accounts' && notChecked.includes('servers'))
    )

    return (
        <PageFrame>
            <PageHeader
                title="Provision"
                description="Cloud accounts, the machines this platform created, and the join path a new node boots with."
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={retry}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                reconcile.mutate()
                            }}
                            disabled={
                                reconcile.pending || accounts.length === 0
                            }
                        >
                            {reconcile.pending ? 'Reconciling…' : 'Reconcile'}
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setAdoptSheet(true)
                            }}
                            disabled={accounts.length === 0}
                        >
                            Adopt server
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => {
                                setAccountSheet(null)
                            }}
                        >
                            Add account
                        </Button>
                    </div>
                }
            />
            <FleetTabs />

            {partial.length > 0 ? (
                <NotChecked
                    sources={partial.map((source) =>
                        source === 'joinReadiness'
                            ? 'the cloud-init join path'
                            : source
                    )}
                    onRetry={retry}
                />
            ) : null}

            {query.isError && !data ? (
                <ReadError what="cloud provisioning" onRetry={retry} />
            ) : null}

            {joinReadiness !== null ? (
                <Panel
                    title="Join path"
                    description="What the cloud-init needs before a node can join. The worker token is read from the manager at create time and is never shown here."
                    padded
                >
                    {joinReadiness.ready ? (
                        <InlineAlert
                            tone="info"
                            title="A new server can join the swarm"
                        >
                            The manager reports a worker token, and the
                            control-plane address, node image and mesh seed are
                            configured.
                        </InlineAlert>
                    ) : (
                        <div className="space-y-3">
                            <InlineAlert
                                tone="warn"
                                title="Provisioning is blocked"
                            >
                                A server will not be created until every gap is
                                closed. This prevents a node booting with a
                                blank join token.
                            </InlineAlert>
                            <ul className="divide-border divide-y rounded-md border">
                                {joinReadiness.gaps.map((gap) => (
                                    <li
                                        key={gap.key}
                                        className="flex flex-col gap-1 px-3 py-2 text-sm"
                                    >
                                        <span className="font-mono text-xs">
                                            {gap.env}
                                        </span>
                                        <span className="text-muted-foreground">
                                            {gap.message}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </Panel>
            ) : null}

            <DataTable
                caption="Cloud accounts"
                rows={accounts}
                getRowId={(account) => account.id}
                columns={[
                    {
                        id: 'label',
                        header: 'Account',
                        primary: true,
                        sortable: true,
                        cell: (account) => (
                            <span className="flex flex-col">
                                <span className="font-medium">
                                    {account.label}
                                </span>
                                <span className="text-muted-foreground text-xs">
                                    {providerLabel(account.provider)}
                                </span>
                            </span>
                        ),
                    },
                    {
                        id: 'state',
                        header: 'State',
                        cell: (account) => (
                            <StatusMark
                                tone={account.isActive ? 'live' : 'idle'}
                                word={account.isActive ? 'Active' : 'Disabled'}
                            />
                        ),
                    },
                    {
                        id: 'token',
                        header: 'Token',
                        cell: (account) => {
                            const probe = probes[account.id]
                            if (probe === undefined) {
                                return (
                                    <span className="text-muted-foreground text-sm">
                                        Not checked
                                    </span>
                                )
                            }
                            return (
                                <span className="flex flex-col gap-0.5">
                                    <StatusMark
                                        tone={probe.valid ? 'live' : 'fault'}
                                        word={probe.valid ? 'Valid' : 'Refused'}
                                    />
                                    <span className="text-muted-foreground text-xs">
                                        <Time value={probe.checkedAt} />
                                    </span>
                                </span>
                            )
                        },
                    },
                    {
                        id: 'created',
                        header: 'Added',
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (account) => <Time value={account.createdAt} />,
                    },
                ]}
                toolbar={
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                            setAccountSheet(null)
                        }}
                    >
                        Add account
                    </Button>
                }
                loading={query.isPending}
                empty={
                    <EmptyState
                        title="No cloud account yet"
                        hint="Add a Hetzner Cloud or DigitalOcean account with a read/write API token to create nodes."
                        action={
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setAccountSheet(null)
                                }}
                            >
                                Add account
                            </Button>
                        }
                    />
                }
                rowActions={(account) => [
                    {
                        label: 'Test token',
                        onSelect: () => {
                            validate.mutate(account.id, {
                                onSuccess: (probe) => {
                                    setProbes((all) => ({
                                        ...all,
                                        [account.id]: probe,
                                    }))
                                },
                            })
                        },
                    },
                    {
                        label: 'Validation history',
                        onSelect: () => {
                            setHistoryAccount(account)
                        },
                    },
                    {
                        label: 'Edit account',
                        onSelect: () => {
                            setAccountSheet(account)
                        },
                    },
                    {
                        label: 'Delete account',
                        tone: 'danger' as const,
                        separatorBefore: true,
                        onSelect: () => {
                            setDoomedAccount(account)
                        },
                    },
                ]}
                rowActionsLabel={(account) => `Actions for ${account.label}`}
            />

            {historyAccount !== null ? (
                <ValidationHistoryPanel
                    key={historyAccount.id}
                    account={historyAccount}
                    onClose={() => {
                        setHistoryAccount(null)
                    }}
                />
            ) : null}

            <DataTable
                caption="Cloud servers"
                rows={servers}
                getRowId={(server) => server.id}
                columns={[
                    {
                        id: 'name',
                        header: 'Server',
                        primary: true,
                        sortable: true,
                        cell: (server) => (
                            <span className="flex flex-col">
                                <span className="font-medium">
                                    {server.name}
                                </span>
                                <span className="text-muted-foreground font-mono text-xs">
                                    {providerLabel(server.provider)}
                                </span>
                            </span>
                        ),
                    },
                    {
                        id: 'status',
                        header: 'Status',
                        cell: (server) => (
                            <span className="flex flex-col gap-0.5">
                                <StatusMark {...SERVER_STATUS[server.status]} />
                                {server.lastError === null ? null : (
                                    <span className="text-destructive max-w-72 text-xs">
                                        {server.lastError}
                                    </span>
                                )}
                            </span>
                        ),
                    },
                    {
                        id: 'shape',
                        header: 'Region / size',
                        hideBelow: 'md',
                        cell: (server) => (
                            <span className="font-mono text-xs">
                                {server.region} · {server.size}
                            </span>
                        ),
                    },
                    {
                        id: 'ip',
                        header: 'IPv4',
                        hideBelow: 'sm',
                        cell: (server) =>
                            server.ipv4 === null ? (
                                <span className="text-muted-foreground">—</span>
                            ) : (
                                <MonoId
                                    value={server.ipv4}
                                    label="server IPv4"
                                />
                            ),
                    },
                    {
                        id: 'id',
                        header: 'Provider id',
                        hideBelow: 'lg',
                        cell: (server) =>
                            server.providerServerId === null ? (
                                <span className="text-muted-foreground">—</span>
                            ) : (
                                <span className="font-mono text-xs">
                                    {server.providerServerId}
                                </span>
                            ),
                    },
                    {
                        id: 'created',
                        header: 'Created',
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (server) => <Time value={server.createdAt} />,
                    },
                ]}
                toolbar={
                    <Button
                        variant="primary"
                        size="sm"
                        onClick={() => {
                            setServerSheet(true)
                        }}
                        disabled={accounts.length === 0}
                    >
                        Create server
                    </Button>
                }
                loading={query.isPending}
                empty={
                    <EmptyState
                        title="No cloud server yet"
                        hint={
                            accounts.length === 0
                                ? 'Add an account first, then create a node from it.'
                                : 'Create a server from an account; it joins the swarm with the cloud-init shown on this page.'
                        }
                        action={
                            accounts.length === 0 ? (
                                <Button
                                    variant="primary"
                                    onClick={() => {
                                        setAccountSheet(null)
                                    }}
                                >
                                    Add account
                                </Button>
                            ) : (
                                <Button
                                    variant="primary"
                                    onClick={() => {
                                        setServerSheet(true)
                                    }}
                                >
                                    Create server
                                </Button>
                            )
                        }
                    />
                }
                rowActions={(server) =>
                    server.status === 'destroyed'
                        ? []
                        : [
                              {
                                  label: 'Destroy server',
                                  tone: 'danger' as const,
                                  onSelect: () => {
                                      setDoomedServer(server)
                                  },
                              },
                          ]
                }
                rowActionsLabel={(server) => `Actions for ${server.name}`}
            />

            {accountSheet !== undefined ? (
                <AccountSheet
                    key={accountSheet?.id ?? 'new'}
                    account={accountSheet}
                    onClose={() => {
                        setAccountSheet(undefined)
                    }}
                />
            ) : null}
            {serverSheet ? (
                <CreateServerSheet
                    accounts={accounts}
                    joinReadiness={joinReadiness}
                    onClose={() => {
                        setServerSheet(false)
                    }}
                />
            ) : null}
            {adoptSheet ? (
                <AdoptServerSheet
                    accounts={accounts}
                    onClose={() => {
                        setAdoptSheet(false)
                    }}
                />
            ) : null}
            <ConfirmDialog
                open={doomedAccount !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomedAccount(null)
                }}
                title={`Delete ${doomedAccount?.label ?? 'this account'}?`}
                consequence="The account stops being available to provision nodes. An account with server records cannot be deleted."
                confirmLabel="Delete account"
                destructive
                pending={removeAccount.pending}
                onConfirm={() =>
                    doomedAccount
                        ? removeAccount
                              .mutateAsync(doomedAccount.id)
                              .then(() => {
                                  setDoomedAccount(null)
                              })
                        : undefined
                }
            />
            <ConfirmDialog
                open={doomedServer !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomedServer(null)
                }}
                title={`Destroy ${doomedServer?.name ?? 'this server'}?`}
                consequence="The server is deleted at the provider and cannot be recovered. Only machines carrying this platform's ownership label are destroyed."
                confirmLabel="Destroy server"
                destructive
                pending={destroy.pending}
                onConfirm={() =>
                    doomedServer
                        ? destroy.mutateAsync(doomedServer.id).then(() => {
                              setDoomedServer(null)
                          })
                        : undefined
                }
            />
        </PageFrame>
    )
}
