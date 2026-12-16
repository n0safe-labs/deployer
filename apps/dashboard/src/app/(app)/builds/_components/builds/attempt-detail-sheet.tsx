'use client'

import type { BuildAttempt } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    CodeBlock,
    InlineAlert,
    KeyValueList,
    MonoId,
    Panel,
    ReadError,
    Section,
    Sheet,
    SheetContent,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useAttemptArtifact, useBuildAttempt } from '@/domains/builds/hooks'
import {
    artifactDigestView,
    attemptBuildLimits,
    attemptDigestView,
    attemptDuration,
    attemptFailure,
    attemptStateView,
    builderView,
    executionView,
    provenanceView,
    sbomView,
    shortSourceRef,
    signatureView,
} from '@/domains/builds/model'
import { AppLink } from '@/lib/nav/app-link'
import { ReleasesReleaseId, ServicesServiceId } from '@/routes'

import { BuildLogPanel } from './build-log-panel'
import { EvidenceStatus } from './evidence-status'

/**
 * One builder run: what ran, why, what it produced, how it failed, and its log.
 *
 * The failure sentence keeps the distinction the contract makes — a refusal
 * ("the builder could not run here") is not a failed build. The artifact is
 * joined from the ledger's artifact page, never rebuilt from the attempt.
 */
