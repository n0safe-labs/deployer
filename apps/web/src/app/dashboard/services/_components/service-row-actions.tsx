'use client'

import {
    Copy,
    ExternalLink,
    ListChecks,
    MoreHorizontal,
    Rocket,
    Trash2,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import { Form, FormField, FormSheet } from '@/components/forms'
import { useTriggerDeployment } from '@/domains/deployment/hooks'
import { useProjectServiceEnvironmentLinks } from '@/domains/project/hooks'
import {
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
    isDefinedORPCError,
} from '@/lib/orpc/typed-errors'
import {
    AuthDashboardDeployments,
    AuthDashboardProjectsProjectIdServicesServiceIdConfigurationEnvironment,
} from '@/routes'

import type { LatestDeployment, ServiceRow } from '../_models/services-list'

function copyText(value: string, label: string): void {
    void navigator.clipboard.writeText(value).then(() => {
        toast.success(`${label} copied`)
    })
}

/**
 * One row's verbs (`wave-4/08 §3`): deploy to a named environment, the
 * service's deployments, its connection string and id, and the typed delete.
 * The row name is already the link, so there is no second "Open".
 *
 * `Deploy…` reads the project's environment links only when the sheet opens, so
 * a 50-row page costs no per-row read.
 */
export function ServiceRowActions({
    service,
    latest,
    canDeploy,
    canDelete,
    onDelete,
}: {
    service: ServiceRow
    latest: LatestDeployment | undefined
    canDeploy: boolean
    canDelete: boolean
    onDelete: (row: ServiceRow) => void
}) {
    const [deployOpen, setDeployOpen] = useState(false)
    const connection = latest?.domainUrl ?? null

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Actions for ${service.name}`}
                    >
                        <MoreHorizontal aria-hidden />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem
                        disabled={!canDeploy}
                        title={
                            canDeploy
                                ? undefined
                                : 'Requires the deploy capability on this service’s project'
                        }
                        onSelect={() => {
                            setDeployOpen(true)
                        }}
                    >
                        <Rocket aria-hidden /> Deploy…
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                        <AuthDashboardDeployments.Link
                            search={{ service: service.id }}
                        >
                            <ListChecks aria-hidden /> All deployments
                        </AuthDashboardDeployments.Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        disabled={connection === null}
                        title={
                            connection ??
                            'No URL recorded on this service’s newest run'
                        }
                        onSelect={() => {
                            if (connection !== null)
                                copyText(
                                    connection,
                                    `Connection info for ${service.name}`
                                )
                        }}
                    >
                        <ExternalLink aria-hidden /> Copy connection info
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        onSelect={() => {
                            copyText(service.id, `Id of ${service.name}`)
                        }}
                    >
                        <Copy aria-hidden /> Copy id
                    </DropdownMenuItem>
                    {canDelete ? (
                        <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                                variant="destructive"
                                onSelect={() => {
                                    onDelete(service)
                                }}
                            >
                                <Trash2 aria-hidden /> Delete…
                            </DropdownMenuItem>
                        </>
                    ) : null}
                </DropdownMenuContent>
            </DropdownMenu>

            {deployOpen ? (
                <DeployServiceSheet
                    service={service}
                    latest={latest}
                    onClose={() => {
                        setDeployOpen(false)
                    }}
                />
            ) : null}
        </>
    )
}

/**
 * The deploy decision: one named target, the source the server will use, and
 * the service's latest run. No environment is ever assumed — the confirm button
 * names the environment it ships to.
 */
function DeployServiceSheet({
    service,
    latest,
    onClose,
}: {
    service: ServiceRow
    latest: LatestDeployment | undefined
    onClose: () => void
}) {
    const links = useProjectServiceEnvironmentLinks(service.projectId)
    const trigger = useTriggerDeployment()
    const [picked, setPicked] = useState('')
    const [error, setError] = useState<string | null>(null)

    const options = useMemo(
        () =>
            (links.data?.links ?? []).filter(
                (link) =>
                    link.serviceId === service.id && link.isEnabled
            ),
        [links.data, service.id]
    )
    const selected =
        options.find((option) => option.environmentId === picked) ?? options[0]

    async function submit() {
        if (!selected) return
        setError(null)
        try {
            const run = await trigger.mutateAsync({
                serviceId: service.id,
                environment: selected.environmentName,
            })
            toast.success(`Deployment queued for ${service.name}`, {
                description: `${selected.environmentName} — ${run.message}`,
            })
            onClose()
        } catch (err) {
            setError(
                isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : UNKNOWN_ORPC_ERROR_MESSAGE
            )
        }
    }

    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={`Deploy ${service.name}`}
            description="Queues one deployment to the environment you name. The server builds from this service’s saved configuration."
            pending={trigger.isPending}
            footer={
                <>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={trigger.isPending}
                        onClick={onClose}
                    >
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        disabled={trigger.isPending || !selected}
                        onClick={() => {
                            void submit()
                        }}
                    >
                        {trigger.isPending
                            ? 'Deploying…'
                            : selected
                              ? `Deploy to ${selected.environmentName}`
                              : 'Deploy'}
                    </Button>
                </>
            }
        >
            <Form
                className="space-y-4"
                pending={trigger.isPending}
                onSubmit={() => {
                    void submit()
                }}
            >
                {links.isLoading ? (
                    <p className="text-muted-foreground text-sm">
                        Loading this project’s environments…
                    </p>
                ) : links.error ? (
                    <p role="alert" className="text-destructive text-sm">
                        Could not load this service’s environments —{' '}
                        {getErrorMessage(links.error)}
                    </p>
                ) : options.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        This service is linked to no environment, so there is
                        nothing to deploy to yet. Link it to an environment in{' '}
                        <AuthDashboardProjectsProjectIdServicesServiceIdConfigurationEnvironment.Link
                            projectId={service.projectId}
                            serviceId={service.id}
                            className="text-foreground underline underline-offset-4"
                        >
                            its configuration
                        </AuthDashboardProjectsProjectIdServicesServiceIdConfigurationEnvironment.Link>
                        .
                    </p>
                ) : (
                    <FormField
                        label="Environment"
                        id="deploy-environment"
                        hint="Only environments this service is enabled in are listed."
                    >
                        <Select
                            value={selected?.environmentId ?? ''}
                            onValueChange={setPicked}
                        >
                            <SelectTrigger id="deploy-environment">
                                <SelectValue placeholder="Choose an environment…" />
                            </SelectTrigger>
                            <SelectContent>
                                {options.map((option) => (
                                    <SelectItem
                                        key={option.environmentId}
                                        value={option.environmentId}
                                    >
                                        {option.environmentName}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </FormField>
                )}

                <p className="text-muted-foreground text-sm">
                    {latest ? (
                        <>
                            Latest run:{' '}
                            <Status
                                model="deployment"
                                value={latest.status}
                                form="inline"
                                size="sm"
                            />{' '}
                            <Time iso={latest.createdAt} />
                        </>
                    ) : (
                        'This service has no run in the latest deployments.'
                    )}
                </p>

                {error === null ? null : (
                    <p role="alert" className="text-destructive text-sm">
                        {error}
                    </p>
                )}
            </Form>
        </FormSheet>
    )
}
