'use client'

import type {
    BuildServerStatus,
    BuildServerTestResult,
} from '@deployer/bff-contracts'
import {
    Button,
    InlineAlert,
    KeyValueList,
    Panel,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    buildServerCapacityLabel,
    buildServerFallbackLabel,
    buildServerRegistryWarning,
    buildServerStatusTone,
    buildServerStatusWord,
    buildServerTestSummary,
} from '@/domains/build-servers/model'

/** The live `GET /info` status, the capacity lease count and the honest registry warning. */
export function BuildServerStatusPanel({
    status,
    testResult,
    testing,
    error,
    onTest,
    onRetry,
}: {
    status: BuildServerStatus | undefined
    testResult: BuildServerTestResult | undefined
    testing: boolean
    error?: boolean
    onTest: () => void
    onRetry?: () => void
}) {
    if (status === undefined) {
        return (
            <Panel
                title="Connection"
                description="The live Docker Engine API probe."
                padded
            >
                {error === true ? (
                    <InlineAlert
                        tone="danger"
                        title="Couldn’t read the build-server status"
                        action={
                            onRetry === undefined ? undefined : (
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={onRetry}
                                >
                                    Try again
                                </Button>
                            )
                        }
                    >
                        The runtime did not answer the status probe. The saved
                        configuration is unchanged.
                    </InlineAlert>
                ) : (
                    <p className="text-muted-foreground text-sm">
                        Reading status…
                    </p>
                )}
            </Panel>
        )
    }
    const registryWarning = buildServerRegistryWarning(status)
    return (
        <Panel
            title="Connection"
            description="A live Docker Engine API probe of the saved configuration. It is not polled; open this page or run Test connection."
            meta={
                <StatusMark
                    tone={buildServerStatusTone(status)}
                    word={buildServerStatusWord(status)}
                />
            }
            actions={
                <Button
                    size="sm"
                    variant="secondary"
                    loading={testing}
                    disabled={!status.configured}
                    onClick={onTest}
                >
                    Test connection
                </Button>
            }
            padded
        >
            <div className="space-y-4">
                {registryWarning === null ? null : (
                    <InlineAlert
                        tone="warn"
                        title="No image registry configured"
                    >
                        {registryWarning}
                    </InlineAlert>
                )}
                {status.lastError === null ? null : (
                    <InlineAlert tone="danger" title="Last error">
                        {status.lastError}
                    </InlineAlert>
                )}
                {testResult === undefined ? null : (
                    <InlineAlert
                        tone={testResult.reachable ? 'info' : 'danger'}
                        title={`Connection test — ${testResult.url}`}
                    >
                        <span className="flex flex-col gap-1">
                            <span>{buildServerTestSummary(testResult)}</span>
                            <span>
                                Tested <Time value={testResult.testedAt} />
                            </span>
                        </span>
                    </InlineAlert>
                )}
                <KeyValueList
                    items={[
                        {
                            label: 'Transport',
                            value: status.allowInsecure
                                ? 'Plain HTTP (explicitly allowed)'
                                : 'TLS',
                        },
                        {
                            label: 'Server version',
                            value: status.serverVersion ?? '—',
                            mono: true,
                        },
                        {
                            label: 'OS / architecture',
                            value:
                                status.os !== null || status.arch !== null
                                    ? `${status.os ?? '—'} / ${status.arch ?? '—'}`
                                    : '—',
                        },
                        {
                            label: 'Containers / images',
                            value:
                                status.containers !== null ||
                                status.images !== null
                                    ? `${status.containers === null ? '—' : String(status.containers)} / ${status.images === null ? '—' : String(status.images)}`
                                    : '—',
                        },
                        {
                            label: 'Capacity',
                            value: buildServerCapacityLabel(status),
                        },
                        {
                            label: 'Fallback',
                            value: buildServerFallbackLabel(
                                status.fallbackPolicy
                            ),
                        },
                        {
                            label: 'Registry',
                            value: status.registryConfigured
                                ? (status.registryPrefix ?? 'Configured')
                                : 'Not configured',
                            mono: status.registryConfigured,
                        },
                        {
                            label: 'Checked',
                            value:
                                status.checkedAt === null ? (
                                    '—'
                                ) : (
                                    <Time value={status.checkedAt} />
                                ),
                        },
                    ]}
                />
            </div>
        </Panel>
    )
}
