'use client'

import { useMemo } from 'react'

import { shortCommit } from '@/domains/releases/models'
import { AppLink } from '@/lib/app-link'
import { PreviewBadge } from '@/mocks/preview-note'

import { sampleEnvChanges, samplePreviousImage } from '../model'

import { EmptyState, KeyValueList, NotChecked, Panel, Time } from '@deployer/ui/dashboard'

import type { ReleaseDetail } from '@deployer/bff-contracts'

const CHANGE_WORD = { added: 'Added', changed: 'Changed', removed: 'Removed' } as const
const CHANGE_GLYPH = { added: '+', changed: '~', removed: '−' } as const

/**
 * This release against the previous live release of the same service and environment. Which
 * release that is, and both commits, come from the runtime (the newest rollback target). The
 * previous image tag and the environment changes are sample data: the runtime keeps no diff.
 */
export function ComparePanel({
    release,
    refresh,
}: {
    release: ReleaseDetail
    refresh: () => void
}) {
    const previous = release.rollbackTargets[0]
    const unread = release.notChecked.includes('rollbackTargets')
    const changes = useMemo(
        () => (previous === undefined ? [] : sampleEnvChanges(release.id, previous.id)),
        [release.id, previous]
    )

    if (unread) {
        return (
            <Panel title="Compare with previous release" padded>
                <NotChecked sources={['the previous release']} onRetry={refresh} />
            </Panel>
        )
    }

    if (previous === undefined) {
        return (
            <Panel title="Compare with previous release">
                <EmptyState
                    title="Nothing to compare with"
                    hint="There is no earlier live release of this service in this environment. Once there is one, its commit, image and settings are compared here."
                />
            </Panel>
        )
    }

    const from = shortCommit(previous.commit)
    const to = shortCommit(release.commit)
    const sameCommit = from !== null && from === to
    const previousImage = samplePreviousImage(release.image, previous.id)

    return (
        <Panel
            title="Compare with previous release"
            meta={<PreviewBadge />}
            description="The previous release and both commits are real. The image tag and environment changes are sample data."
            padded
        >
            <div className="space-y-4">
                <KeyValueList
                    items={[
                        {
                            label: 'Previous release',
                            value: (
                                <span className="flex flex-wrap items-center gap-x-2">
                                    <AppLink href={`/releases/${previous.id}`} className="font-medium hover:underline">
                                        {previous.name}
                                    </AppLink>
                                    <span className="text-muted-foreground">
                                        <Time value={previous.createdAt} />
                                    </span>
                                </span>
                            ),
                        },
                        {
                            label: 'Commit',
                            value:
                                from === null && to === null
                                    ? null
                                    : sameCommit
                                      ? `${from ?? ''}, unchanged`
                                      : `${from ?? 'unknown'} to ${to ?? 'unknown'}`,
                            mono: true,
                        },
                        {
                            label: 'Image',
                            value:
                                release.image === null || previousImage === null
                                    ? null
                                    : `${previousImage} to ${release.image}`,
                            mono: true,
                        },
                    ]}
                />
                <div className="space-y-2">
                    <p className="text-sm font-medium">Environment changes</p>
                    <ul className="divide-border divide-y border-border rounded-lg border">
                        {changes.map((entry) => (
                            <li key={entry.key} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                                <span className="flex min-w-0 items-center gap-3">
                                    <span aria-hidden className="text-muted-foreground w-3 text-center font-mono">
                                        {CHANGE_GLYPH[entry.change]}
                                    </span>
                                    <span className="truncate font-mono text-xs">{entry.key}</span>
                                </span>
                                <span className="text-muted-foreground shrink-0">{CHANGE_WORD[entry.change]}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            </div>
        </Panel>
    )
}
