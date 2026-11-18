'use client'

import { Container, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import z from 'zod/v4'

import type { RegistryView } from '@deployer/fleet-contracts'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState, PageHeader, StatusBadge } from '@/components/dashboard'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { RemoveAccountDialog } from '../../../_components/remove-account-dialog'
import {
    ProviderLoadError,
    ProviderPageSkeleton,
} from '../../../_components/states'
import { TextField } from '../../../_components/text-field'
import {
    useCheckRegistryConnection,
    useCreateRegistry,
    useDeleteRegistry,
    useRegistries,
    useUpdateRegistry,
} from '../../../_hooks/use-registries'
import { useSimpleForm } from '../../../_lib/use-simple-form'

const createSchema = z.object({
    name: z.string().trim().min(1, 'Give this registry a name'),
    host: z.string().trim().min(1, 'Enter the registry host'),
    username: z.string().trim().min(1, 'Enter the username'),
    password: z.string().min(1, 'Enter a token or password'),
})

const editSchema = z.object({
    name: z.string().trim().min(1, 'Give this registry a name'),
    host: z.string().trim().min(1, 'Enter the registry host'),
    username: z.string().trim().min(1, 'Enter the username'),
    // Empty means "keep the stored credential".
    password: z.string(),
})

/** Container registries the platform pulls private images from and pushes to. */
export function RegistriesView() {
    const { data, isLoading, error, refetch, isRefetching } = useRegistries()
    const removeRegistry = useDeleteRegistry()
    const checkConnection = useCheckRegistryConnection()

    const registries = data?.registries ?? []
    const [editing, setEditing] = useState<RegistryView | 'new' | null>(null)
    const [removing, setRemoving] = useState<RegistryView | null>(null)
    const [removeError, setRemoveError] = useState<string | null>(null)
    const [testingId, setTestingId] = useState<string | null>(null)

    const test = async (registry: RegistryView) => {
        setTestingId(registry.id)
        try {
            const result = await checkConnection.mutateAsync({
                params: { id: registry.id },
            })
            if (result.reachable) {
                toast.success(`${registry.name} answered`)
            } else {
                toast.warning(`${registry.name} did not answer`, {
                    description:
                        result.detail ??
                        (result.status === null
                            ? 'The registry could not be reached.'
                            : `The registry answered ${String(result.status)}.`),
                })
            }
        } catch (err) {
            toast.error('The connection check could not run', {
                description: getErrorMessage(err, 'The API did not answer.'),
            })
        } finally {
            setTestingId(null)
        }
    }

    const confirmRemove = async () => {
        if (removing === null) return
        setRemoveError(null)
        try {
            await removeRegistry.mutateAsync({ params: { id: removing.id } })
            toast.success(`Registry “${removing.name}” removed`)
            setRemoving(null)
        } catch (err) {
            setRemoveError(
                getErrorMessage(err, 'The registry could not be removed.')
            )
        }
    }

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Settings › Integrations"
                title="Container registries"
                description="Credentials for private image pulls and pushes: Docker Hub (docker.io), GHCR, or any self-hosted registry. The token is encrypted at rest and never returned to the browser."
                actions={
                    registries.length > 0 ? (
                        <Button
                            size="sm"
                            onClick={() => {
                                setEditing('new')
                            }}
                        >
                            <Plus className="mr-2 size-4" />
                            Add registry
                        </Button>
                    ) : null
                }
            />

            {error ? (
                <ProviderLoadError
                    what="container registries"
                    message={getErrorMessage(error, 'The API did not answer.')}
                    onRetry={() => void refetch()}
                    retrying={isRefetching}
                />
            ) : isLoading ? (
                <ProviderPageSkeleton />
            ) : registries.length === 0 ? (
                <EmptyState
                    icon={Container}
                    title="No registry connected"
                    description="Public images pull without credentials. Add one to deploy from Docker Hub or another registry that requires an account."
                    action={{
                        label: 'Add registry',
                        onClick: () => {
                            setEditing('new')
                        },
                    }}
                />
            ) : (
                <Card>
                    <CardHeader>
                        <CardTitle>Configured registries</CardTitle>
                        <CardDescription>
                            A credential serves images from its host only.
                            Removing one falls back to an anonymous pull for
                            that host — already running containers are not
                            touched.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="overflow-x-auto">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Name</TableHead>
                                    <TableHead>Host</TableHead>
                                    <TableHead>Username</TableHead>
                                    <TableHead>Status</TableHead>
                                    <TableHead className="text-right">
                                        Actions
                                    </TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {registries.map((registry) => (
                                    <TableRow key={registry.id}>
                                        <TableCell className="font-medium">
                                            {registry.name}
                                        </TableCell>
                                        <TableCell className="font-mono text-sm">
                                            {registry.host}
                                        </TableCell>
                                        <TableCell className="font-mono text-sm">
                                            {registry.username}
                                        </TableCell>
                                        <TableCell>
                                            <StatusBadge
                                                status={
                                                    registry.isActive
                                                        ? 'configured'
                                                        : 'inactive'
                                                }
                                                className="normal-case"
                                            >
                                                {registry.isActive
                                                    ? 'Configured'
                                                    : 'Disabled'}
                                            </StatusBadge>
                                        </TableCell>
                                        <TableCell>
                                            <div className="flex justify-end gap-1">
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={
                                                        testingId ===
                                                        registry.id
                                                    }
                                                    onClick={() =>
                                                        void test(registry)
                                                    }
                                                >
                                                    <RefreshCw
                                                        className={
                                                            testingId ===
                                                            registry.id
                                                                ? 'mr-1.5 size-3.5 animate-spin motion-reduce:animate-none'
                                                                : 'mr-1.5 size-3.5'
                                                        }
                                                    />
                                                    {testingId === registry.id
                                                        ? 'Testing…'
                                                        : 'Test'}
                                                </Button>
                                                <Button
                                                    size="icon"
                                                    variant="ghost"
                                                    className="size-8"
                                                    aria-label={`Edit registry ${registry.name}`}
                                                    onClick={() => {
                                                        setEditing(registry)
                                                    }}
                                                >
                                                    <Pencil className="size-4" />
                                                </Button>
                                                <Button
                                                    size="icon"
                                                    variant="ghost"
                                                    className="text-destructive hover:text-destructive size-8"
                                                    aria-label={`Remove registry ${registry.name}`}
                                                    onClick={() => {
                                                        setRemoveError(null)
                                                        setRemoving(registry)
                                                    }}
                                                >
                                                    <Trash2 className="size-4" />
                                                </Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </CardContent>
                </Card>
            )}

            {editing !== null ? (
                <RegistryDialog
                    key={editing === 'new' ? 'new' : editing.id}
                    registry={editing === 'new' ? null : editing}
                    onClose={() => {
                        setEditing(null)
                    }}
                />
            ) : null}

            <RemoveAccountDialog
                open={removing !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoving(null)
                }}
                kind="registry"
                name={removing?.name ?? ''}
                consequences="The stored credential is deleted from this platform. Images from this host fall back to an anonymous pull, so a private image stops deploying until another credential serves that host. Running containers are not touched."
                pending={removeRegistry.isPending}
                error={removeError}
                onConfirm={() => void confirmRemove()}
            />
        </div>
    )
}

function RegistryDialog({
    registry,
    onClose,
}: {
    registry: RegistryView | null
    onClose: () => void
}) {
    const createRegistry = useCreateRegistry()
    const updateRegistry = useUpdateRegistry()
    const isEdit = registry !== null
    const form = useSimpleForm(isEdit ? editSchema : createSchema, {
        name: registry?.name ?? '',
        host: registry?.host ?? '',
        username: registry?.username ?? '',
        password: '',
    })
    const [active, setActive] = useState(registry?.isActive ?? true)
    const [failure, setFailure] = useState<string | null>(null)
    const pending = createRegistry.isPending || updateRegistry.isPending

    const submit = async () => {
        if (!form.validate()) return
        setFailure(null)
        const password = form.values.password.trim()
        try {
            if (registry === null) {
                await createRegistry.mutateAsync({
                    name: form.values.name.trim(),
                    host: form.values.host.trim(),
                    username: form.values.username.trim(),
                    password,
                    isActive: active,
                })
                toast.success('Registry connected')
            } else {
                await updateRegistry.mutateAsync({
                    params: { id: registry.id },
                    body: {
                        name: form.values.name.trim(),
                        host: form.values.host.trim(),
                        username: form.values.username.trim(),
                        // An empty field keeps the stored secret.
                        ...(password === '' ? {} : { password }),
                        isActive: active,
                    },
                })
                toast.success(`Saved “${form.values.name.trim()}”`)
            }
            onClose()
        } catch (err) {
            setFailure(
                getErrorMessage(err, 'The registry rejected this credential.')
            )
        }
    }

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>
                        {registry === null
                            ? 'Connect a registry'
                            : `Settings for ${registry.name}`}
                    </DialogTitle>
                    <DialogDescription>
                        {registry === null
                            ? 'The credential is stored encrypted and used to pull private images from this host.'
                            : 'Change the label or host, rotate the token, or switch the credential off.'}
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    <TextField
                        id="reg-name"
                        label="Name"
                        value={form.values.name}
                        onChange={(v) => {
                            form.setValue('name', v)
                        }}
                        onBlur={() => {
                            form.touch('name')
                        }}
                        error={form.errorFor('name')}
                        placeholder="Company registry"
                    />
                    <TextField
                        id="reg-host"
                        label="Host"
                        mono
                        help="The image host, without a scheme: docker.io, ghcr.io or registry.example.com:5000."
                        value={form.values.host}
                        onChange={(v) => {
                            form.setValue('host', v)
                        }}
                        onBlur={() => {
                            form.touch('host')
                        }}
                        error={form.errorFor('host')}
                        placeholder="docker.io"
                    />
                    <TextField
                        id="reg-user"
                        label="Username"
                        value={form.values.username}
                        onChange={(v) => {
                            form.setValue('username', v)
                        }}
                        onBlur={() => {
                            form.touch('username')
                        }}
                        error={form.errorFor('username')}
                    />
                    <TextField
                        id="reg-token"
                        label={
                            registry === null
                                ? 'Token or password'
                                : 'New token or password'
                        }
                        secret
                        optional={registry !== null}
                        help={
                            registry === null
                                ? 'Encrypted at rest; you will not be able to read it back.'
                                : 'Leave empty to keep the stored credential.'
                        }
                        value={form.values.password}
                        onChange={(v) => {
                            form.setValue('password', v)
                        }}
                        onBlur={() => {
                            form.touch('password')
                        }}
                        error={form.errorFor('password')}
                    />
                    {registry === null ? null : (
                        <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                            <div className="space-y-0.5">
                                <p className="text-sm font-medium">Enabled</p>
                                <p className="text-muted-foreground text-sm">
                                    A disabled credential is not used for any
                                    image pull.
                                </p>
                            </div>
                            <Switch
                                aria-label="Registry enabled"
                                checked={active}
                                onCheckedChange={setActive}
                            />
                        </div>
                    )}
                    {failure ? (
                        <p
                            role="alert"
                            className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
                        >
                            {failure}
                        </p>
                    ) : null}
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button onClick={() => void submit()} disabled={pending}>
                        {pending
                            ? isEdit
                                ? 'Saving…'
                                : 'Connecting…'
                            : isEdit
                              ? 'Save changes'
                              : 'Connect registry'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
