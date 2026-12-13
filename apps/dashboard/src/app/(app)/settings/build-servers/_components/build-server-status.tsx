'use client'

import type {
    BuildServerStatus,
    BuildServerTestResult,
    RegistryRow,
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
import { hostOf } from '@/domains/registries/model'
import { AppLink } from '@/lib/nav/app-link'
import { SettingsRegistries } from '@/routes'

/** The host part of a push prefix (`registry.example.com/team` → `registry.example.com`). */
function prefixHost(prefix: string | null): string | null {
    if (prefix === null || prefix.trim() === '') return null
    return hostOf(prefix)
}

/** The live `GET /info` status, the capacity lease count and the honest registry warning. */
export function BuildServerStatusPanel({
    status,
    testResult,
    testing,
    canOperate = true,
    registries = null,
    registryReadDenied = false,
    error,
    onTest,
    onRetry,
}: {
    status: BuildServerStatus | undefined
    testResult: BuildServerTestResult | undefined
    testing: boolean
    canOperate?: boolean
    /** The saved registry credentials, to preflight the push target. */
    registries?: readonly RegistryRow[] | null
    /** True when the registry read failed entirely. */
    registryReadDenied?: boolean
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
    const pushHost = prefixHost(status.registryPrefix)
    const canonicalHost = (host: string): string =>
        host === 'registry-1.docker.io' || host === 'index.docker.io'
            ? 'docker.io'
            : host
    const credentialSaved =
        registries === null || pushHost === null
            ? null
            : registries.some(
                  (registry) =>
                      // A disabled credential is never used for a pull, so it
                      // does not serve the push either.
                      registry.isActive &&
                      canonicalHost(hostOf(registry.host)) ===
                          canonicalHost(pushHost)
              )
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
                    disabled={!status.configured || !canOperate}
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
                        action={
                            <Button asChild size="sm" variant="secondary">
                                <AppLink href={SettingsRegistries()}>
                                    Open registries
                                </AppLink>
                            </Button>
                        }
                    >
                        {registryWarning}
                    </InlineAlert>
                )}
                {status.registryConfigured && registryReadDenied ? (
                    <InlineAlert
                        tone="warn"
                        title="Couldn’t confirm the push credential"
                        action={
                            <Button asChild size="sm" variant="secondary">
                                <AppLink href={SettingsRegistries()}>
                                    Open registries
                                </AppLink>
                            </Button>
                        }
                    >
                        The registry read failed, so a saved credential for{' '}
                        {pushHost ?? 'the push target'} cannot be confirmed. The
                        remote build pushes anonymously until it is.
                    </InlineAlert>
                ) : status.registryConfigured && credentialSaved === false ? (
                    <InlineAlert
                        tone="warn"
                        title={`No saved credential for ${pushHost ?? 'the push target'}`}
                        action={
                            <Button asChild size="sm" variant="secondary">
                                <AppLink href={SettingsRegistries()}>
                                    Add a credential
                                </AppLink>
                            </Button>
                        }
                    >
                        DEPLOYER_REGISTRY names this host, but no enabled
                        registry credential serves it. A disabled credential is
                        not used, so the push goes out anonymously and the
                        deploy node then cannot pull the built image.
                    </InlineAlert>
                ) : null}
                {status.lastError === null ? null : (
                    <InlineAlert tone="danger" title="Last error">
                        {status.lastError}
                    </InlineAlert>
                )}
                {testResult === undefined ? null : (
                    <InlineAlert
                        tone={testResult.reachable ? 'info' : 'danger'}
                        title={
                            testResult.reachable
                                ? `Connection test — ${testResult.url}`
                                : 'Connection test failed'
                        }
                    >
                        <span className="flex flex-col gap-1">
                            <span>{buildServerTestSummary(testResult)}</span>
                            <span>
                                Tested <Time value={testResult.testedAt} />.
                                This is the test result; it does not change the
                                saved status above.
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
