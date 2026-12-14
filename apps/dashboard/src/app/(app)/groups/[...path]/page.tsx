'use client'

import { Box } from 'lucide-react'
import { useParams, useRouter } from 'next/navigation'
import { useEffect } from 'react'

import {
    Button,
    EmptyState,
    KeyValueList,
    MonoId,
    PageFrame,
    Panel,
} from '@deployer/ui/dashboard'

import {
    GroupView,
    GroupViewSkeleton,
    TreeReadError,
} from '@/domains/tree/components/groups-projects/group-view'
import {
    PathCrumbs,
    realProjectOf,
    serviceHref,
} from '@/domains/tree/components/path-crumbs'
import { visibleEnvironments } from '@/domains/tree/environments/environments'
import {
    internalName,
    nodeAtPath,
    pathOfService,
} from '@/domains/tree/core/path'
import {
    clearGroupRename,
    isRenamingFrom,
} from '@/domains/tree/mutations/rename-intent'
import { useTree } from '@/domains/tree/core/store'
import { AppLink } from '@/lib/nav/app-link'
import { Groups } from '@/routes'

export default function GroupPathPage() {
    // A client page reads the segments with `useParams`, which is synchronous.
    const params = useParams<{ path: string[] }>()
    const segments = Array.isArray(params.path) ? params.path : []
    const path = segments.map((part) => decodeURIComponent(part)).join('/')
    const { state, ready, isError, refetch } = useTree()
    const router = useRouter()

    const node = ready ? nodeAtPath(state, path) : undefined
    const real =
        node?.kind === 'service' &&
        (realProjectOf(state, node.service.groupId)?.projectId ?? null) !== null
    const target =
        node?.kind === 'service' && real
            ? serviceHref(state, node.service)
            : null

    useEffect(() => {
        if (target !== null) router.replace(target)
    }, [target, router])

    // The destination resolving proves the rename finished. Clear the intent so a later
    // genuine miss at the old address gets the real empty state, not "moving".
    const resolved = node !== undefined
    useEffect(() => {
        if (resolved) clearGroupRename(path)
    }, [resolved, path])

    if (!ready) {
        if (isError) return <TreeReadError onRetry={() => void refetch()} />
        return <GroupViewSkeleton />
    }

    if (node === undefined) {
        // A rename changes the slug before the router lands on the new address; the old
        // path is a miss for one transition, not a deleted group.
        if (isRenamingFrom(path)) return <GroupViewSkeleton />
        return (
            <PageFrame>
                <Panel>
                    <EmptyState
                        icon={Box}
                        title="Nothing at this address"
                        hint={`There is no group or service at ${path}. It may have been renamed, moved or deleted.`}
                        action={
                            <Button asChild variant="primary">
                                <AppLink href={Groups()}>
                                    Browse all groups
                                </AppLink>
                            </Button>
                        }
                    />
                </Panel>
            </PageFrame>
        )
    }

    if (node.kind === 'group')
        return <GroupView key={node.group.id} groupId={node.group.id} />

    const service = node.service
    if (target !== null) {
        return (
            <PageFrame>
                <h1 className="font-display text-[1.75rem] leading-8 font-semibold">
                    {service.name}
                </h1>
                <p className="text-muted-foreground">
                    Opening the service page.
                </p>
                <p className="text-muted-foreground">
                    If nothing happens,{' '}
                    <AppLink href={target} className="underline">
                        open {service.name}
                    </AppLink>
                    .
                </p>
            </PageFrame>
        )
    }

    const environments = visibleEnvironments(state, service.id)
    return (
        <PageFrame>
            <header className="space-y-4">
                <PathCrumbs
                    state={state}
                    groupId={service.groupId}
                    leaf={service.name}
                />
                <div className="flex items-start gap-4">
                    <span
                        aria-hidden
                        className="bg-muted text-muted-foreground grid size-12 shrink-0 place-items-center rounded-lg"
                    >
                        <Box className="size-6" />
                    </span>
                    <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-3">
                            <h1 className="font-display text-[1.75rem] leading-8 font-semibold">
                                {service.name}
                            </h1>
                            <span className="text-muted-foreground inline-flex h-6 items-center rounded-md border border-dashed px-2 text-sm">
                                Preview
                            </span>
                        </div>
                        <MonoId
                            value={pathOfService(state, service.id)}
                            label="path"
                        />
                    </div>
                </div>
            </header>
            <Panel
                title="Preview service"
                description="This service exists only in this browser. It has no releases or logs yet."
                padded
            >
                <KeyValueList
                    items={[
                        {
                            label: 'Address',
                            value: pathOfService(state, service.id),
                            mono: true,
                        },
                        {
                            label: 'Internal name',
                            value: internalName(
                                pathOfService(state, service.id)
                            ),
                            mono: true,
                        },
                        {
                            label: 'Environments',
                            value:
                                environments.length === 0
                                    ? 'None declared above'
                                    : environments
                                          .map((env) => env.name)
                                          .join(', '),
                        },
                    ]}
                />
            </Panel>
        </PageFrame>
    )
}
