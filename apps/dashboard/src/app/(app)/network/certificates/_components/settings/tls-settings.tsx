'use client'

import { useState } from 'react'

import type { NetworkTlsLaneApplyResult } from '@deployer/bff-contracts'
import {
    Button,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    SkeletonCard,
    Time,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/certificates/copy'
import { useTlsSettings } from '@/domains/certificates/hooks'
import { useNetworkDnsProviders } from '@/domains/network/hooks'

import { EditTlsSettingsSheet } from './edit-tls-settings-sheet'

export function TlsSettingsSection() {
    const query = useTlsSettings()
    const providers = useNetworkDnsProviders(!query.denied)
    const [editing, setEditing] = useState(false)
    const [applied, setApplied] = useState<NetworkTlsLaneApplyResult | null>(
        null
    )
    const settings = query.settings
    const dnsProviderId = settings?.acme.dnsProviderId ?? null
    const dnsProviderName =
        dnsProviderId === null
            ? null
            : (providers.data?.providers.find(
                  (provider) => provider.id === dnsProviderId
              )?.name ?? dnsProviderId)

    return (
        <>
            <Panel
                title={copy.settings.title}
                description={copy.settings.description}
                actions={
                    <Button
                        variant="secondary"
                        disabled={settings === null}
                        onClick={() => {
                            setEditing(true)
                        }}
                    >
                        {copy.settings.editButton}
                    </Button>
                }
                padded
            >
                <div className="space-y-4">
                    {query.stale && !query.denied ? (
                        <InlineAlert
                            tone="warn"
                            title={copy.reads.staleTitle}
                            action={
                                <Button
                                    size="sm"
                                    onClick={() => {
                                        query.refetch()
                                    }}
                                >
                                    {copy.common.tryAgain}
                                </Button>
                            }
                        >
                            {copy.reads.staleMessage}
                        </InlineAlert>
                    ) : null}
                    {query.denied ? (
                        <InlineAlert title={copy.reads.deniedTitle}>
                            {copy.reads.deniedMessage(copy.reads.settingsWhat)}
                        </InlineAlert>
                    ) : settings === null ? (
                        query.isPending ? (
                            <SkeletonCard lines={4} />
                        ) : (
                            <ReadError
                                what={copy.reads.settingsWhat}
                                onRetry={query.refetch}
                            />
                        )
                    ) : (
                        <KeyValueList
                            items={[
                                {
                                    label: copy.settings.labels.acmeEmail,
                                    value: settings.acme.email,
                                },
                                {
                                    label: copy.settings.labels.acmeCa,
                                    value: copy.settings.caLabels[
                                        settings.acme.ca
                                    ],
                                },
                                {
                                    label: copy.settings.labels.caDirectoryUrl,
                                    value: settings.acme.caDirectoryUrl,
                                },
                                {
                                    label: copy.settings.labels.challenge,
                                    value: copy.settings.challengeLabels[
                                        settings.acme.challenge
                                    ],
                                },
                                {
                                    label: copy.settings.labels.dnsProvider,
                                    value: dnsProviderName,
                                },
                                {
                                    label: copy.settings.labels.autoRenew,
                                    value: settings.acme.autoRenewEnabled
                                        ? copy.settings.values.on
                                        : copy.settings.values.off,
                                },
                                {
                                    label: copy.settings.labels.renewBeforeDays,
                                    value: copy.settings.values.days(
                                        settings.acme.renewBeforeDays
                                    ),
                                },
                                {
                                    label: copy.settings.labels.minVersion,
                                    value: settings.policy.minVersion,
                                },
                                {
                                    label: copy.settings.labels.cipherSuites,
                                    value: copy.settings.values.cipherSuitesCount(
                                        settings.policy.cipherSuites.length
                                    ),
                                },
                                {
                                    label: copy.settings.labels.hsts,
                                    value: settings.policy.hsts.enabled
                                        ? copy.settings.values.on
                                        : copy.settings.values.off,
                                },
                                {
                                    label: copy.settings.labels.hstsMaxAge,
                                    value: copy.settings.values.seconds(
                                        settings.policy.hsts.maxAgeSeconds
                                    ),
                                },
                                {
                                    label: copy.settings.labels
                                        .hstsIncludeSubdomains,
                                    value: settings.policy.hsts
                                        .includeSubdomains
                                        ? copy.settings.values.yes
                                        : copy.settings.values.no,
                                },
                                {
                                    label: copy.settings.labels.hstsPreload,
                                    value: settings.policy.hsts.preload
                                        ? copy.settings.values.yes
                                        : copy.settings.values.no,
                                },
                                {
                                    label: copy.settings.labels.httpsRedirect,
                                    value: settings.policy.httpsRedirect
                                        ? copy.settings.values.on
                                        : copy.settings.values.off,
                                },
                                {
                                    label: copy.settings.labels.updatedAt,
                                    value: <Time value={settings.updatedAt} />,
                                },
                                {
                                    label: copy.settings.labels.updatedBy,
                                    value: settings.updatedBy,
                                },
                                {
                                    label: copy.settings.labels.acmeAccountUrl,
                                    value: settings.acmeAccountUrl,
                                    hidden: settings.acmeAccountUrl === null,
                                },
                            ]}
                        />
                    )}
                    {applied === null ? null : (
                        <InlineAlert title={copy.settings.appliedTitle}>
                            {applied.written
                                ? copy.settings.appliedWritten(
                                      applied.certificateCount
                                  )
                                : copy.settings.appliedNoFiles(applied.detail)}
                        </InlineAlert>
                    )}
                </div>
            </Panel>
            {editing && settings !== null ? (
                <EditTlsSettingsSheet
                    settings={settings}
                    providers={providers.data?.providers ?? []}
                    onClose={() => {
                        setEditing(false)
                    }}
                    onApplied={(result) => {
                        setApplied(result)
                    }}
                />
            ) : null}
        </>
    )
}
