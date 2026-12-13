'use client'

import type {
    ReleaseDetail,
    ReleasePassport,
    ReleasePassportRefusal,
    ReleasePassportTimelineEntry,
} from '@deployer/bff-contracts'
import {
    Badge,
    DeploymentStatusMark,
    Duration,
    EmptyState,
    InlineAlert,
    KeyValueList,
    NotChecked,
    ReadError,
    Sheet,
    SheetContent,
    SkeletonCard,
    StatusMark,
    Time,
    type KeyValueItem,
} from '@deployer/ui/dashboard'

import { useReleasePassport } from '@/domains/releases/hooks'
import {
    comparisonRows,
    manifestIntegrityLabel,
    passportTimelineTone,
} from '@/domains/releases/models'
import { AppLink } from '@/lib/nav/app-link'
import { ReleasesReleaseId } from '@/routes'

/** The refusal's own words, so a missing and a tampered seal never read the same. */
const REFUSAL: Record<
    ReleasePassportRefusal['code'],
    { tone: 'warn' | 'danger'; title: string }
> = {
    manifest_missing: {
        tone: 'warn',
        title: 'No sealed manifest was recorded',
    },
    manifest_tampered: {
        tone: 'danger',
        title: 'The sealed manifest failed its integrity check',
    },
    manifest_foreign: {
        tone: 'danger',
        title: 'The sealed manifest belongs to another service',
    },
}

const TIMELINE_WORD: Record<ReleasePassportTimelineEntry['tone'], string> = {
    info: 'Note',
    success: 'Done',
    warning: 'Warning',
    error: 'Failed',
}

/** The passport's `degraded` names in the release page's vocabulary. */
const DEGRADED_WORDS: Record<string, string> = {
    services: 'service name',
    projects: 'project name',
    approval: 'approval',
    rollbackTargets: 'rollback options',
    rollbacks: 'rollback history',
    manifest: 'sealed manifest',
}

/** The runtime attempt statuses as the shared status mark reads them. */
function attemptTone(status: string): 'live' | 'motion' | 'fault' | 'idle' {
    const word = status.toLowerCase()
    if (word === 'success' || word === 'succeeded') return 'live'
    if (word === 'failed' || word === 'error') return 'fault'
    if (word === 'running' || word === 'claimed') return 'motion'
    return 'idle'
}

/** The runtime's status word, capitalized, never replaced with a guessed one. */
function attemptWord(status: string): string {
    return status === ''
        ? 'Unknown'
        : `${status.charAt(0).toUpperCase()}${status.slice(1)}`
}

/**
 * A read-only panel over one deployment's passport: the sealed manifest the runtime
 * holds, its recorded timeline, the comparison against the previous successful
 * deployment, and the attempts with the outcome.
 *
 * It fetches only while open (there is nothing to poll: a seal does not change) and
 * states every empty and failed section explicitly. No action is offered here.
 */
