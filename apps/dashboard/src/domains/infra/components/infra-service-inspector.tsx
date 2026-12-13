'use client'

import { useEffect, useState } from 'react'

import type { ProjectServiceView } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    Field,
    InlineAlert,
    KeyValueList,
    Skeleton,
    TextInput,
    errorMessage,
} from '@deployer/ui/dashboard'

import { useRuntimeOverview } from '@/domains/service-config/hooks/runtime-hooks'
import {
    useUpdateServiceById,
    useRemoveServiceById,
    useService,
} from '@/domains/services/hooks'

import {
    portMappingRows,
    processRows,
    type SelectedTreeTarget,
} from '../core/selection'

type ServiceRow = ProjectServiceView['service']

function healthWord(service: ServiceRow): string {
    if (
        service.healthCheckCommand !== null &&
        service.healthCheckCommand.trim() !== ''
    )
        return `Command: ${service.healthCheckCommand}`
    if (
        service.healthCheckPath === null ||
        service.healthCheckPath.trim() === ''
    )
        return 'None'
    const scheme = service.healthCheckScheme ?? 'http'
    const method = service.healthCheckMethod ?? 'GET'
    const port =
        service.healthCheckPort === null
            ? ''
            : `:${String(service.healthCheckPort)}`
    return `${method} ${scheme}://…${port}${service.healthCheckPath}`
}

function resourceWord(service: ServiceRow): string {
    const limits = service.resourceLimits
    if (limits === null) return 'No limits'
    const words = [
        limits.cpu === undefined ? null : `CPU ${limits.cpu}`,
        limits.memory === undefined ? null : `memory ${limits.memory}`,
        limits.storage === undefined ? null : `storage ${limits.storage}`,
        limits.reservations?.cpu === undefined
            ? null
            : `CPU reserve ${limits.reservations.cpu}`,
        limits.reservations?.memory === undefined
            ? null
            : `memory reserve ${limits.reservations.memory}`,
    ].filter((word): word is string => word !== null)
    return words.length === 0 ? 'No limits' : words.join(' · ')
}

/**
 * The selected service's real row: `services.get` supplies the active flag, health probe,
 * replicas and limits; `serviceRuntime.overview` supplies the declared processes and port
 * mappings. Nothing here comes from the browser topology.
 */
