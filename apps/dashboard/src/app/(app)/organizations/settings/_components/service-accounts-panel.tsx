'use client'

import { useState } from 'react'

import type {
    OrganizationServiceAccount,
    OrganizationServiceAccountIssuedToken,
    OrganizationServiceAccountToken,
} from '@deployer/bff-contracts/modules/organizations'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    FormSheet,
    Panel,
    ReadError,
    Select,
    TextInput,
    errorMessage,
    useFormState,
    type ActionMenuItem,
} from '@deployer/ui/dashboard'

import {
    useActiveOrganization,
    useCreateServiceAccount,
    useMintServiceAccountToken,
    useRevokeServiceAccount,
    useRevokeServiceAccountToken,
    useRotateServiceAccountToken,
    useServiceAccounts,
} from '@/domains/organizations/hooks'
import { SERVICE_ACCOUNTS_COPY as COPY } from '@/domains/organizations/models/service-accounts-copy'
import {
    buildCreateServiceAccountPayload,
    buildMintTokenPayload,
    buildRotateTokenPayload,
    canManageServiceAccounts,
    EMPTY_CREATE_SERVICE_ACCOUNT_FORM,
    EMPTY_MINT_TOKEN_FORM,
    EMPTY_ROTATE_TOKEN_FORM,
    isServiceAccountRole,
    SERVICE_ACCOUNT_ROLE_OPTIONS,
    serviceAccountExpiryLabel,
    serviceAccountState,
    serviceAccountStateLabel,
    serviceAccountTokenState,
    serviceAccountTokenStateLabel,
    tokenRevealSummary,
    validateCreateServiceAccountForm,
    validateMintTokenForm,
    validateRotateTokenForm,
    type TokenRevealSummary,
} from '@/domains/organizations/models/service-accounts-model'

function TokenRevealPanel({
    summary,
    onDismiss,
}: {
    summary: TokenRevealSummary
    onDismiss: () => void
}) {
    return (
        <Panel
            title={summary.title}
            description={summary.body}
            padded
            className="border-live/40"
        >
            <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-muted-foreground">
                        {summary.prefixLabel}
                    </span>
                    <code className="bg-muted rounded px-1.5 py-0.5 font-mono text-xs">
                        {summary.tokenPrefix}
                    </code>
                </div>
                <div className="space-y-1">
                    <p className="text-muted-foreground text-sm">
                        {summary.tokenLabel}
                    </p>
                    <code className="bg-muted block rounded p-3 font-mono text-xs break-all">
                        {summary.token}
                    </code>
                </div>
                <div className="flex justify-end">
                    <Button onClick={onDismiss}>{summary.dismissLabel}</Button>
                </div>
            </div>
        </Panel>
    )
}

function CreateServiceAccountSheet({
    organizationId,
    open,
    onClose,
}: {
    organizationId: string
    open: boolean
    onClose: () => void
}) {
    const form = useFormState({
        initial: { ...EMPTY_CREATE_SERVICE_ACCOUNT_FORM },
        validate: validateCreateServiceAccountForm,
    })
    const create = useCreateServiceAccount(() => {
        form.reset()
        onClose()
    })

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    onClose()
                }
            }}
            title={COPY.create.title}
            description={COPY.create.description}
            submitLabel={COPY.create.submit}
            pending={create.pending}
            onSubmit={form.submit((values) => {
                if (
                    Object.keys(validateCreateServiceAccountForm(values))
                        .length > 0
                ) {
                    return
                }
                create.mutate({
                    params: { organizationId },
                    body: buildCreateServiceAccountPayload(values),
                })
            })}
            error={create.error ? errorMessage(create.error) : undefined}
        >
            <Field
                label={COPY.create.nameLabel}
                required
                hint={COPY.create.nameHint}
                error={form.error('name')}
            >
                <TextInput
                    {...form.bind('name')}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                />
            </Field>
            <Field
                label={COPY.create.descriptionLabel}
                hint={COPY.create.descriptionHint}
                error={form.error('description')}
            >
                <TextInput
                    {...form.bind('description')}
                    placeholder={COPY.create.descriptionPlaceholder}
                    autoComplete="off"
                />
            </Field>
            <Field
                label={COPY.create.roleLabel}
                required
                hint={COPY.create.roleHint}
                error={form.error('role')}
            >
                <Select
                    value={form.values.role}
                    onValueChange={(value) => {
                        if (isServiceAccountRole(value)) {
                            form.set('role', value)
                        }
                    }}
                    options={SERVICE_ACCOUNT_ROLE_OPTIONS.map((option) => ({
                        value: option.value,
                        label: option.label,
                        description: option.description,
                    }))}
                />
            </Field>
            <Field
                label={COPY.create.expiryLabel}
                hint={COPY.create.expiryHint}
                error={form.error('expiresInDays')}
            >
                <TextInput
                    {...form.bind('expiresInDays')}
                    inputMode="numeric"
                    placeholder={COPY.create.expiryPlaceholder}
                    autoComplete="off"
                />
            </Field>
        </FormSheet>
    )
}

