'use client'

import { useEffect, useRef } from 'react'

import type {
    BuildRegistryImage,
    BuildVulnerabilitySummary,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    Bytes,
    CodeBlock,
    InlineAlert,
    KeyValueList,
    MonoId,
    Panel,
    ReadError,
    Sheet,
    SheetContent,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useRegistryImage, useVulnerabilities } from '@/domains/builds/hooks'
import {
    artifactDigestView,
    provenanceView,
    registryImageReference,
    sbomView,
    scanSummary,
    shortDigest,
    signatureView,
} from '@/domains/builds/model'
import { AppLink } from '@/lib/nav/app-link'
import { Builds, ReleasesReleaseId } from '@/routes'

import { EvidenceStatus } from '../builds/evidence-status'

function ScanDetails({ summary }: { summary: BuildVulnerabilitySummary }) {
    const view = scanSummary(summary)
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
                <StatusMark
                    tone={view.available ? 'live' : 'idle'}
                    word={view.available ? 'Scanned' : 'Not scanned'}
                />
                <span className="text-sm">{view.words}</span>
            </div>
            {view.available ? (
                <div className="flex flex-wrap gap-2">
                    {view.severities
                        .filter((severity) => severity.count > 0)
                        .map((severity) => (
                            <Badge
                                key={severity.key}
                                className={
                                    severity.key === 'critical' ||
                                    severity.key === 'high'
                                        ? 'border-fault/40 text-fault'
                                        : undefined
                                }
                            >
                                {severity.label} {severity.count}
                            </Badge>
                        ))}
                </div>
            ) : null}
            <p className="text-muted-foreground text-xs">
                {view.scanner ?? 'No scanner named'}
                {view.scannedAt === null ? (
                    ''
                ) : (
                    <>
                        {' · '}
                        <Time value={view.scannedAt} />
                    </>
                )}
            </p>
            {view.available || view.reason === null ? null : (
                <p className="text-muted-foreground text-sm">{view.reason}</p>
            )}
            {view.available || view.manualCommand === null ? null : (
                <CodeBlock
                    label="Manual scan command"
                    code={view.manualCommand}
                    lang="shell"
                    maxHeight="8rem"
                />
            )}
            {view.available && summary.findings.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    {view.total === 0
                        ? 'The scanner recorded no findings.'
                        : 'The runtime returned no finding rows; the counts above are the scanner’s.'}
                </p>
            ) : null}
            {summary.findings.length === 0 ? null : (
                <ul className="divide-border divide-y text-sm">
                    {summary.findings.map((finding, index) => (
                        <li
                            key={
                                finding.id ??
                                `${finding.package ?? 'finding'}:${String(index)}`
                            }
                            className="space-y-0.5 py-2"
                        >
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <span className="font-medium">
                                    {finding.package ?? 'Unnamed package'}
                                    {finding.version === null
                                        ? ''
                                        : ` ${finding.version}`}
                                </span>
                                <Badge>
                                    {finding.severity ?? 'Unknown severity'}
                                </Badge>
                            </div>
                            {finding.title === null ? null : (
                                <p className="text-muted-foreground">
                                    {finding.title}
                                </p>
                            )}
                            {finding.fixedIn === null ? null : (
                                <p className="text-muted-foreground text-xs">
                                    Fixed in {finding.fixedIn}
                                </p>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}

/**
 * One registry image: its tags, manifest digest, stored scan verdict and the
 * artifact row when this platform built the digest.
 *
 * The tag/digest reference is the server's; a tag whose manifest could not be
 * read says so. The scan card reads the dedicated vulnerability procedure so it
 * can be re-read without reloading the tags, and reports the verdict back to the
 * list without inventing a summary for rows nobody inspected.
 */
export function RegistryImageSheet({
    projectId,
    image,
    onClose,
    onScanRead,
}: {
    projectId: string
    image: BuildRegistryImage
    onClose: () => void
    onScanRead: (digest: string, summary: BuildVulnerabilitySummary) => void
}) {
    const reference = registryImageReference(image)
    const selectedReference = reference.tag ?? reference.digest
    const selection =
        selectedReference === null
            ? null
            : {
                  projectId,
                  repository: image.repository,
                  reference: selectedReference,
              }
    const inspect = useRegistryImage(selection)
    const manifestDigest =
        inspect.data?.manifestDigest ?? image.digest ?? reference.digest
    const scanSelection =
        manifestDigest === null
            ? null
            : {
                  projectId,
                  repository: image.repository,
                  digest: manifestDigest,
              }
    const scan = useVulnerabilities(scanSelection)
    const summary = scan.data ?? inspect.data?.vulnerabilities ?? null
    const reported = useRef<string | null>(null)

    useEffect(() => {
        if (scan.data === undefined || manifestDigest === null) return
        const key = `${manifestDigest}:${scan.data.status}:${scan.data.scannedAt ?? ''}`
        if (reported.current === key) return
        reported.current = key
        onScanRead(manifestDigest, scan.data)
    }, [scan.data, manifestDigest, onScanRead])

    return (
        <Sheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
        >
            <SheetContent
                title={`Image ${reference.label}`}
                description={image.repository}
                size="lg"
                footer={
                    <Button variant="secondary" onClick={onClose}>
                        Close
                    </Button>
                }
            >
                {selection === null ? (
                    <InlineAlert
                        tone="warn"
                        title="No tag or digest to inspect"
                    >
                        The registry did not report a tag or a digest for{' '}
                        <span className="font-mono">{image.reference}</span>, so
                        its manifest and scan cannot be read. Use the registry’s
                        own web UI or CLI to inspect it.
                    </InlineAlert>
                ) : inspect.isError && inspect.data === undefined ? (
                    <ReadError
                        what="this registry image"
                        onRetry={() => void inspect.refetch()}
                    />
                ) : inspect.isPending ? (
                    <SkeletonRows rows={6} />
                ) : (
                    <div className="space-y-5">
                        {inspect.data.registryError === null ? null : (
                            <InlineAlert
                                tone="warn"
                                title="Part of this image could not be read"
                            >
                                {inspect.data.registryError}
                            </InlineAlert>
                        )}

                        <KeyValueList
                            items={[
                                {
                                    label: 'Repository',
                                    value: image.repository,
                                    mono: true,
                                },
                                {
                                    label: 'Reference',
                                    value: selectedReference,
                                    mono: true,
                                },
                                {
                                    label: 'Manifest digest',
                                    value:
                                        inspect.data.manifestDigest === null ? (
                                            <span className="text-muted-foreground">
                                                The registry did not report a
                                                manifest digest.
                                            </span>
                                        ) : (
                                            <MonoId
                                                value={
                                                    inspect.data.manifestDigest
                                                }
                                                short={19}
                                                label="manifest digest"
                                            />
                                        ),
                                },
                                {
                                    label: 'Media type',
                                    value: inspect.data.mediaType,
                                    mono: true,
                                },
                                {
                                    label: 'Size',
                                    value: <Bytes value={image.sizeBytes} />,
                                },
                                {
                                    label: 'Updated',
                                    value:
                                        image.updatedAt === null ? null : (
                                            <Time value={image.updatedAt} />
                                        ),
                                },
                                {
                                    label: 'Produced by',
                                    value:
                                        image.deploymentId === null ? null : (
                                            <AppLink
                                                href={ReleasesReleaseId({
                                                    releaseId:
                                                        image.deploymentId,
                                                })}
                                                className="hover:underline"
                                            >
                                                Open deployment
                                            </AppLink>
                                        ),
                                },
                            ]}
                        />

                        {image.resolved ? null : (
                            <InlineAlert
                                tone="warn"
                                title="The registry did not report this tag’s manifest"
                            >
                                The tag exists in the ledger’s view, but its
                                manifest could not be read. Nothing here fills
                                in a digest or a scan from it.
                            </InlineAlert>
                        )}

                        <Panel
                            title="Tags"
                            description="Every tag the registry reported for this repository."
                        >
                            {inspect.data.tags.length === 0 ? (
                                <p className="text-muted-foreground px-4 py-4 text-sm">
                                    The registry reported no tags for this
                                    repository.
                                </p>
                            ) : (
                                <ul className="divide-border divide-y">
                                    {inspect.data.tags.map((tag) => (
                                        <li
                                            key={tag.name}
                                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                                        >
                                            <span className="font-mono text-sm">
                                                {tag.name}
                                            </span>
                                            <span className="text-muted-foreground flex flex-wrap items-center gap-3 text-xs">
                                                <span className="font-mono">
                                                    {shortDigest(tag.digest) ??
                                                        'No digest'}
                                                </span>
                                                <Bytes value={tag.sizeBytes} />
                                                {tag.updatedAt ===
                                                null ? null : (
                                                    <Time
                                                        value={tag.updatedAt}
                                                    />
                                                )}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </Panel>

                        <Panel
                            title="Vulnerabilities"
                            description="The stored scan verdict for this digest. An unscanned digest is not zero findings."
                            padded
                            actions={
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    loading={scan.isFetching}
                                    disabled={scanSelection === null}
                                    onClick={() => void scan.refetch()}
                                >
                                    Re-read scan
                                </Button>
                            }
                        >
                            {summary !== null ? (
                                <ScanDetails summary={summary} />
                            ) : scanSelection === null ? (
                                <p className="text-muted-foreground text-sm">
                                    The registry did not report a digest for
                                    this reference, so no stored scan can be
                                    looked up. The scanner’s manual command is
                                    unavailable from this record.
                                </p>
                            ) : scan.isError ? (
                                <ReadError
                                    what="the stored scan"
                                    onRetry={() => void scan.refetch()}
                                />
                            ) : scan.isPending ? (
                                <SkeletonRows rows={3} />
                            ) : (
                                <p className="text-muted-foreground text-sm">
                                    The scan read returned no verdict.
                                </p>
                            )}
                        </Panel>

                        <Panel
                            title="Artifact"
                            description="The build record for this digest, when this platform produced it."
                            padded
                        >
                            {inspect.data.artifact === null ? (
                                <p className="text-muted-foreground text-sm">
                                    No build artifact row is linked to this
                                    digest. The image may have been pushed
                                    outside this platform.
                                </p>
                            ) : (
                                <div className="space-y-3">
                                    <KeyValueList
                                        items={[
                                            {
                                                label: 'Image',
                                                value: inspect.data.artifact
                                                    .image,
                                                mono: true,
                                            },
                                            {
                                                label: 'Digest',
                                                value:
                                                    artifactDigestView(
                                                        inspect.data.artifact
                                                    ).full === null ? (
                                                        <span className="text-fault">
                                                            Missing
                                                        </span>
                                                    ) : (
                                                        <MonoId
                                                            value={
                                                                artifactDigestView(
                                                                    inspect.data
                                                                        .artifact
                                                                ).full ?? ''
                                                            }
                                                            short={19}
                                                            label="artifact digest"
                                                        />
                                                    ),
                                            },
                                            {
                                                label: 'SBOM',
                                                value: (
                                                    <EvidenceStatus
                                                        showCommand
                                                        view={sbomView(
                                                            inspect.data
                                                                .artifact.sbom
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
                                                            inspect.data
                                                                .artifact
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
                                                            inspect.data
                                                                .artifact
                                                                .signature
                                                        )}
                                                    />
                                                ),
                                            },
                                        ]}
                                    />
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        asChild
                                    >
                                        <AppLink
                                            href={Builds(undefined, {
                                                tab: 'artifacts',
                                                project: projectId,
                                            })}
                                        >
                                            Open Artifacts
                                        </AppLink>
                                    </Button>
                                </div>
                            )}
                        </Panel>
                    </div>
                )}
            </SheetContent>
        </Sheet>
    )
}