export function InfraServiceInspector({
    target,
    onSelect,
    onAddGroup,
    onAddService,
}: {
    target: Extract<SelectedTreeTarget, { kind: 'service' }>
    onSelect: (id: string | null) => void
    onAddGroup: (groupId: string) => void
    onAddService: (groupId: string) => void
}) {
    const service = target.service
    const stored = service.projectId !== null
    const serviceQuery = useService(service.id, { enabled: stored })
    const runtime = useRuntimeOverview(service.id, { enabled: stored })
    const rename = useUpdateServiceById(service.id, {
        label: 'Rename service',
        success: 'Service renamed',
    })
    const toggle = useUpdateServiceById(service.id, {
        label: 'Update service',
        success: 'Service updated',
    })
    const remove = useRemoveServiceById(service.id)

    const [renaming, setRenaming] = useState(false)
    const [name, setName] = useState(service.name)
    const [fieldError, setFieldError] = useState<string | null>(null)
    const [actionError, setActionError] = useState<string | null>(null)
    const [deleteError, setDeleteError] = useState<string | null>(null)
    const [deleting, setDeleting] = useState(false)

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the rename form resets when the selected service changes
        setName(service.name)
        setRenaming(false)
        setFieldError(null)
        setActionError(null)
        setDeleteError(null)
    }, [service.id, service.name])

    if (!stored) {
        return (
            <InlineAlert tone="info" title="Not stored yet">
                This service exists only as a draft in this browser. Finish its
                setup from the group page to store it.
            </InlineAlert>
        )
    }

    const row = serviceQuery.data?.service ?? null
    const overview = runtime.data ?? null

    const submitRename = async () => {
        const trimmed = name.trim()
        if (trimmed === '') {
            setFieldError('Enter a service name.')
            return
        }
        setFieldError(null)
        setActionError(null)
        try {
            await rename.mutateAsync({ name: trimmed })
            setRenaming(false)
            onSelect(null)
        } catch (error) {
            setActionError(errorMessage(error))
        }
    }

    const submitToggle = async () => {
        if (row === null) return
        setActionError(null)
        try {
            await toggle.mutateAsync({ active: !row.active })
        } catch (error) {
            setActionError(errorMessage(error))
        }
    }

    const submitDelete = async () => {
        setDeleteError(null)
        try {
            await remove.mutateAsync()
            onSelect(null)
        } catch (error) {
            setDeleteError(errorMessage(error))
            throw error
        }
    }

    const processes = processRows(overview?.processes ?? [])
    const ports = portMappingRows(
        row?.port ?? null,
        overview?.portMappings ?? []
    )

    return (
        <section
            aria-label={`Details for ${service.name}`}
            className="flex flex-col gap-4"
        >
            {target.direct && !target.group.reserved && row !== null ? (
                <div className="flex flex-wrap gap-2">
                    <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => {
                            setName(service.name)
                            setFieldError(null)
                            setActionError(null)
                            setRenaming(true)
                        }}
                    >
                        Rename
                    </Button>
                    <Button
                        size="sm"
                        variant="quiet"
                        loading={toggle.pending}
                        onClick={() => void submitToggle()}
                    >
                        {row.active ? 'Pause service' : 'Resume service'}
                    </Button>
                    <Button
                        size="sm"
                        variant="danger"
                        onClick={() => {
                            setDeleting(true)
                        }}
                    >
                        Delete
                    </Button>
                    <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => {
                            onAddService(service.groupId)
                        }}
                    >
                        Add service
                    </Button>
                    <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => {
                            onAddGroup(service.groupId)
                        }}
                    >
                        New group
                    </Button>
                </div>
            ) : null}

            {renaming ? (
                <form
                    className="border-border flex flex-col gap-2 rounded-lg border p-3"
                    onSubmit={(event) => {
                        event.preventDefault()
                        void submitRename()
                    }}
                >
                    <Field
                        label="Service name"
                        error={fieldError ?? undefined}
                        required
                    >
                        <TextInput
                            value={name}
                            onChange={(event) => {
                                setName(event.target.value)
                                setFieldError(null)
                            }}
                            autoComplete="off"
                        />
                    </Field>
                    <div className="flex gap-2">
                        <Button
                            type="submit"
                            size="sm"
                            loading={rename.pending}
                        >
                            Save name
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="quiet"
                            disabled={rename.pending}
                            onClick={() => {
                                setRenaming(false)
                                setName(service.name)
                                setFieldError(null)
                                setActionError(null)
                            }}
                        >
                            Cancel
                        </Button>
                    </div>
                </form>
            ) : null}

            {actionError !== null ? (
                <InlineAlert tone="danger" title="The service did not change">
                    {actionError}
                </InlineAlert>
            ) : null}

            {serviceQuery.isPending ? (
                <div
                    className="flex flex-col gap-2"
                    role="status"
                    aria-busy="true"
                >
                    <span className="sr-only">Reading the service</span>
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-4 w-1/2" />
                </div>
            ) : serviceQuery.isError ? (
                <InlineAlert
                    tone="danger"
                    title="The service was not read"
                    action={
                        <Button
                            size="sm"
                            variant="quiet"
                            onClick={() => void serviceQuery.refetch()}
                        >
                            Try again
                        </Button>
                    }
                >
                    {errorMessage(serviceQuery.error)}
                </InlineAlert>
            ) : row === null ? null : (
                <>
                    <section
                        aria-labelledby="infra-service-health"
                        className="flex flex-col gap-2"
                    >
                        <h4
                            id="infra-service-health"
                            className="text-sm font-semibold"
                        >
                            Health and runtime
                        </h4>
                        <KeyValueList
                            items={[
                                {
                                    label: 'State',
                                    value: row.active ? 'Active' : 'Paused',
                                },
                                { label: 'Type', value: row.type },
                                {
                                    label: 'Desired replicas',
                                    value: String(row.replicas),
                                },
                                {
                                    label: 'Health check',
                                    value: healthWord(row),
                                },
                                {
                                    label: 'Resources',
                                    value: resourceWord(row),
                                },
                                {
                                    label: 'Restart',
                                    value:
                                        row.restartPolicy?.condition ??
                                        'Runner default',
                                },
                            ]}
                        />
                    </section>

                    <section
                        aria-labelledby="infra-service-processes"
                        className="flex flex-col gap-2"
                    >
                        <div className="flex items-center justify-between gap-2">
                            <h4
                                id="infra-service-processes"
                                className="text-sm font-semibold"
                            >
                                Processes
                            </h4>
                            <span className="text-muted-foreground text-xs">
                                {runtime.isPending ||
                                runtime.isError ||
                                overview === null
                                    ? 'not read'
                                    : processes.length === 0
                                      ? 'none declared'
                                      : `${String(processes.length)} declared`}
                            </span>
                        </div>
                        {runtime.isPending ? (
                            <Skeleton className="h-8 w-full" />
                        ) : runtime.isError ||
                          overview?.denied.includes('service') ? (
                            <p className="text-muted-foreground text-sm">
                                Process details were not read.
                            </p>
                        ) : overview?.notChecked.includes('service') ? (
                            <p className="text-muted-foreground text-sm">
                                The service did not answer with its process
                                list.
                            </p>
                        ) : processes.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                One implicit process from the image command.
                            </p>
                        ) : (
                            <ul className="divide-border divide-y text-sm">
                                {processes.map((process) => (
                                    <li
                                        key={process.name}
                                        className="flex flex-col gap-0.5 py-1.5"
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                                            <span className="font-mono font-medium">
                                                {process.name}
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {process.role} ·{' '}
                                                {String(process.replicas)}{' '}
                                                {process.replicas === 1
                                                    ? 'replica'
                                                    : 'replicas'}
                                            </span>
                                        </div>
                                        <span className="text-muted-foreground font-mono text-xs break-all">
                                            {process.command}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>

                    <section
                        aria-labelledby="infra-service-ports"
                        className="flex flex-col gap-2"
                    >
                        <div className="flex items-center justify-between gap-2">
                            <h4
                                id="infra-service-ports"
                                className="text-sm font-semibold"
                            >
                                Ports
                            </h4>
                            <span className="text-muted-foreground text-xs">
                                {runtime.isPending ||
                                runtime.isError ||
                                overview === null
                                    ? 'not read'
                                    : ports.length === 0
                                      ? 'none declared'
                                      : `${String(ports.length)} declared`}
                            </span>
                        </div>
                        {runtime.isPending ? (
                            <Skeleton className="h-8 w-full" />
                        ) : runtime.isError ||
                          overview?.denied.includes('service') ? (
                            <p className="text-muted-foreground text-sm">
                                Port details were not read.
                            </p>
                        ) : overview?.notChecked.includes('service') &&
                          overview.portMappings.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                The service answered without its port mappings.
                            </p>
                        ) : ports.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                No ports declared.
                            </p>
                        ) : (
                            <ul className="divide-border divide-y text-sm">
                                {ports.map((port) => (
                                    <li
                                        key={port.id}
                                        className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5"
                                    >
                                        <span className="font-mono">
                                            {String(port.containerPort)}/
                                            {port.protocol}
                                            {port.primary ? (
                                                <Badge className="ml-2">
                                                    primary
                                                </Badge>
                                            ) : null}
                                        </span>
                                        <span className="text-muted-foreground text-xs">
                                            {port.hostPort === null
                                                ? (port.name ?? 'not published')
                                                : `host ${String(port.hostPort)}`}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>

                    <p className="text-muted-foreground text-xs">
                        Read from the stored service row and its runtime
                        overview. The map&apos;s components and replica counts
                        are separate.
                    </p>
                </>
            )}

            <ConfirmDialog
                open={deleting}
                onOpenChange={(open) => {
                    setDeleting(open)
                    if (!open) setDeleteError(null)
                }}
                title={`Delete service ${row?.name ?? service.name}?`}
                consequence="The service, its sub-services and their release records are removed. This cannot be undone."
                confirmLabel="Delete service"
                confirmPhrase={row?.name ?? service.name}
                onConfirm={submitDelete}
            >
                {deleteError !== null ? (
                    <InlineAlert
                        tone="danger"
                        title="The service was not deleted"
                    >
                        {deleteError}
                    </InlineAlert>
                ) : null}
            </ConfirmDialog>
        </section>
    )
}
