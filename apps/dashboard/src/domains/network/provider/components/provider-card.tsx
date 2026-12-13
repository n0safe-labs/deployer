'use client'

import type {
    NetworkDnsProvider,
    NetworkTunnelAccount,
} from '@deployer/bff-contracts'
import { Badge, StatusMark, Time } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import {
    CAPABILITY_LABEL,
    capabilitiesOf,
    kindOf,
    providerHref,
} from '../models/provider-model'
import { providerMark } from '../../core/words'

import {
    tunnelSummary,
    usageLine,
    type ProviderUsage,
} from '../models/provider-usage'

/** The token's state in words, with when it was last checked. */
export function TokenLine({
    provider,
}: {
    provider: Pick<NetworkDnsProvider, 'tokenState' | 'checkedAt'>
}) {
    const word =
        provider.tokenState === 'accepted'
            ? 'Token accepted'
            : provider.tokenState === 'rejected'
              ? 'Token rejected'
              : 'Token not checked yet'
    return (
        <span>
            {word}
            {provider.checkedAt === null ? null : (
                <>
                    , checked <Time value={provider.checkedAt} />
                </>
            )}
        </span>
    )
}

/**
 * One account: what it is, how it is doing, what it can do, and the one line that tells whether the
 * platform leans on it. Every line is read from data the page already has; nothing is invented.
 */
export function ProviderCard({
    provider,
    tunnels,
    tunnelsState,
    carriesEdge,
    usage,
    attention = [],
}: {
    provider: NetworkDnsProvider
    /** The account's entry in the tunnel list, when the list was read and has one. */
    tunnels: NetworkTunnelAccount | undefined
    /** `read` when the tunnel list is on screen, `unread` when it could not be read, `loading` while it loads. */
    tunnelsState: 'read' | 'unread' | 'loading'
    carriesEdge: boolean | null
    /** Null until the tree is read. */
    usage: ProviderUsage | null
    /** What needs a look on this account, in words (see `attentionOf`). Empty when nothing does. */
    attention?: readonly string[]
}) {
    const kind = kindOf(provider)
    const mark = providerMark(provider.status)
    const capabilities = capabilitiesOf(provider)
    const tunnelLine =
        tunnelsState === 'loading'
            ? 'Reading the tunnels'
            : tunnelsState === 'unread'
              ? 'Tunnels not checked'
              : tunnels === undefined
                ? 'No tunnels'
                : (tunnelSummary(tunnels) ?? 'Tunnels not checked')

    return (
        <article className="bg-card border-border flex min-w-0 flex-col gap-3 rounded-lg border p-4">
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                <div className="min-w-0">
                    <p className="text-muted-foreground text-sm">
                        {kind.label}
                    </p>
                    <h2 className="font-display text-xl leading-[26px] font-semibold break-words">
                        <AppLink
                            href={providerHref(provider.id)}
                            className="hover:underline underline-offset-2 rounded-md"
                        >
                            {provider.name}
                        </AppLink>
                    </h2>
                </div>
                <StatusMark tone={mark.tone} word={mark.word} />
            </div>

            <p className="text-muted-foreground text-sm">
                <TokenLine provider={provider} />
            </p>
            {provider.error === null ? null : (
                <p className="text-fault text-sm">{provider.error}</p>
            )}
            {attention.length === 0 ? null : (
                <div className="text-sm">
                    <p className="font-medium">Needs attention</p>
                    <ul className="text-muted-foreground list-disc space-y-0.5 pl-5">
                        {attention.slice(0, 2).map((line) => (
                            <li key={line}>{line}</li>
                        ))}
                    </ul>
                    {attention.length > 2 ? (
                        <p className="text-muted-foreground mt-0.5">{`and ${String(attention.length - 2)} more on the account’s page`}</p>
                    ) : null}
                </div>
            )}

            <ul
                aria-label="What this account can do"
                className="flex flex-wrap gap-2"
            >
                {capabilities.length === 0 ? (
                    <li>
                        <Badge>Nothing switched on</Badge>
                    </li>
                ) : (
                    capabilities.map((capability) => (
                        <li key={capability}>
                            <Badge>{CAPABILITY_LABEL[capability]}</Badge>
                        </li>
                    ))
                )}
                {carriesEdge === true ? (
                    <li>
                        <Badge className="text-foreground">
                            Carries the public edge
                        </Badge>
                    </li>
                ) : null}
            </ul>

            <ul className="text-muted-foreground space-y-0.5 text-sm">
                {capabilities.includes('tunnels') ? (
                    <li>{tunnelLine}</li>
                ) : null}
                <li>
                    {usage === null
                        ? 'Groups that use it: not checked yet'
                        : usageLine(usage)}
                </li>
            </ul>
        </article>
    )
}
