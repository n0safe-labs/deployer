'use client'

import {
    Breadcrumbs,
    Missing,
    PageFrame,
    PageHeader,
    ReadError,
    StatusMark,
} from '@deployer/ui/dashboard'

import { useService } from '@/domains/services/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { isNotFound } from '@/lib/errors/http-errors'

import { useServiceRoute } from './params'
import { ServiceCrumbs } from './service-crumbs'
import { ServiceSkeleton } from './service-skeleton'
import { ServiceTabs } from './service-tabs'

import type { ReactNode } from 'react'
import { Groups, GroupsPath } from '@/routes'

/**
 * Shared header and tabs for the service sub-pages (logs, metrics, variables, settings...).
 * `children` is a render function so a page gets the service once it is read.
 */
export function ServiceFrame({
    children,
}: {
    children: (service: {
        id: string
        name: string
        active: boolean
        projectId: string
    }) => ReactNode
}) {
    const { serviceId, groupPath } = useServiceRoute()
    const query = useService(serviceId)
    const data = query.data

    if (!data) {
        if (query.isPending) return <ServiceSkeleton rows={2} />
        return (
            <PageFrame>
                <PageHeader
                    title="Service"
                    breadcrumbs={
                        <Breadcrumbs
                            link={AppLink}
                            items={[
                                { label: 'Groups', href: Groups() },
                                { label: 'Service' },
                            ]}
                        />
                    }
                />
                {isNotFound(query.error) ? (
                    <Missing
                        what="service with this id"
                        hint="It was deleted, or the link is from before it existed. Open its group to see what is there."
                        action={{
                            label:
                                groupPath === ''
                                    ? 'Open groups'
                                    : 'Open the group',
                            href:
                                groupPath === ''
                                    ? Groups()
                                    : GroupsPath({
                                          path: groupPath
                                              .split('/')
                                              .filter((part) => part !== ''),
                                      }),
                        }}
                    />
                ) : (
                    <ReadError
                        what="this service"
                        onRetry={() => void query.refetch()}
                    />
                )}
            </PageFrame>
        )
    }

    const { project, service } = data
    return (
        <PageFrame>
            <PageHeader
                title={service.name}
                description={service.description ?? undefined}
                meta={
                    service.active ? (
                        <StatusMark tone="live" word="Active" />
                    ) : (
                        <StatusMark tone="idle" word="Paused" />
                    )
                }
                breadcrumbs={
                    <ServiceCrumbs serviceId={serviceId} name={service.name} />
                }
            />
            <ServiceTabs serviceId={serviceId} />
            {children({
                id: service.id,
                name: service.name,
                active: service.active,
                projectId: project.id,
            })}
        </PageFrame>
    )
}
