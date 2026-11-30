'use client'

import { useState } from 'react'

import {
    useAccessCapabilities,
    useApiKeys,
    useRevokeKey,
} from '@/domains/access/hooks'
import { ActorLabel } from '@/domains/access-extras/actor-label'
import {
    recordKeyScopes,
    useKeyOverlay,
    useKeyUsage,
    useRotateKey,
} from '@/domains/access-extras/hooks'
import {
    daysUntil,
    EXPIRING_SOON_DAYS,
    expiringSoon,
    scopeSummary,
} from '@/domains/access-extras/model'
import { PreviewBadge } from '@/mocks/preview-note'

import {
    Badge,
    Banner,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    KeyValueList,
    NotChecked,
    ReadError,
    Sheet,
    SheetClose,
    SheetContent,
    Sparkline,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { CreateKeySheet } from '../_components/create-key-sheet'
import { SecretDialog } from '../_components/secret-dialog'

import type { AccessApiKey } from '@deployer/bff-contracts'

const STATE: Record<
    AccessApiKey['state'],
    { tone: 'live' | 'fault' | 'idle'; word: string }
> = {
    active: { tone: 'live', word: 'Active' },
    expired: { tone: 'idle', word: 'Expired' },
    disabled: { tone: 'idle', word: 'Disabled' },
}

function usageLabel(name: string, values: readonly number[]): string {
    const total = values.reduce((sum, value) => sum + value, 0)
    return `Requests per day for ${name}, last 14 days, ${String(total)} in all`
}

/** The 14 day usage shape of one key. Sample data: the service does not record usage yet. */
function UsageSparkline({ apiKey }: { apiKey: AccessApiKey }) {
    const values = useKeyUsage(apiKey.id, apiKey.lastUsedAt)
    return (
        <Sparkline
            values={values}
            label={usageLabel(apiKey.name, values)}
            width={96}
            height={24}
            tone="idle"
        />
    )
}

function expiryWords(days: number | null): string {
    if (days === null) return 'No expiry'
    if (days < 0) return 'Expired'
    if (days === 0) return 'Expires today'
    return days === 1 ? 'Expires tomorrow' : `Expires in ${String(days)} days`
}

export default function ApiKeysPage() {
    const query = useApiKeys()
    const caps = useAccessCapabilities()
    const overlay = useKeyOverlay()
    const data = query.data
    const [creating, setCreating] = useState(false)
    const [secret, setSecret] = useState<{
        key: string
        name: string
        kind: 'created' | 'rotated'
    } | null>(null)
    const [target, setTarget] = useState<AccessApiKey | null>(null)
    const [rotating, setRotating] = useState<AccessApiKey | null>(null)
    const [details, setDetails] = useState<AccessApiKey | null>(null)

    const revoke = useRevokeKey(() => setTarget(null))
    const rotate = useRotateKey((value, name) => {
        setRotating(null)
        setSecret({ key: value, name, kind: 'rotated' })
    })

    const now = new Date()
    const items = data?.items ?? []
    const soon = expiringSoon(items, now)
    const firstSoon = soon[0]
    const rotatedAt = details === null ? null : (overlay[details.id]?.rotatedAt ?? null)

    const createButton = (
        <Button variant="primary" onClick={() => setCreating(true)}>
            Create an API key
        </Button>
    )

    return (
        <>
            {data && data.notChecked.length > 0 ? (
                <NotChecked
                    sources={data.notChecked}
                    onRetry={() => void query.refetch()}
                >
                    Role names show as their stored slug, and no role can be offered for a
                    new key, until the role list can be read.
                </NotChecked>
            ) : null}
            {firstSoon !== undefined ? (
                <Banner
                    tone="warn"
                    action={
                        <Button size="sm" onClick={() => setRotating(firstSoon)}>
                            {`Rotate ${firstSoon.name}`}
                        </Button>
                    }
                >
                    {soon.length === 1
                        ? `The key ${firstSoon.name} stops working within ${String(EXPIRING_SOON_DAYS)} days.`
                        : `${String(soon.length)} keys stop working within ${String(EXPIRING_SOON_DAYS)} days: ${soon
                              .map((key) => key.name)
                              .join(', ')}.`}{' '}
                    Rotate them before then so nothing that uses them fails.
                </Banner>
            ) : null}
            <DataTable
                caption="Your API keys"
                rows={items}
                getRowId={(row) => row.id}
                minWidth={880}
                columns={[
                    {
                        id: 'name',
                        header: 'Name',
                        primary: true,
                        cell: (row) => (
                            <button
                                type="button"
                                className="text-left hover:underline"
                                onClick={() => setDetails(row)}
                            >
                                {row.name}
                            </button>
                        ),
                    },
                    {
                        id: 'prefix',
                        header: 'Starts with',
                        hideBelow: 'lg',
                        cell: (row) => (
                            <span className="font-mono text-xs">{row.prefix ?? '—'}</span>
                        ),
                    },
                    { id: 'role', header: 'Role ceiling', cell: (row) => row.roleLabel },
                    {
                        id: 'scopes',
                        header: 'Can do',
                        hideBelow: 'md',
                        cell: (row) => {
                            const chosen = overlay[row.id]?.scopes ?? []
                            return (
                                <span className="flex flex-col">
                                    <span>
                                        {row.permissions.length === 0
                                            ? 'Nothing'
                                            : `${String(row.permissions.length)} ${row.permissions.length === 1 ? 'capability' : 'capabilities'}`}
                                    </span>
                                    {chosen.length > 0 ? (
                                        <span className="text-muted-foreground text-xs">
                                            {scopeSummary(chosen)} (preview)
                                        </span>
                                    ) : null}
                                </span>
                            )
                        },
                    },
                    {
                        id: 'state',
                        header: 'State',
                        cell: (row) => (
                            <StatusMark
                                tone={STATE[row.state].tone}
                                word={STATE[row.state].word}
                            />
                        ),
                    },
                    {
                        id: 'usage',
                        header: 'Use, 14 days',
                        hideBelow: 'lg',
                        cell: (row) => <UsageSparkline apiKey={row} />,
                    },
                    {
                        id: 'used',
                        header: 'Last used',
                        align: 'end',
                        hideBelow: 'md',
                        cell: (row) =>
                            row.lastUsedAt === null ? 'Never' : <Time value={row.lastUsedAt} />,
                    },
                    {
                        id: 'expires',
                        header: 'Expires',
                        align: 'end',
                        cell: (row) => {
                            if (row.expiresAt === null) return 'Never'
                            const days = daysUntil(row.expiresAt, now)
                            const warn =
                                row.state === 'active' &&
                                days !== null &&
                                days >= 0 &&
                                days <= EXPIRING_SOON_DAYS
                            return (
                                <span className="flex flex-wrap items-center justify-end gap-2">
                                    {warn ? <Badge>Expiring soon</Badge> : null}
                                    <Time value={row.expiresAt} />
                                </span>
                            )
                        },
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-muted-foreground">
                            These are your own keys. A key acts as you, limited to its role.
                        </p>
                        {createButton}
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError
                            what="your API keys"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No API keys yet"
                        hint="Create a key for a script or a CI job. It is limited to a role below yours and expires on its own."
                        action={createButton}
                    />
                }
                rowActions={(row) => [
                    { label: 'View details', onSelect: () => setDetails(row) },
                    {
                        label: 'Rotate API key',
                        disabled: row.state !== 'active',
                        onSelect: () => setRotating(row),
                    },
                    {
                        label: 'Revoke API key',
                        tone: 'danger',
                        separatorBefore: true,
                        onSelect: () => setTarget(row),
                    },
                ]}
                rowActionsLabel={(row) => `Actions for the key ${row.name}`}
            />

            {creating ? (
                <CreateKeySheet
                    roles={data?.grantableRoles ?? []}
                    maxExpiryDays={data?.maxExpiryDays ?? 365}
                    onClose={() => setCreating(false)}
                    onMinted={(key, apiKey, scopes) => {
                        recordKeyScopes(apiKey.id, scopes)
                        setSecret({ key, name: apiKey.name, kind: 'created' })
                    }}
                />
            ) : null}

            <Sheet
                open={details !== null}
                onOpenChange={(next) => {
                    if (!next) setDetails(null)
                }}
            >
                <SheetContent
                    title={details === null ? 'API key' : details.name}
                    description="What the key can do, who made it and how it has been used."
                    size="lg"
                    footer={
                        <>
                            <SheetClose asChild>
                                <Button>Close</Button>
                            </SheetClose>
                            {details !== null && details.state === 'active' ? (
                                <Button
                                    variant="secondary"
                                    onClick={() => {
                                        setRotating(details)
                                        setDetails(null)
                                    }}
                                >
                                    Rotate API key
                                </Button>
                            ) : null}
                        </>
                    }
                >
                    {details === null ? null : (
                        <div className="space-y-6">
                            <KeyValueList
                                items={[
                                    { label: 'Starts with', value: details.prefix ?? undefined, mono: true },
                                    { label: 'Role ceiling', value: details.roleLabel },
                                    {
                                        label: 'State',
                                        value: (
                                            <StatusMark
                                                tone={STATE[details.state].tone}
                                                word={STATE[details.state].word}
                                            />
                                        ),
                                    },
                                    {
                                        label: 'Created',
                                        value: <Time value={details.createdAt} mode="absolute" />,
                                    },
                                    {
                                        label: 'Created by',
                                        value:
                                            caps.viewer === undefined ? undefined : (
                                                <span className="flex items-center gap-2">
                                                    <ActorLabel
                                                        actor={{
                                                            kind: 'user',
                                                            id: caps.viewer.userId,
                                                            label: 'You',
                                                        }}
                                                    />
                                                    <Badge>You</Badge>
                                                </span>
                                            ),
                                    },
                                    {
                                        label: 'Last used',
                                        value:
                                            details.lastUsedAt === null ? (
                                                'Never'
                                            ) : (
                                                <Time value={details.lastUsedAt} mode="absolute" />
                                            ),
                                    },
                                    {
                                        label: 'Expires',
                                        value:
                                            details.expiresAt === null ? (
                                                'Never'
                                            ) : (
                                                <span>
                                                    <Time value={details.expiresAt} mode="absolute" />
                                                    {` (${expiryWords(daysUntil(details.expiresAt, now)).toLowerCase()})`}
                                                </span>
                                            ),
                                    },
                                    {
                                        label: 'Last rotated',
                                        value:
                                            rotatedAt === null ? undefined : (
                                                <Time value={rotatedAt} />
                                            ),
                                    },
                                ]}
                            />
                            <section className="space-y-2" aria-labelledby="key-capabilities">
                                <h3 id="key-capabilities" className="font-medium">
                                    Capabilities from its role ({String(details.permissions.length)})
                                </h3>
                                {details.permissions.length === 0 ? (
                                    <p className="text-muted-foreground">
                                        The role grants nothing, so the key can sign in and do nothing.
                                    </p>
                                ) : (
                                    <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
                                        {details.permissions.map((permission) => (
                                            <li key={permission} className="font-mono text-xs">
                                                {permission}
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </section>
                            <section className="space-y-2" aria-labelledby="key-scopes">
                                <div className="flex items-center gap-2">
                                    <h3 id="key-scopes" className="font-medium">
                                        Scopes
                                    </h3>
                                    <PreviewBadge />
                                </div>
                                {(overlay[details.id]?.scopes ?? []).length === 0 ? (
                                    <p className="text-muted-foreground">
                                        No scopes were chosen for this key in this session. Until
                                        scopes ship, only its role limits it.
                                    </p>
                                ) : (
                                    <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
                                        {(overlay[details.id]?.scopes ?? []).map((scope) => (
                                            <li key={scope} className="font-mono text-xs">
                                                {scope}
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </section>
                            <section className="space-y-2" aria-labelledby="key-usage">
                                <div className="flex items-center gap-2">
                                    <h3 id="key-usage" className="font-medium">
                                        Use, last 14 days
                                    </h3>
                                    <PreviewBadge />
                                </div>
                                {details.lastUsedAt === null ? (
                                    <p className="text-muted-foreground">
                                        This key has never been used.
                                    </p>
                                ) : (
                                    <UsageSparkline apiKey={details} />
                                )}
                            </section>
                        </div>
                    )}
                </SheetContent>
            </Sheet>

            <SecretDialog
                open={secret !== null}
                onClose={() => setSecret(null)}
                title={secret?.kind === 'rotated' ? 'API key rotated' : 'API key created'}
                description={
                    secret?.kind === 'rotated'
                        ? `Here is the new secret for ${secret.name}. Update whatever uses the old one.`
                        : `The key ${secret?.name ?? ''} is ready to use.`
                }
                label="API key"
                value={secret?.key ?? ''}
            />
            <ConfirmDialog
                open={rotating !== null}
                onOpenChange={(open) => {
                    if (!open) setRotating(null)
                }}
                title={`Rotate the API key ${rotating?.name ?? ''}?`}
                consequence="You get a new secret, shown once. Preview: rotation is not connected to the identity service yet, so the current key keeps working and nothing real changes."
                confirmLabel="Rotate API key"
                pending={rotate.pending}
                onConfirm={() =>
                    rotating === null
                        ? undefined
                        : rotate.mutateAsync({ id: rotating.id, name: rotating.name })
                }
            />
            <ConfirmDialog
                open={target !== null}
                onOpenChange={(open) => {
                    if (!open) setTarget(null)
                }}
                title={`Revoke the API key ${target?.name ?? ''}?`}
                consequence="The key stops working immediately. Anything using it fails until you give it a new key."
                confirmLabel="Revoke API key"
                pending={revoke.pending}
                onConfirm={() =>
                    target === null
                        ? undefined
                        : revoke.mutateAsync({ params: { id: target.id } })
                }
            />
        </>
    )
}
