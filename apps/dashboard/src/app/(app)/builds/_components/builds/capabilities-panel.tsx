'use client'

import { RefreshCw } from 'lucide-react'

import {
    Button,
    CodeBlock,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useBuildCapabilities } from '@/domains/builds/hooks'
import {
    buildServerSummary,
    builderLabel,
    credentialSourceLabel,
    fallbackPolicyLabel,
    provenanceModeLabel,
} from '@/domains/builds/model'

/**
 * What this node can actually build and attest right now.
 *
 * Every row is the runtime's own catalogue: an unavailable builder carries the
 * reason the deploy path will use, and the SBOM's manual command is shown when
 * the tool is absent. Nothing here reads as "ready" without the server saying so.
 */
export function CapabilitiesPanel() {
    const query = useBuildCapabilities()
    const capabilities = query.data

    if (query.isError && capabilities === undefined) {
        return (
            <ReadError
                what="the build capabilities"
                onRetry={() => void query.refetch()}
            />
        )
    }
    if (query.isPending && capabilities === undefined) {
        return <SkeletonRows rows={6} />
    }
    if (capabilities === undefined) return null

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-muted-foreground text-sm">
                    Read <Time value={capabilities.generatedAt} />. A capability
                    here is the same one the deploy path enforces.
                </p>
                <Button
                    size="sm"
                    variant="secondary"
                    loading={query.isFetching}
                    onClick={() => void query.refetch()}
                >
                    <RefreshCw aria-hidden />
                    Refresh
                </Button>
            </div>

            {query.isError ? (
                <InlineAlert
                    tone="warn"
                    title="Showing the last successful read"
                >
                    The refresh failed, so this catalogue may be out of date.
                </InlineAlert>
            ) : null}

            <div className="grid items-start gap-4 xl:grid-cols-2">
                <Panel
                    title="Builders"
                    description="A builder whose toolchain is absent refuses the build here; it is not a failed Dockerfile."
                >
                    {capabilities.builders.length === 0 ? (
                        <EmptyState
                            title="No builder is registered"
                            hint="This node reports no builder. A build will be refused until one is installed or a build server is enabled."
                        />
                    ) : (
                        <ul className="divide-border divide-y">
                            {capabilities.builders.map((builder) => (
                                <li
                                    key={builder.kind}
                                    className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
                                >
                                    <div className="min-w-0">
                                        <p className="font-medium">
                                            {builderLabel(builder.kind)}
                                        </p>
                                        <p className="text-muted-foreground font-mono text-xs">
                                            {builder.tool ?? 'No tool recorded'}
                                        </p>
                                    </div>
                                    <div className="max-w-sm min-w-0 text-right">
                                        <StatusMark
                                            tone={
                                                builder.available
                                                    ? 'live'
                                                    : 'idle'
                                            }
                                            word={
                                                builder.available
                                                    ? 'Available'
                                                    : 'Unavailable'
                                            }
                                        />
                                        {builder.reason === null ? null : (
                                            <p className="text-muted-foreground text-xs break-words">
                                                {builder.reason}
                                            </p>
                                        )}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </Panel>

                <Panel
                    title="Evidence"
                    description="The SBOM and provenance path that is real on this node."
                    padded
                >
                    <div className="space-y-4">
                        <div className="space-y-1">
                            <p className="font-medium">SBOM</p>
                            <StatusMark
                                tone={
                                    capabilities.sbom.available
                                        ? 'live'
                                        : 'idle'
                                }
                                word={
                                    capabilities.sbom.available
                                        ? 'Available'
                                        : 'Unavailable'
                                }
                            />
                            <p className="text-muted-foreground font-mono text-xs">
                                {capabilities.sbom.tool ?? 'No tool recorded'}
                            </p>
                            {capabilities.sbom.reason === null ? null : (
                                <p className="text-muted-foreground text-sm">
                                    {capabilities.sbom.reason}
                                </p>
                            )}
                            {capabilities.sbom.manualCommand === null ? null : (
                                <CodeBlock
                                    className="mt-2"
                                    label="SBOM command"
                                    code={capabilities.sbom.manualCommand}
                                    lang="shell"
                                    maxHeight="8rem"
                                />
                            )}
                        </div>
                        <div className="space-y-1 border-t pt-4">
                            <p className="font-medium">Provenance</p>
                            <StatusMark
                                tone={
                                    capabilities.provenance.mode ===
                                    'unavailable'
                                        ? 'idle'
                                        : 'live'
                                }
                                word={provenanceModeLabel(
                                    capabilities.provenance.mode
                                )}
                            />
                            {capabilities.provenance.reason === null ? null : (
                                <p className="text-muted-foreground text-sm">
                                    {capabilities.provenance.reason}
                                </p>
                            )}
                        </div>
                    </div>
                </Panel>

                <Panel
                    title="Registry"
                    description="Where images are pushed, and which credential this node would use."
                    padded
                >
                    <KeyValueList
                        items={[
                            {
                                label: 'Configured',
                                value: (
                                    <StatusMark
                                        tone={
                                            capabilities.registry.configured
                                                ? 'live'
                                                : 'idle'
                                        }
                                        word={
                                            capabilities.registry.configured
                                                ? 'Yes'
                                                : 'No'
                                        }
                                    />
                                ),
                            },
                            {
                                label: 'Host',
                                value: capabilities.registry.host,
                                mono: true,
                            },
                            {
                                label: 'Credential',
                                value: credentialSourceLabel(
                                    capabilities.registry.credentialSource
                                ),
                            },
                        ]}
                    />
                    {capabilities.registry.configured ? null : (
                        <p className="text-muted-foreground mt-3 text-sm">
                            A push build needs a registry host and a matching
                            project credential. Until both exist, remote and
                            push builds refuse rather than leave an image the
                            node cannot pull.
                        </p>
                    )}
                </Panel>

                <Panel
                    title="Build server"
                    description="The remote Docker daemon this node may use."
                    padded
                >
                    <p className="mb-3 text-sm">
                        {buildServerSummary(capabilities.buildServer)}
                    </p>
                    <KeyValueList
                        items={[
                            {
                                label: 'Enabled',
                                value: (
                                    <StatusMark
                                        tone={
                                            capabilities.buildServer.enabled
                                                ? 'live'
                                                : 'idle'
                                        }
                                        word={
                                            capabilities.buildServer.enabled
                                                ? 'Yes'
                                                : 'No'
                                        }
                                    />
                                ),
                            },
                            {
                                label: 'Name',
                                value: capabilities.buildServer.name,
                            },
                            {
                                label: 'Label',
                                value: capabilities.buildServer.label,
                            },
                            {
                                label: 'Concurrency',
                                value:
                                    capabilities.buildServer.concurrency ===
                                    null
                                        ? null
                                        : String(
                                              capabilities.buildServer
                                                  .concurrency
                                          ),
                            },
                            {
                                label: 'If it is unavailable',
                                value: fallbackPolicyLabel(
                                    capabilities.buildServer.fallbackPolicy
                                ),
                            },
                        ]}
                    />
                </Panel>
            </div>
        </div>
    )
}
