'use client'

import { usePathname } from 'next/navigation'
import { useState, type ReactNode } from 'react'

import {
    Breadcrumbs,
    Button,
    InlineAlert,
    Missing,
    PageFrame,
    PageHeader,
    ReadError,
    SectionTabs,
    SkeletonCard,
    StatusBadge,
} from '@deployer/ui/dashboard'

import { useAccessCapabilities } from '@/domains/access/hooks'
import {
    ProviderSettingsSheet,
    RemoveProviderDialog,
    ReplaceTokenSheet,
} from '@/domains/network/components/dns-providers'
import {
    useNetworkDnsProviders,
    useVerifyDnsProvider,
} from '@/domains/network/hooks'
import { TokenLine } from '@/domains/network/provider/components/provider-card'
import {
    useCarriesPublicEdge,
    useProviderRouteId,
    useProviderUsage,
} from '@/domains/network/provider/hooks/use-provider-usage'
import {
    CAPABILITY_LABEL,
    capabilitiesOf,
    kindOf,
    providerHref,
    usable,
} from '@/domains/network/provider/models/provider-model'
import { providerMark } from '@/domains/network/core/words'
import { AppLink } from '@/lib/nav/app-link'
import { Network, NetworkProviders } from '@/routes'
import { usePush } from '@/routes/hooks'

type Dialog = 'token' | 'settings' | 'remove' | null

/**
 * One provider account: who it is, how it is doing, what you can do to it, and a tab for each thing
 * it can do (zones and records, tunnels). A tab appears only when the account has the capability.
 */
export default function ProviderLayout({ children }: { children: ReactNode }) {
    const caps = useAccessCapabilities()
    const canRead = !caps.known || caps.can('dns.provider:read')
    const canWrite = !caps.known || caps.can('dns.provider:write')
    const providerId = useProviderRouteId()
    const pathname = usePathname()
    const pushProviders = usePush(NetworkProviders)
    const query = useNetworkDnsProviders(canRead)
    const verify = useVerifyDnsProvider()
    const usage = useProviderUsage(providerId)
    const carriesEdge = useCarriesPublicEdge(providerId, canRead)
    const [dialog, setDialog] = useState<Dialog>(null)

    const crumbs = (name: string) => [
        { label: 'Network', href: Network() },
        { label: 'Providers', href: NetworkProviders() },
        { label: name },
    ]

    if (caps.known && !caps.can('dns.provider:read')) {
        return (
            <PageFrame>
                <Breadcrumbs
                    items={crumbs('Provider account')}
                    link={AppLink}
                />
                <InlineAlert title="Not available to your role">
                    Your role cannot read the provider accounts. Ask someone who
                    administers the platform if you need them.
                </InlineAlert>
            </PageFrame>
        )
    }

    if (query.data === undefined) {
        if (query.isError) {
            return (
                <PageFrame>
                    <Breadcrumbs
                        items={crumbs('Provider account')}
                        link={AppLink}
                    />
                    <ReadError
                        what="the provider account"
                        onRetry={() => void query.refetch()}
                    />
                </PageFrame>
            )
        }
        return (
            <PageFrame>
                <Breadcrumbs
                    items={crumbs('Provider account')}
                    link={AppLink}
                />
                <div role="status" aria-live="polite">
                    <span className="sr-only">
                        Loading the provider account
                    </span>
                    <SkeletonCard lines={3} />
                </div>
            </PageFrame>
        )
    }

    const provider = query.data.providers.find(
        (entry) => entry.id === providerId
    )
    if (provider === undefined) {
        return (
            <PageFrame>
                <Breadcrumbs
                    items={crumbs('Provider account')}
                    link={AppLink}
                />
                <Missing
                    what="provider account here"
                    hint={
                        query.data.notChecked.includes('dnsProviders')
                            ? 'The provider accounts could not be read, so this one cannot be shown. Try again in a moment.'
                            : 'It may have been removed, or the link may be from before it was connected.'
                    }
                    action={{
                        label: 'Back to the providers',
                        href: NetworkProviders(),
                    }}
                />
            </PageFrame>
        )
    }

    const kind = kindOf(provider)
    const mark = providerMark(provider.status)
    const capabilities = capabilitiesOf(provider)
    const canUse = usable(provider)

    return (
        <PageFrame>
            <PageHeader
                breadcrumbs={
                    <Breadcrumbs items={crumbs(provider.name)} link={AppLink} />
                }
                title={provider.name}
                meta={
                    <>
                        <span>{kind.label}</span>
                        <StatusBadge tone={mark.tone} word={mark.word} />
                        <TokenLine provider={provider} />
                    </>
                }
                actions={
                    canWrite ? (
                        <>
                            <Button
                                onClick={() => {
                                    setDialog('token')
                                }}
                            >
                                Replace the token
                            </Button>
                            <Button
                                onClick={() => {
                                    setDialog('settings')
                                }}
                            >
                                Edit
                            </Button>
                            <Button
                                variant="danger"
                                onClick={() => {
                                    setDialog('remove')
                                }}
                            >
                                Remove
                            </Button>
                        </>
                    ) : undefined
                }
            />

            {canWrite ? null : (
                <InlineAlert title="Read only">
                    Your role can view this account but not change it.
                </InlineAlert>
            )}

            {canUse ? null : (
                <InlineAlert
                    tone="warn"
                    title={
                        provider.isActive
                            ? 'This account cannot be used right now'
                            : 'This account is switched off'
                    }
                    {...(provider.isActive && provider.tokenState !== 'rejected'
                        ? {
                              action: (
                                  <Button
                                      loading={verify.pending}
                                      onClick={() => {
                                          verify.mutate({ id: provider.id })
                                      }}
                                  >
                                      Verify now
                                  </Button>
                              ),
                          }
                        : {})}
                >
                    {provider.isActive
                        ? (provider.error ??
                          (provider.tokenState === 'rejected'
                              ? 'The provider rejected the token. Replace it to bring the account back.'
                              : 'The last check did not succeed. Verify the token to check again.'))
                        : 'Nothing is written through it until it is switched on again. Use Edit to switch it on, or Overview to see what it affects.'}
                </InlineAlert>
            )}

            <SectionTabs
                label="Provider account"
                current={pathname}
                link={AppLink}
                items={[
                    {
                        href: providerHref(provider.id),
                        label: 'Overview',
                        exact: true,
                    },
                    ...capabilities.map((capability) => ({
                        href: providerHref(provider.id, capability),
                        label: CAPABILITY_LABEL[capability],
                    })),
                ]}
            />

            {children}

            {dialog === 'token' ? (
                <ReplaceTokenSheet
                    provider={provider}
                    onClose={() => {
                        setDialog(null)
                    }}
                />
            ) : null}
            {dialog === 'settings' ? (
                <ProviderSettingsSheet
                    provider={provider}
                    onClose={() => {
                        setDialog(null)
                    }}
                />
            ) : null}
            <RemoveProviderDialog
                provider={provider}
                usage={usage}
                carriesEdge={carriesEdge}
                open={dialog === 'remove'}
                onOpenChange={(open) => {
                    if (!open) setDialog(null)
                }}
                onRemoved={() => {
                    pushProviders({})
                }}
            />
        </PageFrame>
    )
}
