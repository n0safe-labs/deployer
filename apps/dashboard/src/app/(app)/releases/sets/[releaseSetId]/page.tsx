'use client'

import { RefreshCw } from 'lucide-react'
import { useParams } from 'next/navigation'
import { useState } from 'react'

import type { ReleaseSetRollbackResult } from '@deployer/bff-contracts'
import {
    Breadcrumbs,
    Button,
    EmptyState,
    InlineAlert,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ProgressBar,
    ReadError,
    SkeletonCard,
    StatusBadge,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useReleaseSet } from '@/domains/releases/hooks/release-set-hooks'
import {
    releaseSetCanRollback,
    releaseSetPercent,
    releaseSetProgress,
    releaseSetProgressSentence,
    releaseSetStatusLabel,
    releaseSetStatusTone,
    releaseSetUnread,
    rollbackOutcome,
    waveRows,
} from '@/domains/releases/models/release-set-models'
import { AppLink } from '@/lib/nav/app-link'
import { isNotFound } from '@/lib/errors/http-errors'
import { Releases, ReleasesReleaseId, ReleasesSets } from '@/routes'

import { RollbackSetDialog } from '../_components/rollback-set-dialog'

export default function ReleaseSetPage() {
    const params = useParams<{ releaseSetId: string }>()
    const id = params.releaseSetId
    const query = useReleaseSet(id)
    const [rollbackOpen, setRollbackOpen] = useState(false)
    const [outcome, setOutcome] = useState<ReleaseSetRollbackResult | null>(
        null
    )
    const releaseSet = query.data
    const retry = () => void query.refetch()

    if (query.isPending) {
        return (
            <PageFrame>
                <PageHeader title="Release set" />
                <SkeletonCard lines={5} />
                <SkeletonCard lines={4} />
            </PageFrame>
        )
    }

    if (releaseSet === undefined) {
        const missing = isNotFound(query.error)
        return (
            <PageFrame>
                <PageHeader
                    title="Release set"
                    breadcrumbs={
                        <Breadcrumbs
                            link={AppLink}
                            items={[
                                { label: 'Deployments', href: Releases() },
                                {
                                    label: 'Release sets',
                                    href: ReleasesSets(),
                                },
                                { label: 'Release set' },
                            ]}
                        />
                    }
                />
                {missing ? (
                    <EmptyState
                        title="No release set with this id"
                        hint="It may have been removed, or you may not have access to its project."
                        action={
                            <Button asChild variant="primary">
                                <AppLink href={ReleasesSets()}>
                                    Back to release sets
                                </AppLink>
                            </Button>
                        }
                    />
                ) : (
                    <ReadError what="this release set" onRetry={retry} />
                )}
            </PageFrame>
        )
    }

    const progress = releaseSetProgress(releaseSet)
    const percent = releaseSetPercent(progress)
    const waves = waveRows(releaseSet)
    const unread = releaseSetUnread(releaseSet.notChecked)
    const canRollback = releaseSetCanRollback(releaseSet)
    const statusWord = releaseSetStatusLabel(releaseSet.status)
    const statusTone = releaseSetStatusTone(releaseSet.status)
    const runtimeUnread = releaseSet.notChecked.includes('runtime')
    const progressMeta =
        releaseSet.status === 'queued'
            ? 'Not started'
            : runtimeUnread && progress.total === 0
              ? 'Not checked'
              : progress.total === 0
                ? 'No services'
                : `${String(progress.succeeded)} of ${String(progress.total)} live`

    return (
        <PageFrame>
            <PageHeader
                title={`Release set ${releaseSet.id.slice(0, 8)}`}
                breadcrumbs={
                    <Breadcrumbs
                        link={AppLink}
                        items={[
                            { label: 'Deployments', href: Releases() },
                            {
                                label: 'Release sets',
                                href: ReleasesSets(),
                            },
                            { label: `Set ${releaseSet.id.slice(0, 8)}` },
                        ]}
                    />
                }
                meta={
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <StatusBadge tone={statusTone} word={statusWord} />
                        <span className="capitalize">
                            {releaseSet.environment}
                        </span>
                        <span className="flex items-center gap-1">
                            <span>Created</span>
                            <Time value={releaseSet.createdAt} />
                        </span>
                        {releaseSet.finishedAt === null ? null : (
                            <span className="flex items-center gap-1">
                                <span>Finished</span>
                                <Time value={releaseSet.finishedAt} />
                            </span>
                        )}
                    </div>
                }
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={retry}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        {canRollback ? (
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setRollbackOpen(true)
                                }}
                            >
                                Roll back set
                            </Button>
                        ) : null}
                    </>
                }
            />

            {unread.length > 0 ? (
                <NotChecked sources={unread} onRetry={retry} />
            ) : null}

            <Panel title="Progress" meta={progressMeta} padded>
                {releaseSet.status === 'queued' ? (
                    <div className="space-y-2">
                        <StatusMark tone="motion" word="Queued" />
                        <p className="text-muted-foreground text-sm">
                            The set has not started; no service has been
                            deployed yet.
                        </p>
                    </div>
                ) : progress.total === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        {runtimeUnread
                            ? 'The runtime could not be read, so the wave plan and its count are unknown.'
                            : 'This set has no service to deploy.'}
                    </p>
                ) : (
                    <div className="space-y-3">
                        <ProgressBar
                            value={percent}
                            label="Release set progress"
                            tone={statusTone}
                            showValue
                        />
                        <p className="text-muted-foreground text-sm">
                            {releaseSetProgressSentence(progress)}
                        </p>
                    </div>
                )}
            </Panel>

            {outcome === null ? null : (
                <RollbackOutcomePanel result={outcome} />
            )}

            {waves.length === 0 ? (
                runtimeUnread ? null : (
                    <EmptyState
                        title="No waves yet"
                        hint="The set has no wave plan yet. Refresh to check again."
                    />
                )
            ) : (
                <>
                    <p className="text-muted-foreground text-sm">
                        Waves run in order; a later wave starts when the one
                        before it settles.
                    </p>
                    {waves.map((wave) => (
                        <Panel
                            key={wave.index}
                            title={wave.title}
                            meta={`${String(wave.members.length)} ${wave.members.length === 1 ? 'service' : 'services'}`}
                        >
                            <ul className="divide-border divide-y">
                                {wave.members.map((member) => (
                                    <li
                                        key={member.serviceId}
                                        className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3"
                                    >
                                        <div className="min-w-0">
                                            <p className="font-medium">
                                                {member.label}
                                            </p>
                                            {member.deploymentId ===
                                            null ? null : (
                                                <AppLink
                                                    href={ReleasesReleaseId({
                                                        releaseId:
                                                            member.deploymentId,
                                                    })}
                                                    className="text-muted-foreground text-sm hover:underline"
                                                >
                                                    Open deployment
                                                </AppLink>
                                            )}
                                        </div>
                                        <div className="min-w-0 text-right">
                                            <StatusMark
                                                tone={member.tone}
                                                word={member.word}
                                            />
                                            {member.error === null ? null : (
                                                <p className="text-fault mt-1 max-w-80 text-sm break-words">
                                                    {member.error}
                                                </p>
                                            )}
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        </Panel>
                    ))}
                </>
            )}

            <RollbackSetDialog
                open={rollbackOpen}
                onOpenChange={setRollbackOpen}
                releaseSetId={releaseSet.id}
                successfulCount={progress.succeeded}
                onRolledBack={setOutcome}
            />
        </PageFrame>
    )
}

/** The typed verdict of a rollback: what moved, what did not, and why. */
function RollbackOutcomePanel({
    result,
}: {
    result: ReleaseSetRollbackResult
}) {
    const outcome = rollbackOutcome(result)
    return (
        <Panel
            title="Rollback result"
            meta={<StatusMark tone={outcome.tone} word={outcome.word} />}
            padded
        >
            <div className="space-y-3">
                <p>{outcome.headline}</p>
                {outcome.rolledBack.length === 0 ? null : (
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                        {outcome.rolledBack.map((line) => (
                            <li key={line.serviceId}>{line.sentence}</li>
                        ))}
                    </ul>
                )}
                {outcome.failed.length === 0 ? null : (
                    <InlineAlert
                        tone="danger"
                        title="Services that were not rolled back"
                    >
                        <ul className="list-disc space-y-1 pl-5">
                            {outcome.failed.map((line) => (
                                <li key={line.serviceId}>{line.sentence}</li>
                            ))}
                        </ul>
                    </InlineAlert>
                )}
            </div>
        </Panel>
    )
}
