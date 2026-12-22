'use client'

import { useState } from 'react'

import type { AccessApiKey } from '@deployer/bff-contracts'
import {
    Badge,
    Banner,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    FormSheet,
    KeyValueList,
    NotChecked,
    ReadError,
    Sheet,
    SheetClose,
    SheetContent,
    StatusMark,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import {
    useAccessCapabilities,
    useApiKeys,
    useRenameKey,
    useRevokeKey,
    useRotateKey,
} from '@/domains/access/hooks'
import {
    scopeIdLabel,
    buildRotateKeyPayload,
} from '@/domains/access/models/key-model'
import { ListWindowFooter } from '@/domains/access/components/list-window-footer'
import { KEY_COPY } from '@/domains/access/models/key-copy'
import {
    LIST_WINDOW_SIZE,
    listWindow,
} from '@/domains/access/models/list-window'
import { ActorLabel } from '@/domains/access-extras/actor-label'
import {
    daysUntil,
    EXPIRING_SOON_DAYS,
    expiringSoon,
} from '@/domains/access-extras/model'

import { CreateKeySheet } from '../_components/create-key-sheet'
import { SecretDialog } from '../_components/secret-dialog'
import { StepUpNotice } from '../_components/step-up'

const STATE: Record<
    AccessApiKey['state'],
    { tone: 'live' | 'fault' | 'idle'; word: string }
> = {
    active: { tone: 'live', word: 'Active' },
    expired: { tone: 'idle', word: 'Expired' },
    disabled: { tone: 'idle', word: 'Disabled' },
}

function expiryWords(days: number | null): string {
    if (days === null) return 'No expiry'
    if (days < 0) return 'Expired'
    if (days === 0) return 'Expires today'
    return days === 1 ? 'Expires tomorrow' : `Expires in ${String(days)} days`
}

/** Where the credential belongs, as a short table label. */
function scopeWords(key: AccessApiKey): string {
    if (key.scope.type === 'platform') return 'Whole account'
    const project =
        key.scope.projectName ?? scopeIdLabel('project', key.scope.projectId)
    if (key.scope.type === 'project') return project
    const environment =
        key.scope.environmentName ??
        scopeIdLabel('environment', key.scope.environmentId)
    return `${environment} · ${project}`
}

/** A key can be rotated only while it is live and has no successor. */
function canRotate(key: AccessApiKey): boolean {
    return key.state === 'active' && key.rotatedToId === null
}

/** Rename one key. The secret, role and lifetime are untouched. */
function RenameKeySheet({
    target,
    onClose,
}: {
    target: AccessApiKey
    onClose: () => void
}) {
    const [name, setName] = useState(target.name)
    const rename = useRenameKey(() => {
        onClose()
    })
    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Rename ${target.name}`}
            description="A name for people reading the key list and the audit log. It does not change what the key can do."
            submitLabel="Rename key"
            pending={rename.pending}
            submitDisabled={name.trim() === ''}
            error={rename.error ? errorMessage(rename.error) : undefined}
            onSubmit={(event) => {
                event.preventDefault()
                if (name.trim() === '') return
                rename.mutate({
                    params: { id: target.id },
                    body: { name: name.trim() },
                })
            }}
        >
            <Field label="Name" required>
                <TextInput
                    value={name}
                    maxLength={80}
                    autoComplete="off"
                    onChange={(event) => {
                        setName(event.target.value)
                    }}
                />
            </Field>
        </FormSheet>
    )
}

/** Rotate one key: mint a replacement and optionally override its IP allowlist. */
function RotateKeySheet({
    target,
    onClose,
    onRotated,
}: {
    target: AccessApiKey
    onClose: () => void
    onRotated: (key: string, apiKey: AccessApiKey) => void
}) {
    const [allowlistText, setAllowlistText] = useState(
        target.ipAllowlist.join(', ')
    )
    const rotate = useRotateKey((key, apiKey) => {
        onRotated(key, apiKey)
    })
    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={KEY_COPY.rotateTitle(target.name)}
            description={KEY_COPY.rotateDescription}
            submitLabel={KEY_COPY.rotateSubmit}
            pending={rotate.pending}
            error={rotate.error ? errorMessage(rotate.error) : undefined}
            onSubmit={(event) => {
                event.preventDefault()
                rotate.mutate({
                    params: { id: target.id },
                    body: buildRotateKeyPayload({
                        allowlistInput: allowlistText,
                        overlapHours: 24,
                    }),
                })
            }}
        >
            <div className="space-y-4">
                <Field
                    label={KEY_COPY.allowlistLabel}
                    optional
                    hint={KEY_COPY.rotateAllowlistHint}
                >
                    <TextInput
                        value={allowlistText}
                        onChange={(event) => {
                            setAllowlistText(event.target.value)
                        }}
                        mono
                        autoComplete="off"
                        placeholder={KEY_COPY.allowlistPlaceholder}
                    />
                </Field>
                <p className="text-muted-foreground text-sm">
                    {KEY_COPY.rotateOverlapNote}
                </p>
            </div>
        </FormSheet>
    )
}

export default function ApiKeysPage() {
    const query = useApiKeys()
    const caps = useAccessCapabilities()
    const data = query.data
    const [creating, setCreating] = useState(false)
    const [secret, setSecret] = useState<{
        key: string
        name: string
    } | null>(null)
    const [target, setTarget] = useState<AccessApiKey | null>(null)
    const [details, setDetails] = useState<AccessApiKey | null>(null)
    const [renaming, setRenaming] = useState<AccessApiKey | null>(null)
    const [rotating, setRotating] = useState<AccessApiKey | null>(null)
    const [secretRotated, setSecretRotated] = useState(false)
    const [limit, setLimit] = useState(LIST_WINDOW_SIZE)

    const revoke = useRevokeKey(() => {
        setTarget(null)
    })

    const now = new Date()
    const items = data?.items ?? []
    const view = listWindow(items, limit)
    const soon = expiringSoon(items, now).filter(
        (key) => key.rotatedToId === null
    )
    const firstSoon = soon[0]

    const createButton = (
        <Button
            variant="primary"
            onClick={() => {
                setCreating(true)
            }}
        >
            Create an API key
        </Button>
    )

    return (
        <>
            <StepUpNotice quiet />
            {data && data.notChecked.length > 0 ? (
                <NotChecked
                    sources={data.notChecked}
                    onRetry={() => void query.refetch()}
                >
                    Role names show as their stored slug, scope names may show
                    only an id, and no role can be offered for a new key, until
                    the related lists can be read.
                </NotChecked>
            ) : null}
            {firstSoon !== undefined ? (
                <Banner
                    tone="warn"
                    action={
                        <Button
                            size="sm"
                            onClick={() => {
                                setRotating(firstSoon)
                            }}
                        >
                            {`Rotate ${firstSoon.name}`}
                        </Button>
                    }
                >
                    {soon.length === 1
                        ? `The key ${firstSoon.name} stops working within ${String(EXPIRING_SOON_DAYS)} days.`
                        : `${String(soon.length)} keys stop working within ${String(EXPIRING_SOON_DAYS)} days: ${soon
                              .map((key) => key.name)
                              .join(', ')}.`}{' '}
                    Rotate it to create a replacement; the old key keeps working
                    until the overlap ends, so nothing that uses it fails.
                </Banner>
            ) : null}
            <DataTable
                caption="Your API keys"
                rows={view.rows}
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
                                onClick={() => {
                                    setDetails(row)
                                }}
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
                            <span className="font-mono text-xs">
                                {row.prefix ?? '—'}
                            </span>
                        ),
                    },
                    {
                        id: 'role',
                        header: 'Role ceiling',
                        cell: (row) => row.roleLabel,
                    },
                    {
                        id: 'scope',
                        header: 'Scope',
                        hideBelow: 'lg',
                        cell: (row) => scopeWords(row),
                    },
                    {
                        id: 'capabilities',
                        header: 'Capabilities',
                        hideBelow: 'md',
                        cell: (row) =>
                            row.permissions.length === 0
                                ? 'Nothing'
                                : `${String(row.permissions.length)} ${row.permissions.length === 1 ? 'capability' : 'capabilities'}`,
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
                        id: 'used',
                        header: 'Last used',
                        align: 'end',
                        hideBelow: 'md',
                        cell: (row) =>
                            row.lastUsedAt === null ? (
                                'Never'
                            ) : (
                                <Time value={row.lastUsedAt} />
                            ),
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
                            These are your own keys. A key acts as you, limited
                            to its role.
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
                    {
                        label: 'View details',
                        onSelect: () => {
                            setDetails(row)
                        },
                    },
                    {
                        label: 'Rename API key',
                        onSelect: () => {
                            setRenaming(row)
                        },
                    },
                    ...(canRotate(row)
                        ? [
                              {
                                  label: 'Rotate API key',
                                  onSelect: () => {
                                      setRotating(row)
                                  },
                              },
                          ]
                        : []),
                    {
                        label: 'Revoke API key',
                        tone: 'danger' as const,
                        separatorBefore: true,
                        disabled: row.state === 'disabled',
                        onSelect: () => {
                            setTarget(row)
                        },
                    },
                ]}
                rowActionsLabel={(row) => `Actions for the key ${row.name}`}
                footer={
                    view.total > LIST_WINDOW_SIZE ? (
                        <ListWindowFooter
                            view={view}
                            noun="key"
                            onShowMore={() => {
                                setLimit(view.nextLimit)
                            }}
                        />
                    ) : undefined
                }
            />

            {creating ? (
                <CreateKeySheet
                    roles={data?.grantableRoles ?? []}
                    maxExpiryDays={data?.maxExpiryDays ?? 365}
                    onClose={() => {
                        setCreating(false)
                    }}
                    onMinted={(key, apiKey) => {
                        setSecret({ key, name: apiKey.name })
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
                    description="What the key can do, who made it and when it was last used."
                    size="lg"
                    footer={
                        <>
                            <SheetClose asChild>
                                <Button>Close</Button>
                            </SheetClose>
                            {details !== null ? (
                                <>
                                    <Button
                                        onClick={() => {
                                            setRenaming(details)
                                        }}
                                    >
                                        Rename
                                    </Button>
                                    {canRotate(details) ? (
                                        <Button
                                            onClick={() => {
                                                setRotating(details)
                                            }}
                                        >
                                            Rotate
                                        </Button>
                                    ) : null}
                                </>
                            ) : null}
                            {details !== null &&
                            details.state !== 'disabled' ? (
                                <Button
                                    variant="danger"
                                    onClick={() => {
                                        setTarget(details)
                                        setDetails(null)
                                    }}
                                >
                                    Revoke API key
                                </Button>
                            ) : null}
                        </>
                    }
                >
                    {details === null ? null : (
                        <div className="space-y-6">
                            <KeyValueList
                                items={[
                                    {
                                        label: 'Starts with',
                                        value: details.prefix ?? undefined,
                                        mono: true,
                                    },
                                    {
                                        label: 'Role ceiling',
                                        value: details.roleLabel,
                                    },
                                    {
                                        label: 'Scope',
                                        value: scopeWords(details),
                                    },
                                    {
                                        label: KEY_COPY.allowlistDetailLabel,
                                        value:
                                            details.ipAllowlist.length === 0
                                                ? KEY_COPY.allowlistNone
                                                : details.ipAllowlist.join(
                                                      ', '
                                                  ),
                                        mono: details.ipAllowlist.length > 0,
                                    },
                                    {
                                        label: 'Replaces',
                                        value:
                                            details.rotatedFromId === null
                                                ? 'Nothing'
                                                : `Key ${details.rotatedFromId.slice(0, 8)}`,
                                    },
                                    {
                                        label: 'Replaced by',
                                        value:
                                            details.rotatedToId === null
                                                ? 'Not rotated'
                                                : `Key ${details.rotatedToId.slice(0, 8)}`,
                                    },
                                    {
                                        label: 'Rotation ends',
                                        value:
                                            details.rotationEndsAt === null ? (
                                                '—'
                                            ) : (
                                                <Time
                                                    value={
                                                        details.rotationEndsAt
                                                    }
                                                    mode="absolute"
                                                />
                                            ),
                                    },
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
                                        label: 'Revoked',
                                        value:
                                            details.revokedAt === null ? (
                                                'Not revoked'
                                            ) : (
                                                <Time
                                                    value={details.revokedAt}
                                                    mode="absolute"
                                                />
                                            ),
                                    },
                                    {
                                        label: 'Created',
                                        value: (
                                            <Time
                                                value={details.createdAt}
                                                mode="absolute"
                                            />
                                        ),
                                    },
                                    {
                                        label: 'Created by',
                                        value:
                                            caps.viewer ===
                                            undefined ? undefined : (
                                                <span className="flex items-center gap-2">
                                                    <ActorLabel
                                                        actor={{
                                                            kind: 'user',
                                                            id: caps.viewer
                                                                .userId,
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
                                                <Time
                                                    value={details.lastUsedAt}
                                                    mode="absolute"
                                                />
                                            ),
                                    },
                                    {
                                        label: 'Expires',
                                        value:
                                            details.expiresAt === null ? (
                                                'Never'
                                            ) : (
                                                <span>
                                                    <Time
                                                        value={
                                                            details.expiresAt
                                                        }
                                                        mode="absolute"
                                                    />
                                                    {` (${expiryWords(daysUntil(details.expiresAt, now)).toLowerCase()})`}
                                                </span>
                                            ),
                                    },
                                ]}
                            />
                            <section
                                className="space-y-2"
                                aria-labelledby="key-capabilities"
                            >
                                <h3
                                    id="key-capabilities"
                                    className="font-medium"
                                >
                                    Capabilities from its role (
                                    {String(details.permissions.length)})
                                </h3>
                                {details.permissions.length === 0 ? (
                                    <p className="text-muted-foreground">
                                        The role grants nothing, so the key can
                                        sign in and do nothing.
                                    </p>
                                ) : (
                                    <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
                                        {details.permissions.map(
                                            (permission) => (
                                                <li
                                                    key={permission}
                                                    className="font-mono text-xs"
                                                >
                                                    {permission}
                                                </li>
                                            )
                                        )}
                                    </ul>
                                )}
                            </section>
                        </div>
                    )}
                </SheetContent>
            </Sheet>

            <SecretDialog
                open={secret !== null}
                onClose={() => {
                    setSecret(null)
                    setSecretRotated(false)
                }}
                title={secretRotated ? 'API key rotated' : 'API key created'}
                description={`The key ${secret?.name ?? ''} is ready to use.`}
                label="API key"
                value={secret?.key ?? ''}
            />
            {renaming !== null ? (
                <RenameKeySheet
                    target={renaming}
                    onClose={() => {
                        setRenaming(null)
                    }}
                />
            ) : null}
            {rotating !== null ? (
                <RotateKeySheet
                    target={rotating}
                    onClose={() => {
                        setRotating(null)
                    }}
                    onRotated={(key, apiKey) => {
                        setRotating(null)
                        setSecretRotated(true)
                        setSecret({ key, name: apiKey.name })
                    }}
                />
            ) : null}
            <ConfirmDialog
                open={target !== null}
                onOpenChange={(open) => {
                    if (!open) setTarget(null)
                }}
                title={`Revoke the API key ${target?.name ?? ''}?`}
                consequence="The key stops working immediately. Anything using it fails until you create a replacement key."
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
