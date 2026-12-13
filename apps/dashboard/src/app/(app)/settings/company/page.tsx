'use client'

import { ArrowRight } from 'lucide-react'
import { useMemo } from 'react'

import {
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Skeleton,
} from '@deployer/ui/dashboard'

import { keyDef } from '@/domains/tree/core/catalog'
import {
    formatValue,
    ProvenanceChip,
} from '@/domains/tree/components/provenance-chip'
import { pathOfGroup, rootGroup } from '@/domains/tree/core/path'
import { resolveSetting } from '@/domains/tree/settings-previews/settings'
import { useTree } from '@/domains/tree/core/store'
import { ROOT_ID } from '@/domains/tree/core/types'
import { AppLink } from '@/lib/nav/app-link'
import { GroupsPath } from '@/routes'

/**
 * Company defaults: the root group is the company, and what it sets cascades to every group and
 * service below. This page only reads; the values are edited on the root group's own page, where
 * the editor lives, so there is one place to change a default.
 */

const DEFAULT_KEYS = [
    'domains.domain',
    'ownership.owner',
    'ownership.tier',
    'releases.rollout',
    'releases.approvals',
    'network.stance',
    'network.mutualTls',
] as const

const LINK_CLASS =
    'text-primary inline-flex min-h-8 items-center gap-1 font-medium underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:outline-none'

export default function CompanyDefaultsPage() {
    const tree = useTree()
    const { state, ready } = tree
    const failed = tree.isError && !tree.restored

    const root = useMemo(
        () => (ready ? rootGroup(state) : undefined),
        [ready, state]
    )
    const rootPath = root === undefined ? '' : pathOfGroup(state, root.id)
    const rootId = root?.id ?? ROOT_ID

    const rows = useMemo(
        () =>
            DEFAULT_KEYS.map((key) => ({
                key,
                def: keyDef(key),
                resolved: resolveSetting(state, rootId, key),
            })),
        [state, rootId]
    )

    const platform = useMemo(
        () =>
            state.groups.find(
                (group) => group.reserved && group.parentId === root?.id
            ),
        [state.groups, root]
    )
    const platformPath =
        platform === undefined ? '' : pathOfGroup(state, platform.id)

    return (
        <PageFrame>
            <PageHeader
                title="Company defaults"
                description="The root group is the company. Whatever it sets is inherited by every group and service below, unless a group in between changes it."
                actions={
                    <AppLink
                        href={GroupsPath({
                            path: rootPath
                                .split('/')
                                .filter((part) => part !== ''),
                        })}
                        className={LINK_CLASS}
                    >
                        Edit on its group page
                        <ArrowRight aria-hidden className="size-4" />
                    </AppLink>
                }
            />

            {!ready || root === undefined ? (
                failed ? (
                    <ReadError
                        what="the company defaults"
                        onRetry={() => void tree.refetch()}
                    />
                ) : (
                    <div
                        className="space-y-4"
                        aria-busy="true"
                        aria-label="Loading the company defaults"
                    >
                        <Skeleton className="h-24 w-full" />
                        <Skeleton className="h-64 w-full" />
                    </div>
                )
            ) : (
                <>
                    <Panel
                        title="What the company sets"
                        description="The values a new group or service starts from."
                    >
                        <ul className="divide-border divide-y">
                            {rows.map(({ key, def, resolved }) => (
                                <li
                                    key={key}
                                    className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
                                >
                                    <div className="min-w-0">
                                        <p className="font-medium">
                                            {def?.label ?? key}
                                        </p>
                                        <p className="text-muted-foreground text-sm">
                                            {def?.hint}
                                        </p>
                                    </div>
                                    <div className="flex min-w-0 flex-col items-start gap-1.5 sm:items-end">
                                        <span
                                            className={
                                                resolved === null
                                                    ? 'text-muted-foreground'
                                                    : 'font-medium break-words'
                                            }
                                        >
                                            {formatValue(resolved?.value)}
                                        </span>
                                        <ProvenanceChip
                                            state={state}
                                            nodeId={rootId}
                                            resolved={resolved}
                                        />
                                    </div>
                                </li>
                            ))}
                        </ul>
                    </Panel>

                    {platform === undefined ? null : (
                        <Panel title="Platform services" padded>
                            <p className="text-muted-foreground">
                                The reserved{' '}
                                <span className="font-mono">
                                    {platform.slug}
                                </span>{' '}
                                group holds the services that run Deployer
                                itself. It is hidden from the tree by default
                                and cannot be edited or deleted.
                            </p>
                            <p className="mt-3">
                                <AppLink
                                    href={GroupsPath({
                                        path: platformPath
                                            .split('/')
                                            .filter((part) => part !== ''),
                                    })}
                                    className={LINK_CLASS}
                                >
                                    Open the platform services
                                    <ArrowRight
                                        aria-hidden
                                        className="size-4"
                                    />
                                </AppLink>
                            </p>
                        </Panel>
                    )}
                </>
            )}
        </PageFrame>
    )
}
