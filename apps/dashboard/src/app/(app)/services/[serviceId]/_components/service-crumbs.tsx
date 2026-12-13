'use client'

import { Breadcrumbs } from '@deployer/ui/dashboard'

import { PathCrumbs } from '@/domains/tree/components/path-crumbs'
import { serviceById } from '@/domains/tree/core/path'
import { useTree } from '@/domains/tree/core/store'
import { AppLink } from '@/lib/nav/app-link'
import { Groups } from '@/routes'

/**
 * The path above a service: Groups, then every group down to the one it sits in, then the service.
 * Until the tree knows the service it falls back to "Groups / name", so the header never jumps.
 */
export function ServiceCrumbs({
    serviceId,
    name,
}: {
    serviceId: string
    name: string
}) {
    const { state } = useTree()
    const service = serviceById(state, serviceId)
    if (service === undefined) {
        return (
            <Breadcrumbs
                link={AppLink}
                items={[{ label: 'Groups', href: Groups() }, { label: name }]}
            />
        )
    }
    return <PathCrumbs state={state} groupId={service.groupId} leaf={name} />
}