export function PassportSheet({
    release,
    open,
    onOpenChange,
}: {
    release: ReleaseDetail
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const passport = useReleasePassport(release.id, { enabled: open })

    return (
        <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent
                title="Deployment passport"
                description={`The sealed record of ${release.serviceName ?? release.name} in ${release.environment}.`}
                size="lg"
            >
                {passport.isPending ? (
                    <SkeletonCard lines={8} />
                ) : passport.isError ? (
                    <ReadError
                        what="this deployment passport"
                        onRetry={() => void passport.refetch()}
                    />
                ) : passport.data === undefined ? (
                    <SkeletonCard lines={8} />
                ) : (
                    <PassportBody
                        release={release}
                        passport={passport.data}
                        onRetry={() => void passport.refetch()}
                    />
                )}
            </SheetContent>
        </Sheet>
    )
}

function PassportBody({
    release,
    passport,
    onRetry,
}: {
    release: ReleaseDetail
    passport: ReleasePassport
    onRetry: () => void
}) {
    return (
        <div className="space-y-8">
            {passport.degraded.length === 0 ? null : (
                <NotChecked
                    sources={passport.degraded.map(
                        (source) => DEGRADED_WORDS[source] ?? source
                    )}
                    onRetry={onRetry}
                />
            )}

            <ManifestSection passport={passport} />
            <TimelineSection passport={passport} />
            <ComparisonSection passport={passport} />
            <AttemptsSection release={release} passport={passport} />
        </div>
    )
}

function SectionHeading({
    title,
    description,
}: {
    title: string
    description?: string
}) {
    return (
        <div className="space-y-1">
            <h3 className="text-sm font-semibold">{title}</h3>
            {description === undefined ? null : (
                <p className="text-muted-foreground text-sm">{description}</p>
            )}
        </div>
    )
}

function ManifestSection({ passport }: { passport: ReleasePassport }) {
    if (passport.refusal !== null) {
        const refusal = REFUSAL[passport.refusal.code]
        return (
            <section className="space-y-3">
                <SectionHeading title="Sealed manifest" />
                <InlineAlert tone={refusal.tone} title={refusal.title}>
                    {passport.refusal.reason}
                </InlineAlert>
            </section>
        )
    }

    const manifest = passport.manifest
    if (manifest === null) {
        return (
            <section className="space-y-3">
                <SectionHeading title="Sealed manifest" />
                <InlineAlert
                    tone="warn"
                    title="No sealed manifest was returned"
                >
                    The runtime answered without a manifest for this deployment.
                    Nothing is claimed here about what it ran.
                </InlineAlert>
            </section>
        )
    }

    const integrity = manifestIntegrityLabel(manifest.integrity)
    const items: KeyValueItem[] = [
        {
            label: 'Integrity',
            value: <StatusMark tone={integrity.tone} word={integrity.word} />,
        },
        {
            label: 'Sealed',
            value:
                manifest.sealedAt === null ? (
                    'Not recorded'
                ) : (
                    <Time value={manifest.sealedAt} mode="absolute" />
                ),
        },
        { label: 'Image', value: manifest.imageRef, mono: true },
        {
            label: 'Image digest',
            value: manifest.imageDigest,
            mono: true,
            hidden: manifest.imageDigest === null,
        },
        {
            label: 'Source',
            value:
                manifest.sourceType === null && manifest.sourceRef === null
                    ? null
                    : `${manifest.sourceType ?? 'source'}${manifest.sourceRef === null ? '' : ` · ${manifest.sourceRef}`}`,
        },
        { label: 'Config hash', value: manifest.configHash, mono: true },
        { label: 'Plan hash', value: manifest.planHash, mono: true },
        { label: 'Scan verdict', value: manifest.scanVerdict },
        {
            label: 'Sealed by',
            value: manifest.actorName ?? manifest.systemActor,
        },
        { label: 'Runner', value: manifest.runnerSummary },
    ]

    return (
        <section className="space-y-3">
            <SectionHeading
                title="Sealed manifest"
                description="The exact plan and image this deployment ran, as the runtime sealed it."
            />
            <KeyValueList items={items} />
        </section>
    )
}

function TimelineSection({ passport }: { passport: ReleasePassport }) {
    return (
        <section className="space-y-3">
            <SectionHeading
                title="Timeline"
                description="What the runtime recorded, oldest first."
            />
            {passport.timeline.length === 0 ? (
                <EmptyState
                    title="No timeline steps were recorded"
                    hint="The passport holds the manifest and attempts below, but the runtime wrote no step for this deployment."
                />
            ) : (
                <ol className="divide-border divide-y">
                    {passport.timeline.map((entry, index) => (
                        <li
                            key={`${entry.at}-${entry.kind}-${String(index)}`}
                            className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0"
                        >
                            <span className="text-muted-foreground w-28 shrink-0 text-xs">
                                <Time value={entry.at} mode="absolute" />
                            </span>
                            <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-medium">
                                        {entry.title}
                                    </span>
                                    <span className="text-muted-foreground text-xs">
                                        {entry.kind}
                                    </span>
                                </div>
                                {entry.detail === null ? null : (
                                    <p className="text-muted-foreground text-sm">
                                        {entry.detail}
                                    </p>
                                )}
                            </div>
                            <StatusMark
                                tone={passportTimelineTone(entry.tone)}
                                word={TIMELINE_WORD[entry.tone]}
                            />
                        </li>
                    ))}
                </ol>
            )}
        </section>
    )
}

function ComparisonSection({ passport }: { passport: ReleasePassport }) {
    const comparison = passport.comparison
    return (
        <section className="space-y-3">
            <SectionHeading
                title="Changes since the previous deployment"
                description="What this deployment changed against the last successful deployment in the same environment."
            />
            {comparison === null ? (
                <EmptyState
                    title="No earlier deployment to compare with"
                    hint="The comparison appears once this service has a previous successful deployment in this environment."
                />
            ) : (
                <div className="space-y-4">
                    <AppLink
                        href={ReleasesReleaseId({
                            releaseId: comparison.previousReleaseId,
                        })}
                        className="text-sm font-medium underline underline-offset-2"
                    >
                        Open the previous deployment
                    </AppLink>
                    <KeyValueList
                        items={comparisonRows(comparison).map((row) => ({
                            label: row.label,
                            value:
                                row.keys === undefined ? (
                                    row.value
                                ) : (
                                    <span className="flex flex-wrap gap-2">
                                        {row.keys.map((key) => (
                                            <Badge
                                                key={`${row.label}-${key}`}
                                                className={
                                                    row.tone === 'live'
                                                        ? 'border-live/40 text-live'
                                                        : row.tone === 'fault'
                                                          ? 'border-fault/40 text-fault'
                                                          : 'border-motion/40 text-motion'
                                                }
                                            >
                                                {key}
                                            </Badge>
                                        ))}
                                    </span>
                                ),
                        }))}
                    />
                </div>
            )}
        </section>
    )
}

function AttemptsSection({
    release,
    passport,
}: {
    release: ReleaseDetail
    passport: ReleasePassport
}) {
    return (
        <section className="space-y-3">
            <SectionHeading title="Attempts and outcome" />
            <KeyValueList
                items={[
                    {
                        label: 'Outcome',
                        value: <DeploymentStatusMark status={release.status} />,
                    },
                    {
                        label: 'Finished',
                        value:
                            release.finishedAt === null ? null : (
                                <Time value={release.finishedAt} />
                            ),
                    },
                    {
                        label: 'Took',
                        value:
                            release.durationMs === null ? null : (
                                <Duration ms={release.durationMs} />
                            ),
                    },
                    {
                        label: 'Error',
                        value: release.errorMessage,
                    },
                    {
                        label: 'Replay of',
                        value:
                            passport.replayOfReleaseId === null ? null : (
                                <AppLink
                                    href={ReleasesReleaseId({
                                        releaseId: passport.replayOfReleaseId,
                                    })}
                                    className="font-medium hover:underline"
                                >
                                    {passport.replayOfReleaseId.slice(0, 8)}
                                </AppLink>
                            ),
                    },
                ]}
            />
            {passport.attempts.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No attempts were recorded for this deployment.
                </p>
            ) : (
                <ol className="divide-border divide-y">
                    {passport.attempts.map((attempt, index) => (
                        <li
                            key={`${String(attempt.attempt)}-${String(index)}`}
                            className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                        >
                            <div className="min-w-0 space-y-1">
                                <p className="text-sm font-medium">
                                    Attempt {attempt.attempt}
                                </p>
                                <p className="text-muted-foreground text-xs">
                                    {attempt.workerId === null
                                        ? 'No worker recorded'
                                        : `Worker ${attempt.workerId}`}
                                </p>
                                {attempt.startedAt === null ? null : (
                                    <p className="text-muted-foreground text-xs">
                                        Started{' '}
                                        <Time value={attempt.startedAt} />
                                    </p>
                                )}
                                {attempt.completedAt === null ? null : (
                                    <p className="text-muted-foreground text-xs">
                                        Finished{' '}
                                        <Time value={attempt.completedAt} />
                                    </p>
                                )}
                                {attempt.error === null ? null : (
                                    <p className="text-sm">{attempt.error}</p>
                                )}
                            </div>
                            <StatusMark
                                tone={attemptTone(attempt.status)}
                                word={attemptWord(attempt.status)}
                            />
                        </li>
                    ))}
                </ol>
            )}
        </section>
    )
}
