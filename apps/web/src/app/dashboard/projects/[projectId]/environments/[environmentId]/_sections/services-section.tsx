'use client'

import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import { EmptyState } from '@/components/dashboard/EmptyState'
import {
    useProjectServiceEnvironmentLinks,
    useUpsertServiceEnvironmentLink,
} from '@/domains/project/hooks'
import { useServiceList } from '@/domains/service/hooks'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'
import { AuthDashboardServices } from '@/routes'

import { EditorSection } from '../_components/section'

import type { ProjectEnvironment } from '../../_utils/environments-model'

/**
 * Services: which services participate in this environment. A switch writes the
 * link row immediately; the overrides a link may carry are shown as a count
 * because the contract takes them as an opaque map with no schema to edit
 * against.
 */
export function ServicesSection({
    projectId,
    projectName,
    environment,
    canWrite,
}: {
    projectId: string
    projectName: string
    environment: ProjectEnvironment
    canWrite: boolean
}) {
    const servicesQuery = useServiceList({
        query: {
            filter: {
                projectId: { operator: 'eq' as const, value: projectId },
            },
            limit: 100,
            offset: 0,
        },
    })
    const linksQuery = useProjectServiceEnvironmentLinks(projectId)
    const upsert = useUpsertServiceEnvironmentLink()
    const [pendingServiceId, setPendingServiceId] = useState<string | null>(
        null
    )

    const services = useMemo(
        () => servicesQuery.data?.data ?? [],
        [servicesQuery.data]
    )
    const linksForEnvironment = useMemo(
        () =>
            (linksQuery.data?.links ?? []).filter(
                (link) => link.environmentId === environment.id
            ),
        [linksQuery.data, environment.id]
    )
    const linkByService = useMemo(
        () => new Map(linksForEnvironment.map((link) => [link.serviceId, link])),
        [linksForEnvironment]
    )

    const enabledCount = linksForEnvironment.filter(
        (link) => link.isEnabled
    ).length

    const toggle = (serviceId: string, serviceName: string, enabled: boolean) => {
        setPendingServiceId(serviceId)
        void upsert
            .mutateAsync({
                params: { id: projectId },
                body: {
                    serviceId,
                    environmentId: environment.id,
                    isEnabled: enabled,
                },
            })
            .then(() => {
                toast.success(
                    enabled
                        ? `${serviceName} enabled here`
                        : `${serviceName} disabled here`,
                    {
                        description: enabled
                            ? `It deploys to ${environment.name} on the next run.`
                            : `It no longer deploys to ${environment.name}; a running instance keeps running.`,
                    }
                )
            })
            .catch((err: unknown) => {
                toast.error(`Could not update ${serviceName}`, {
                    description: isDefinedORPCError(err)
                        ? getErrorMessage(err)
                        : UNKNOWN_ORPC_ERROR_MESSAGE,
                })
            })
            .finally(() => {
                setPendingServiceId(null)
            })
    }

    return (
        <EditorSection
            id="services"
            title="Services"
            description={`${String(enabledCount)} of ${String(services.length)} services of ${projectName} deploy here. Membership is a link row per service and environment; overrides live on that row.`}
        >
            {servicesQuery.isLoading ? (
                <p className="text-muted-foreground text-sm" aria-busy>
                    Loading services…
                </p>
            ) : servicesQuery.error ? (
                <p role="alert" className="text-destructive text-sm">
                    Could not load the project&apos;s services.{' '}
                    {isDefinedORPCError(servicesQuery.error)
                        ? getErrorMessage(servicesQuery.error)
                        : UNKNOWN_ORPC_ERROR_MESSAGE}
                </p>
            ) : services.length === 0 ? (
                <EmptyState
                    variant="zero"
                    title="This project has no services yet"
                    reason="A service opts into an environment here once it exists."
                    action={{
                        label: 'Go to services',
                        href: `${AuthDashboardServices()}?project=${projectId}`,
                    }}
                    compact
                />
            ) : (
                <ul className="divide-border/40 divide-y">
                    {services.map((service) => {
                        const link = linkByService.get(service.id)
                        const overrides = link?.overrides
                        const overrideCount =
                            overrides === null || overrides === undefined
                                ? 0
                                : Object.keys(overrides).length
                        return (
                            <li
                                key={service.id}
                                className="flex flex-wrap items-center justify-between gap-2 py-2"
                            >
                                <div className="min-w-0">
                                    <p className="truncate text-sm font-medium">
                                        {service.name}
                                    </p>
                                    <p className="text-muted-foreground text-xs">
                                        {link === undefined
                                            ? 'No link row: never deployed here'
                                            : link.isEnabled
                                              ? 'Linked, deploys here'
                                              : 'Linked, switched off'}
                                        {overrideCount > 0
                                            ? ` · ${String(overrideCount)} override${overrideCount === 1 ? '' : 's'}`
                                            : ''}
                                    </p>
                                </div>
                                <Switch
                                    checked={link?.isEnabled ?? false}
                                    disabled={
                                        !canWrite ||
                                        pendingServiceId === service.id
                                    }
                                    aria-label={`Deploy ${service.name} to ${environment.name}`}
                                    onCheckedChange={(checked) => {
                                        toggle(service.id, service.name, checked)
                                    }}
                                />
                            </li>
                        )
                    })}
                </ul>
            )}
        </EditorSection>
    )
}