function MintTokenSheet({
    organizationId,
    account,
    open,
    onClose,
    onIssued,
}: {
    organizationId: string
    account: OrganizationServiceAccount
    open: boolean
    onClose: () => void
    onIssued: (summary: TokenRevealSummary) => void
}) {
    const form = useFormState({
        initial: { ...EMPTY_MINT_TOKEN_FORM },
        validate: validateMintTokenForm,
    })
    const mint = useMintServiceAccountToken(
        (issued: OrganizationServiceAccountIssuedToken) => {
            onIssued(tokenRevealSummary(issued))
            form.reset()
            onClose()
        }
    )

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    onClose()
                }
            }}
            title={COPY.mint.title}
            description={COPY.mint.description}
            submitLabel={COPY.mint.submit}
            pending={mint.pending}
            onSubmit={form.submit((values) => {
                if (Object.keys(validateMintTokenForm(values)).length > 0) {
                    return
                }
                mint.mutate({
                    params: { organizationId, accountId: account.id },
                    body: buildMintTokenPayload(values),
                })
            })}
            error={mint.error ? errorMessage(mint.error) : undefined}
        >
            <Field
                label={COPY.mint.nameLabel}
                hint={COPY.mint.nameHint}
                error={form.error('name')}
            >
                <TextInput
                    {...form.bind('name')}
                    placeholder={COPY.mint.namePlaceholder}
                    autoComplete="off"
                    spellCheck={false}
                />
            </Field>
            <Field
                label={COPY.mint.expiryLabel}
                hint={COPY.mint.expiryHint}
                error={form.error('expiresInDays')}
            >
                <TextInput
                    {...form.bind('expiresInDays')}
                    inputMode="numeric"
                    placeholder={COPY.mint.expiryPlaceholder}
                    autoComplete="off"
                />
            </Field>
        </FormSheet>
    )
}

function RotateTokenSheet({
    organizationId,
    accountId,
    token,
    open,
    onClose,
    onRotated,
}: {
    organizationId: string
    accountId: string
    token: OrganizationServiceAccountToken
    open: boolean
    onClose: () => void
    onRotated: (summary: TokenRevealSummary) => void
}) {
    const form = useFormState({
        initial: { ...EMPTY_ROTATE_TOKEN_FORM },
        validate: validateRotateTokenForm,
    })
    const rotate = useRotateServiceAccountToken((rotated) => {
        onRotated(tokenRevealSummary(rotated))
        form.reset()
        onClose()
    })

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    onClose()
                }
            }}
            title={COPY.rotate.title}
            description={COPY.rotate.description}
            submitLabel={COPY.rotate.submit}
            pending={rotate.pending}
            onSubmit={form.submit((values) => {
                if (Object.keys(validateRotateTokenForm(values)).length > 0) {
                    return
                }
                rotate.mutate({
                    params: {
                        organizationId,
                        accountId,
                        tokenId: token.id,
                    },
                    body: buildRotateTokenPayload(values),
                })
            })}
            error={rotate.error ? errorMessage(rotate.error) : undefined}
        >
            <Field
                label={COPY.rotate.overlapLabel}
                hint={COPY.rotate.overlapHint}
                error={form.error('overlapHours')}
            >
                <TextInput
                    {...form.bind('overlapHours')}
                    inputMode="numeric"
                    placeholder={COPY.rotate.overlapPlaceholder}
                    autoComplete="off"
                />
            </Field>
            <Field
                label={COPY.rotate.expiryLabel}
                hint={COPY.rotate.expiryHint}
                error={form.error('expiresInDays')}
            >
                <TextInput
                    {...form.bind('expiresInDays')}
                    inputMode="numeric"
                    placeholder={COPY.rotate.expiryPlaceholder}
                    autoComplete="off"
                />
            </Field>
        </FormSheet>
    )
}

function RevokeAccountDialog({
    organizationId,
    account,
    onClose,
}: {
    organizationId: string
    account: OrganizationServiceAccount
    onClose: () => void
}) {
    const revoke = useRevokeServiceAccount(onClose)
    return (
        <ConfirmDialog
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={COPY.revokeAccount.title}
            consequence={COPY.revokeAccount.consequence}
            confirmLabel={COPY.revokeAccount.confirm}
            confirmPhrase={account.name}
            pending={revoke.pending}
            onConfirm={() =>
                revoke.mutateAsync({
                    params: { organizationId, accountId: account.id },
                })
            }
        />
    )
}

