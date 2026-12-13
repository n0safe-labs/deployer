'use client'

import type { BuildArtifact } from '@deployer/bff-contracts'
import {
    Button,
    CodeBlock,
    InlineAlert,
    KeyValueList,
    MonoId,
    Panel,
    ReadError,
    Sheet,
    SheetContent,
    SkeletonRows,
    Time,
} from '@deployer/ui/dashboard'

import { useBuildArtifact } from '@/domains/builds/hooks'
import {
    artifactDigestView,
    provenanceView,
    sbomView,
    signatureView,
} from '@/domains/builds/model'
import { AppLink } from '@/lib/nav/app-link'
import { ReleasesReleaseId } from '@/routes'

import { EvidenceStatus } from '../builds/evidence-status'

/**
 * One artifact: its digest, then the evidence the runtime stored beside it.
 *
 * A missing digest, an unavailable SBOM and a missing provenance statement are
 * named as such, with the manual command when the server provides one. Nothing
 * is rebuilt or guessed here.
 */
export function ArtifactSheet({
    artifact,
    onClose,
}: {
    artifact: BuildArtifact
    onClose: () => void
}) {
    const query = useBuildArtifact(artifact.id)
    const view = query.data ?? artifact
    const digest = artifactDigestView(view)
    const sbom = sbomView(view.sbom)
    const provenance = provenanceView(view.provenance)
    const signature = signatureView(view.signature)

    return (
        <Sheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
        >
            <SheetContent
                title={`Artifact ${view.id.slice(0, 8)}`}
                description={view.image}
                size="lg"
                footer={
                    <Button variant="secondary" onClick={onClose}>
                        Close
                    </Button>
                }
            >
                {query.isError && query.data === undefined ? (
                    <ReadError
                        what="this artifact"
                        onRetry={() => void query.refetch()}
                    />
                ) : query.isPending ? (
                    <SkeletonRows rows={6} />
                ) : (
                    <div className="space-y-5">
                        {digest.state === 'missing' ? (
                            <InlineAlert
                                tone="warn"
                                title="The digest is missing"
                            >
                                {digest.note ??
                                    'The digest was not recorded for this artifact.'}{' '}
                                Nothing here guesses one; inspect the registry
                                directly if the image matters.
                            </InlineAlert>
                        ) : null}

                        <KeyValueList
                            items={[
                                {
                                    label: 'Image',
                                    value: view.image,
                                    mono: true,
                                },
                                {
                                    label: 'Digest',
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
                                            'Not recorded'
                                        ),
                                },
                                {
                                    label: 'Digest problem',
                                    value: digest.note,
                                    hidden: digest.note === null,
                                },
                                {
                                    label: 'Attempt',
                                    value: (
                                        <MonoId
                                            value={view.attemptId}
                                            short
                                            label="build attempt id"
                                        />
                                    ),
                                },
                                {
                                    label: 'Deployment',
                                    value:
                                        view.deploymentId === null ? null : (
                                            <AppLink
                                                href={ReleasesReleaseId({
                                                    releaseId:
                                                        view.deploymentId,
                                                })}
                                                className="hover:underline"
                                            >
                                                Open deployment
                                            </AppLink>
                                        ),
                                },
                                {
                                    label: 'Created',
                                    value: <Time value={view.createdAt} />,
                                },
                            ]}
                        />

                        <Panel
                            title="SBOM"
                            description="The package inventory the build stored, when it produced one."
                            padded
                        >
                            <EvidenceStatus view={sbom} />
                            {view.sbom.documentSha256 === null ? null : (
                                <p className="text-muted-foreground mt-3 font-mono text-xs break-all">
                                    Document {view.sbom.documentSha256}
                                </p>
                            )}
                            {sbom.command === null ? null : (
                                <div className="mt-3 space-y-1.5">
                                    <p className="text-sm font-medium">
                                        Produce it manually
                                    </p>
                                    <CodeBlock
                                        label="SBOM command"
                                        code={sbom.command}
                                        lang="shell"
                                    />
                                </div>
                            )}
                        </Panel>

                        <Panel
                            title="Provenance"
                            description="How and where this image was built."
                            padded
                        >
                            <EvidenceStatus view={provenance} />
                            <KeyValueList
                                className="mt-3"
                                items={[
                                    {
                                        label: 'Predicate',
                                        value: view.provenance.predicateType,
                                        mono: true,
                                    },
                                    {
                                        label: 'Builder',
                                        value: view.provenance.builder,
                                    },
                                    {
                                        label: 'Document',
                                        value: view.provenance.documentSha256,
                                        mono: true,
                                    },
                                ]}
                            />
                            {provenance.command === null ? null : (
                                <div className="mt-3 space-y-1.5">
                                    <p className="text-sm font-medium">
                                        Produce it manually
                                    </p>
                                    <CodeBlock
                                        label="Provenance command"
                                        code={provenance.command}
                                        lang="shell"
                                    />
                                </div>
                            )}
                        </Panel>

                        <Panel
                            title="Signature"
                            description="The verification result the runtime recorded."
                            padded
                        >
                            <EvidenceStatus view={signature} />
                        </Panel>
                    </div>
                )}
            </SheetContent>
        </Sheet>
    )
}
