'use client'

import { useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { EmptyState } from '@/components/dashboard'
import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import { ConfirmDestructive } from '@/components/forms'
import { dnsProviderEndpoints } from '@/domains/dns-providers/endpoints'
import {
    useCheckProviderState,
    useDeleteDNSProvider,
    useDNSProviders,
} from '@/domains/dns-providers/hooks'
import { useCan } from '@/lib/access/permissions'
import { notify } from '@/lib/notify'

import {
    AddProviderForm,
    ProviderSettingsForm,
    ReplaceTokenForm,
} from './provider-forms'
import { providerWord, type ProviderSummary } from './provider-summary'

/**
 * Providers — the token-backed accounts the reconciler and the edge write
 * through. Each card states what the last live check saw, and every recovery has
 * an exit that is not "delete the account": replace the token.
 *
 * Adding, renaming and removing are inline forms; removing is the only
 * destructive act and it is confirmed by name.
 */
export function ProvidersPanel() {
    const providers = useDNSProviders()
    const canWrite = useCan('dns.provider:write')
    const [adding, setAdding] = useState(false)

    if (providers.isPending) {
        return <DeferredLoading busy shape="cards" rows={2} />
    }
    if (providers.error !== null) {
        return (
            <PageError
                title="Could not read the DNS accounts"
                message={providers.error.message}
                onRetry={() => {
                    void providers.refetch()
                }}
            />
        )
    }

    const accounts = providers.data.providers

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h2 className="text-sm font-medium">Accounts</h2>
                    <p className="text-muted-foreground text-sm">
                        {String(accounts.length)} token-backed account
                        {accounts.length === 1 ? '' : 's'} · state is re-checked
                        live, never read from the database alone
                    </p>
                </div>
                <Button
                    size="sm"
                    variant="outline"
                    disabled={!canWrite || adding}
                    aria-describedby={
                        canWrite ? undefined : 'provider-write-denied'
                    }
                    onClick={() => {
                        setAdding(true)
                    }}
                >
                    <Plus className="mr-1.5 size-4" aria-hidden />
                    Add provider
                </Button>
            </div>

            {canWrite ? null : (
                <p
                    id="provider-write-denied"
                    className="text-muted-foreground text-sm"
                >
                    Viewing only — adding, rotating or removing an account needs
                    the dns.provider:write capability.
                </p>
            )}

            {adding ? (
                <AddProviderForm
                    onClose={() => {
                        setAdding(false)
                    }}
                />
            ) : null}

            {accounts.length === 0 ? (
                <EmptyState
                    title="No DNS provider"
                    reason="Add a provider token so the console can read a zone, write the records the lanes need, and drive an edge."
                    action={{
                        label: 'Add a provider',
                        can: canWrite,
                        onClick: () => {
                            setAdding(true)
                        },
                    }}
                />
            ) : (
                <ul className="grid gap-3 lg:grid-cols-2">
                    {accounts.map((account) => (
                        <li key={account.id}>
                            <ProviderCard
                                provider={account}
                                canWrite={canWrite}
                            />
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}

function ProviderCard({
    provider,
    canWrite,
}: {
    provider: ProviderSummary & {
        features: { dnsManagement: boolean; tunnelManagement: boolean }
    }
    canWrite: boolean
}) {
    const check = useCheckProviderState()
    const queryClient = useQueryClient()
    const [mode, setMode] = useState<'token' | 'settings' | null>(null)

    const state = provider.state
    const tokenValid = state?.tokenValid ?? null

    return (
        <div className="border-border/60 space-y-3 rounded-xl border p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                    <p className="truncate font-medium">{provider.name}</p>
                    <p className="text-muted-foreground font-mono text-xs">
                        {provider.providerType}
                    </p>
                </div>
                <Status model="provider" value={providerWord(provider)} />
            </div>

            <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">Account</dt>
                    <dd className="font-mono text-xs break-all">
                        {state?.accountId ?? '—'}
                    </dd>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">Token</dt>
                    <dd>
                        {tokenValid === null
                            ? 'not checked'
                            : tokenValid
                              ? 'accepted'
                              : 'rejected'}
                    </dd>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">Checked</dt>
                    <dd>
                        {state?.checkedAt ? (
                            <Time iso={state.checkedAt} />
                        ) : (
                            '—'
                        )}
                    </dd>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">Writes</dt>
                    <dd>
                        {provider.features.dnsManagement
                            ? 'DNS records'
                            : 'none'}
                        {provider.features.tunnelManagement ? ' · tunnels' : ''}
                    </dd>
                </div>
            </dl>

            {state?.error ? (
                <p className="text-destructive text-sm">{state.error}</p>
            ) : null}

            {check.error !== null ? (
                <p className="text-destructive text-sm">
                    The check could not run — {check.error.message}
                </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
                <Button
                    size="sm"
                    variant="outline"
                    disabled={check.isPending}
                    onClick={() => {
                        check.mutate(
                            { params: { id: provider.id } },
                            {
                                onSuccess: () => {
                                    void queryClient.invalidateQueries({
                                        queryKey:
                                            dnsProviderEndpoints.list.queryKey({
                                                input: {},
                                            }),
                                    })
                                },
                            }
                        )
                    }}
                >
                    {check.isPending ? 'Verifying…' : 'Verify'}
                </Button>
                {canWrite ? (
                    <>
                        <Button
                            size="sm"
                            variant="ghost"
                            aria-expanded={mode === 'token'}
                            onClick={() => {
                                setMode((current) =>
                                    current === 'token' ? null : 'token'
                                )
                            }}
                        >
                            Replace token
                        </Button>
                        <Button
                            size="sm"
                            variant="ghost"
                            aria-expanded={mode === 'settings'}
                            onClick={() => {
                                setMode((current) =>
                                    current === 'settings' ? null : 'settings'
                                )
                            }}
                        >
                            Settings
                        </Button>
                        <RemoveProviderButton provider={provider} />
                    </>
                ) : null}
            </div>

            {mode === 'token' ? (
                <ReplaceTokenForm
                    provider={provider}
                    onClose={() => {
                        setMode(null)
                    }}
                />
            ) : null}
            {mode === 'settings' ? (
                <ProviderSettingsForm
                    provider={provider}
                    onClose={() => {
                        setMode(null)
                    }}
                />
            ) : null}
        </div>
    )
}

function RemoveProviderButton({ provider }: { provider: ProviderSummary }) {
    const remove = useDeleteDNSProvider()
    const [open, setOpen] = useState(false)

    return (
        <>
            <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                    setOpen(true)
                }}
            >
                Remove…
            </Button>
            <ConfirmDestructive
                level="typed"
                typedValue={provider.name}
                open={open}
                onOpenChange={setOpen}
                title={`Remove the DNS provider ${provider.name}`}
                objectName={provider.name}
                confirmLabel="Remove provider"
                consequence={
                    <span>
                        the stored token is deleted. The console can no longer
                        read or write this provider&apos;s zones, and any edge
                        or reconcile step that depends on it stops working. The
                        records already written stay at the provider.
                    </span>
                }
                pending={remove.isPending}
                onConfirm={async () => {
                    await remove.mutateAsync({ params: { id: provider.id } })
                    notify.done(
                        `Removed ${provider.name}`,
                        'The stored token was deleted; records already at the provider stay.'
                    )
                }}
            />
        </>
    )
}