export function AttemptDetailSheet({
    attempt,
    onClose,
}: {
    attempt: BuildAttempt
    onClose: () => void
}) {
    const query = useBuildAttempt(attempt.id)
    const view = query.data ?? attempt
    const state = attemptStateView(view.state)
    const builder = builderView(view)
    const execution = executionView(view)
    const failure = attemptFailure(view)
    const digest = attemptDigestView(view)
    const buildLimits = attemptBuildLimits(view)
    const joined = useAttemptArtifact(view)

    return (
        <Sheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
        >
            <SheetContent
                title={`Build ${view.id.slice(0, 8)}`}
                description={`${builder.label} on ${execution.label}`}
                size="lg"
                footer={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={() => void query.refetch()}
                        >
                            Refresh
                        </Button>
                        <Button variant="secondary" onClick={onClose}>
                            Close
                        </Button>
                    </>
                }
            >
                <div className="space-y-5">
                    <div className="flex flex-wrap items-center gap-3">
                        <StatusMark tone={state.tone} word={state.word} />
                        {state.refusal ? (
                            <Badge>The builder could not run here</Badge>
                        ) : null}
                        <span className="text-muted-foreground text-sm">
                            <Time value={view.createdAt} />
                        </span>
                    </div>

                    {query.isError && query.data === undefined ? (
                        <ReadError
                            what="this build attempt"
                            onRetry={() => void query.refetch()}
                        />
                    ) : null}

                    <KeyValueList
                        items={[
                            {
                                label: 'Attempt',
                                value: (
                                    <MonoId
                                        value={view.id}
                                        short
                                        label="build attempt id"
                                    />
                                ),
                            },
                            {
                                label: 'Builder',
                                value: (
                                    <span className="flex min-w-0 flex-col gap-0.5">
                                        <span>{builder.label}</span>
                                        {builder.note === null ? null : (
                                            <span className="text-muted-foreground text-xs">
                                                {builder.note}
                                            </span>
                                        )}
                                        {builder.reason === null ? null : (
                                            <span className="text-muted-foreground text-xs">
                                                {builder.reason}
                                            </span>
                                        )}
                                    </span>
                                ),
                            },
                            {
                                label: 'Execution',
                                value: (
                                    <span className="flex min-w-0 flex-col gap-0.5">
                                        <span>{execution.label}</span>
                                        {execution.detail === null ? null : (
                                            <span className="text-muted-foreground text-xs">
                                                {execution.detail}
                                            </span>
                                        )}
                                    </span>
                                ),
                            },
                            {
                                label: 'Source ref',
                                value: shortSourceRef(view.sourceRef),
                                mono: true,
                            },
                            {
                                label: 'Image',
                                value: view.image,
                                mono: true,
                            },
                            {
                                label: 'Image digest',
                                value:
                                    digest.state === 'recorded' &&
                                    digest.full !== null ? (
                                        <MonoId
                                            value={digest.full}
                                            short={19}
                                            label="image digest"
                                        />
                                    ) : digest.state === 'missing' ? (
                                        <span className="text-fault">
                                            Missing
                                        </span>
                                    ) : (
                                        'Not produced yet'
                                    ),
                            },
                            {
                                label: 'Digest problem',
                                value: digest.note,
                                hidden: digest.note === null,
                            },
                            {
                                label: 'Deployment',
                                value:
                                    view.deploymentId === null ? null : (
                                        <AppLink
                                            href={ReleasesReleaseId({
                                                releaseId: view.deploymentId,
                                            })}
                                            className="hover:underline"
                                        >
                                            Open deployment
                                        </AppLink>
                                    ),
                            },
                            {
                                label: 'Service',
                                value:
                                    view.serviceId === null ? null : (
                                        <AppLink
                                            href={ServicesServiceId({
                                                serviceId: view.serviceId,
                                            })}
                                            className="hover:underline"
                                        >
                                            Open service
                                        </AppLink>
                                    ),
                            },
                            {
                                label: 'Started',
                                value:
                                    view.startedAt === null ? null : (
                                        <Time value={view.startedAt} />
                                    ),
                            },
                            {
                                label: 'Completed',
                                value:
                                    view.completedAt === null ? null : (
                                        <Time value={view.completedAt} />
                                    ),
                            },
                            {
                                label: 'Duration',
                                value: attemptDuration(view),
                            },
                            {
                                label: 'Build timeout',
                                value: buildLimits?.timeout ?? null,
                            },
                            {
                                label: 'Build CPU',
                                value: buildLimits?.cpu ?? null,
                            },
                            {
                                label: 'Build memory',
                                value: buildLimits?.memory ?? null,
                            },
                        ]}
                    />

                    {failure === null ? null : (
                        <InlineAlert
                            tone={failure.refusal ? 'warn' : 'danger'}
                            title={failure.title}
                        >
                            <p className="font-medium">
                                {failure.stageLabel}
                                {failure.exitLabel === null
                                    ? ' · no process ran'
                                    : ` · ${failure.exitLabel}`}
                            </p>
                            <p>{failure.reason}</p>
                            {view.failure?.logTail ? (
                                <CodeBlock
                                    className="mt-2"
                                    label="Failure log tail"
                                    code={view.failure.logTail}
                                    maxHeight="12rem"
                                />
                            ) : null}
                        </InlineAlert>
                    )}

                    {view.state === 'unavailable' && failure === null ? (
                        <InlineAlert tone="warn" title="Builder unavailable">
                            The builder could not run here, and the record
                            carries no further reason. Install the tool named in
                            Capabilities, or enable a build server, then run the
                            build again.
                        </InlineAlert>
                    ) : null}

                    <Panel
                        title="Artifact"
                        description="The record this attempt produced, when the ledger has one."
                        padded
                    >
                        {joined.loading ? (
                            <SkeletonRows rows={3} />
                        ) : joined.artifact !== null ? (
                            <div className="space-y-3">
                                <KeyValueList
                                    items={[
                                        {
                                            label: 'Image',
                                            value: joined.artifact.image,
                                            mono: true,
                                        },
                                        {
                                            label: 'Digest',
                                            value:
                                                artifactDigestView(
                                                    joined.artifact
                                                ).full === null ? (
                                                    <span className="text-fault">
                                                        Missing
                                                    </span>
                                                ) : (
                                                    <MonoId
                                                        value={
                                                            artifactDigestView(
                                                                joined.artifact
                                                            ).full ?? ''
                                                        }
                                                        short={19}
                                                        label="image digest"
                                                    />
                                                ),
                                        },
                                        {
                                            label: 'SBOM',
                                            value: (
                                                <EvidenceStatus
                                                    showCommand
                                                    view={sbomView(
                                                        joined.artifact.sbom
                                                    )}
                                                />
                                            ),
                                        },
                                        {
                                            label: 'Provenance',
                                            value: (
                                                <EvidenceStatus
                                                    showCommand
                                                    view={provenanceView(
                                                        joined.artifact
                                                            .provenance
                                                    )}
                                                />
                                            ),
                                        },
                                        {
                                            label: 'Signature',
                                            value: (
                                                <EvidenceStatus
                                                    view={signatureView(
                                                        joined.artifact
                                                            .signature
                                                    )}
                                                />
                                            ),
                                        },
                                    ]}
                                />
                                <p className="text-muted-foreground text-sm">
                                    The Artifacts view has the full SBOM,
                                    provenance and signature record.
                                </p>
                            </div>
                        ) : joined.error !== null ? (
                            <InlineAlert
                                tone="warn"
                                title="The artifact could not be read"
                                action={
                                    <Button size="sm" onClick={joined.refetch}>
                                        Try again
                                    </Button>
                                }
                            >
                                The attempt is intact; only the artifact join
                                failed. This is not proof that no artifact
                                exists.
                            </InlineAlert>
                        ) : joined.searched ? (
                            <p className="text-muted-foreground text-sm">
                                No artifact row was found for this attempt in
                                the newest 100 artifacts of its deployment,
                                service or project. The build may not have
                                produced one.
                            </p>
                        ) : (
                            <p className="text-muted-foreground text-sm">
                                This attempt is not linked to a deployment,
                                service or project, so there is no artifact
                                scope to search.
                            </p>
                        )}
                    </Panel>

                    <Section
                        title="Build log"
                        description="Persisted history first, then the live tail. No polling."
                    >
                        <BuildLogPanel attempt={view} />
                    </Section>
                </div>
            </SheetContent>
        </Sheet>
    )
}