function RevokeTokenDialog({
    organizationId,
    accountId,
    token,
    onClose,
}: {
    organizationId: string
    accountId: string
    token: OrganizationServiceAccountToken
    onClose: () => void
}) {
    const revoke = useRevokeServiceAccountToken(onClose)
    return (
        <ConfirmDialog
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={COPY.revokeToken.title}
            consequence={COPY.revokeToken.consequence}
            confirmLabel={COPY.revokeToken.confirm}
            pending={revoke.pending}
            onConfirm={() =>
                revoke.mutateAsync({
                    params: {
                        organizationId,
                        accountId,
                        tokenId: token.id,
                    },
                })
            }
        />
    )
}

function AccountsPanelBody() {
    const scope = useActiveOrganization()
    const organizationId = scope.active?.id ?? null
    const canManage = canManageServiceAccounts(scope.capabilities)
    const accounts = useServiceAccounts(canManage ? organizationId : null)
    const [creating, setCreating] = useState(false)
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [mintTarget, setMintTarget] =
        useState<OrganizationServiceAccount | null>(null)
    const [revokeTarget, setRevokeTarget] =
        useState<OrganizationServiceAccount | null>(null)
    const [rotateTarget, setRotateTarget] = useState<{
        accountId: string
        token: OrganizationServiceAccountToken
    } | null>(null)
    const [revokeTokenTarget, setRevokeTokenTarget] = useState<{
        accountId: string
        token: OrganizationServiceAccountToken
    } | null>(null)
    const [revealed, setRevealed] = useState<TokenRevealSummary | null>(null)

    if (scope.query.isPending) return null
    if (organizationId === null) {
        return (
            <Panel title={COPY.title} padded>
                <EmptyState
                    title={COPY.noOrganizationTitle}
                    hint={COPY.noOrganizationHint}
                />
            </Panel>
        )
    }
    if (!canManage) {
        return (
            <Panel
                title={COPY.refusalTitle}
                description={COPY.refusalHint}
                padded
            >
                <p className="text-muted-foreground max-w-prose">
                    {COPY.refusalHint}
                </p>
            </Panel>
        )
    }

    const items = accounts.data?.items ?? []
    const selected =
        selectedId === null
            ? null
            : (items.find((account) => account.id === selectedId) ?? null)
    const addButton = (
        <Button
            variant="primary"
            onClick={() => {
                setCreating(true)
            }}
        >
            {COPY.add}
        </Button>
    )

    function accountActions(account: OrganizationServiceAccount) {
        const state = serviceAccountState(account)
        const actions: ActionMenuItem[] = [
            {
                label: COPY.accountActions.manageTokens,
                onSelect: () => {
                    setSelectedId(account.id)
                },
            },
            {
                label: COPY.accountActions.mintToken,
                disabled: state !== 'active',
                onSelect: () => {
                    setMintTarget(account)
                },
            },
            {
                label: COPY.accountActions.revokeAccount,
                tone: 'danger',
                separatorBefore: true,
                disabled: state === 'revoked',
                onSelect: () => {
                    setRevokeTarget(account)
                },
            },
        ]
        return actions
    }

    function tokenActions(token: OrganizationServiceAccountToken) {
        const state = serviceAccountTokenState(token)
        const actions: ActionMenuItem[] = [
            {
                label: COPY.tokens.rotate,
                disabled: state !== 'active' || selected === null,
                onSelect: () => {
                    if (selected !== null) {
                        setRotateTarget({
                            accountId: selected.id,
                            token,
                        })
                    }
                },
            },
            {
                label: COPY.tokens.revoke,
                tone: 'danger',
                separatorBefore: true,
                disabled: state !== 'active' || selected === null,
                onSelect: () => {
                    if (selected !== null) {
                        setRevokeTokenTarget({
                            accountId: selected.id,
                            token,
                        })
                    }
                },
            },
        ]
        return actions
    }

    return (
        <>
            <Panel title={COPY.title} description={COPY.description} padded>
                <div className="space-y-4">
                    {revealed === null ? null : (
                        <TokenRevealPanel
                            summary={revealed}
                            onDismiss={() => {
                                setRevealed(null)
                            }}
                        />
                    )}
                    <DataTable
                        caption={COPY.title}
                        rows={items}
                        getRowId={(account) => account.id}
                        loading={accounts.isPending}
                        columns={[
                            {
                                id: 'account',
                                header: COPY.columns.account,
                                primary: true,
                                cell: (account) => (
                                    <span className="truncate">
                                        {account.name}
                                    </span>
                                ),
                            },
                            {
                                id: 'role',
                                header: COPY.columns.role,
                                cell: (account) => account.roleLabel,
                            },
                            {
                                id: 'status',
                                header: COPY.columns.status,
                                cell: (account) =>
                                    serviceAccountStateLabel(account),
                            },
                            {
                                id: 'expires',
                                header: COPY.columns.expires,
                                cell: (account) =>
                                    serviceAccountExpiryLabel(
                                        account.expiresAt
                                    ),
                            },
                            {
                                id: 'tokens',
                                header: COPY.columns.tokens,
                                align: 'end',
                                cell: (account) =>
                                    String(account.tokens.length),
                            },
                        ]}
                        toolbar={
                            <div className="flex flex-wrap items-center justify-end gap-3">
                                {addButton}
                            </div>
                        }
                        error={
                            accounts.isError && accounts.data === undefined ? (
                                <div>
                                    <ReadError
                                        what={COPY.listWhat}
                                        onRetry={() => {
                                            void accounts.refetch()
                                        }}
                                    />
                                    {accounts.error ? (
                                        <p
                                            className="text-fault px-4 py-2 text-sm"
                                            role="alert"
                                        >
                                            {errorMessage(accounts.error)}
                                        </p>
                                    ) : null}
                                </div>
                            ) : undefined
                        }
                        empty={
                            <EmptyState
                                title={COPY.emptyTitle}
                                hint={COPY.emptyHint}
                                action={addButton}
                            />
                        }
                        rowActions={accountActions}
                        rowActionsLabel={(account) =>
                            COPY.accountActionsLabel(account.name)
                        }
                    />
                </div>
            </Panel>
            {selected === null ? null : (
                <Panel
                    title={COPY.tokens.sectionTitle(selected.name)}
                    description={COPY.tokens.sectionDescription}
                    padded
                    actions={
                        <Button
                            variant="primary"
                            disabled={
                                serviceAccountState(selected) !== 'active'
                            }
                            onClick={() => {
                                setMintTarget(selected)
                            }}
                        >
                            {COPY.tokens.mint}
                        </Button>
                    }
                >
                    <DataTable
                        caption={COPY.tokens.sectionTitle(selected.name)}
                        rows={selected.tokens}
                        getRowId={(token) => token.id}
                        columns={[
                            {
                                id: 'token',
                                header: COPY.tokens.columns.token,
                                primary: true,
                                cell: (token) => (
                                    <code className="font-mono text-xs">
                                        {token.tokenPrefix}
                                    </code>
                                ),
                            },
                            {
                                id: 'role',
                                header: COPY.tokens.columns.role,
                                cell: (token) => token.roleLabel,
                            },
                            {
                                id: 'state',
                                header: COPY.tokens.columns.state,
                                cell: (token) =>
                                    serviceAccountTokenStateLabel(token),
                            },
                            {
                                id: 'expires',
                                header: COPY.tokens.columns.expires,
                                cell: (token) =>
                                    serviceAccountExpiryLabel(token.expiresAt),
                            },
                        ]}
                        empty={
                            <EmptyState
                                title={COPY.tokens.emptyTitle}
                                hint={COPY.tokens.emptyHint}
                            />
                        }
                        rowActions={tokenActions}
                        rowActionsLabel={(token) =>
                            COPY.tokens.actionsLabel(token.tokenPrefix)
                        }
                    />
                </Panel>
            )}
            <CreateServiceAccountSheet
                organizationId={organizationId}
                open={creating}
                onClose={() => {
                    setCreating(false)
                }}
            />
            {mintTarget === null ? null : (
                <MintTokenSheet
                    organizationId={organizationId}
                    account={mintTarget}
                    open
                    onClose={() => {
                        setMintTarget(null)
                    }}
                    onIssued={(summary) => {
                        setRevealed(summary)
                    }}
                />
            )}
            {rotateTarget === null || selected === null ? null : (
                <RotateTokenSheet
                    organizationId={organizationId}
                    accountId={rotateTarget.accountId}
                    token={rotateTarget.token}
                    open
                    onClose={() => {
                        setRotateTarget(null)
                    }}
                    onRotated={(summary) => {
                        setRevealed(summary)
                    }}
                />
            )}
            {revokeTarget === null ? null : (
                <RevokeAccountDialog
                    organizationId={organizationId}
                    account={revokeTarget}
                    onClose={() => {
                        setRevokeTarget(null)
                    }}
                />
            )}
            {revokeTokenTarget === null ? null : (
                <RevokeTokenDialog
                    organizationId={organizationId}
                    accountId={revokeTokenTarget.accountId}
                    token={revokeTokenTarget.token}
                    onClose={() => {
                        setRevokeTokenTarget(null)
                    }}
                />
            )}
        </>
    )
}

/** Organization service accounts and rotatable bearer tokens for the active organization. */
export function ServiceAccountsPanel() {
    return <AccountsPanelBody />
}
