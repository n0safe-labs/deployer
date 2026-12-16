'use client'

import { useState, type ReactNode } from 'react'

import type { NetworkDnsProvider } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    Field,
    FormSheet,
    InlineAlert,
    Sheet,
    SheetContent,
    StatusMark,
    Switch,
    TextInput,
    Time,
    errorMessage,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import {
    useCreateDnsProvider,
    useNetworkDnsProviders,
    useRemoveDnsProvider,
    useReplaceDnsToken,
    useUpdateDnsProvider,
    useVerifyDnsProvider,
} from '../hooks'
import {
    CAPABILITY_LABEL,
    PROVIDER_KINDS,
    accountNameProblem,
    capabilitiesOf,
    kindOf,
    providerHref,
    type ProviderKindInfo,
} from '../provider/models/provider-model'

import type { ProviderUsage } from '../provider/models/provider-usage'

/**
 * The flows that change a provider account, as sheets and one confirmation. The pages decide where
 * they open from; nothing here lists accounts. A token goes in, is checked with the provider and is
 * stored encrypted; it never comes back, and every sheet says so in plain words.
 */

const TOKEN_NEVER_SHOWN =
    'The credentials are sent to the server once, verified with the provider and stored encrypted. They are never shown again, here or anywhere else. To change them later, replace them.'

type Step = 'choose' | 'connect' | 'done'

/** What the token check said, in a word and in what it means for the account. */
function tokenResult(provider: NetworkDnsProvider): {
    tone: 'live' | 'fault' | 'idle'
    word: string
    meaning: string
} {
    const label = kindOf(provider).label
    switch (provider.tokenState) {
        case 'accepted':
            return {
                tone: 'live',
                word: 'Token accepted',
                meaning: `${label} accepted the token. The account is ready to use.`,
            }
        case 'rejected':
            return {
                tone: 'fault',
                word: 'Token rejected',
                meaning: `${label} rejected the token. The account is saved, but nothing works through it until you replace the token.`,
            }
        case 'notChecked':
            return {
                tone: 'idle',
                word: 'Could not check the token',
                meaning: `The account is saved, but ${label} could not be reached to confirm the token. Check it again in a moment.`,
            }
    }
}

function KindCard({
    kind,
    onChoose,
}: {
    kind: ProviderKindInfo
    onChoose?: () => void
}) {
    const body = (
        <>
            <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-display text-lg font-semibold">
                    {kind.label}
                </span>
                <Badge>
                    {kind.available ? 'Available' : 'Not available yet'}
                </Badge>
            </span>
            <span className="text-muted-foreground mt-1 block text-sm">
                {kind.blurb}
            </span>
            {kind.gives.length > 0 ? (
                <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm">
                    {kind.gives.map((line) => (
                        <li key={line}>{line}</li>
                    ))}
                </ul>
            ) : null}
            {kind.available ? (
                <span className="mt-3 block text-sm font-medium">
                    Choose {kind.label}
                </span>
            ) : null}
        </>
    )
    if (kind.available && onChoose !== undefined) {
        return (
            <button
                type="button"
                onClick={onChoose}
                className="bg-card border-border hover:border-foreground block w-full rounded-lg border p-4 text-left"
            >
                {body}
            </button>
        )
    }
    return (
        <div className="bg-card border-border block w-full rounded-lg border p-4 opacity-70">
            {body}
        </div>
    )
}

/**
 * Add a provider account in two steps inside one sheet: choose the kind, then connect it with a
 * name and a token. The token is checked with the provider before anything is stored, and the
 * result (accepted, rejected, could not check) is said before the sheet offers what to do next.
 */
function AddProviderFlow({ onClose }: { onClose: () => void }) {
    const [step, setStep] = useState<Step>('choose')
    const [kindType, setKindType] = useState('')
    const [created, setCreated] = useState<NetworkDnsProvider | null>(null)
    const [showToken, setShowToken] = useState(false)
    const providers = useNetworkDnsProviders()
    const create = useCreateDnsProvider()
    const verify = useVerifyDnsProvider()
    const existingNames =
        providers.data?.providers.map((entry) => entry.name) ?? []
    const namesKnown = providers.data?.notChecked.length === 0

    const isRoute53 = kindType === 'route53'
    const form = useFormState({
        initial: {
            name: '',
            apiToken: '',
            accessKeyId: '',
            secretAccessKey: '',
            sessionToken: '',
            region: 'us-east-1',
            endpoint: '',
            hostedZoneId: '',
        },
        rules: {
            name: [
                (value: string) =>
                    accountNameProblem(value, existingNames) ?? undefined,
            ],
            apiToken: [
                (value: string) => {
                    if (isRoute53) return undefined
                    if (value.trim() === '') return 'Enter the API token'
                    return /\s/.test(value.trim())
                        ? 'The token has a space or a line break inside it. Copy it again from the provider'
                        : undefined
                },
            ],
            accessKeyId: [
                (value: string) =>
                    isRoute53 && value.trim() === ''
                        ? 'Enter the access key id'
                        : undefined,
            ],
            secretAccessKey: [
                (value: string) =>
                    isRoute53 && value.trim() === ''
                        ? 'Enter the secret access key'
                        : undefined,
            ],
        },
    })
    const kind = PROVIDER_KINDS.find((entry) => entry.type === kindType)

    const result = verify.data ?? created
    const shown = result === null ? null : tokenResult(result)

    function addAnother() {
        form.reset()
        create.reset()
        verify.reset()
        setCreated(null)
        setKindType('')
        setShowToken(false)
        setStep('choose')
    }

    const title =
        step === 'choose'
            ? 'Add a provider'
            : step === 'connect' && kind !== undefined
              ? `Add a ${kind.label} account`
              : 'Account added'
    const description =
        step === 'choose'
            ? 'Step 1 of 2. Choose the provider to connect.'
            : step === 'connect'
              ? kind?.type === 'route53'
                  ? 'Step 2 of 2. Name the account and enter its AWS credentials.'
                  : 'Step 2 of 2. Name the account and paste its API token.'
              : undefined

    let footer: ReactNode
    if (step === 'choose') {
        footer = <Button onClick={onClose}>Cancel</Button>
    } else if (step === 'connect') {
        footer = (
            <>
                <Button
                    type="button"
                    disabled={create.pending}
                    onClick={() => {
                        create.reset()
                        setStep('choose')
                    }}
                >
                    Back
                </Button>
                <Button
                    type="submit"
                    variant="primary"
                    loading={create.pending}
                >
                    {kind?.type === 'route53'
                        ? 'Verify the credentials and add the account'
                        : 'Verify the token and add the account'}
                </Button>
            </>
        )
    } else {
        footer = (
            <>
                <Button type="button" onClick={addAnother}>
                    Add another
                </Button>
                {created === null ? null : (
                    <Button asChild variant="primary">
                        <AppLink
                            href={providerHref(created.id)}
                            onClick={onClose}
                        >
                            Open the account
                        </AppLink>
                    </Button>
                )}
            </>
        )
    }

    return (
        <Sheet
            open
            onOpenChange={(next) => {
                if (!next && create.pending) return
                if (!next) onClose()
            }}
        >
            <SheetContent
                title={title}
                description={description}
                size="lg"
                footer={footer}
                {...(step === 'connect'
                    ? {
                          onSubmit: form.submit((values) => {
                              if (kind === undefined) return
                              create.mutate(
                                  {
                                      name: values.name.trim(),
                                      providerType: kind.type,
                                      ...(kind.type === 'route53'
                                          ? {
                                                accessKeyId:
                                                    values.accessKeyId.trim(),
                                                secretAccessKey:
                                                    values.secretAccessKey.trim(),
                                                ...(values.sessionToken.trim() ===
                                                ''
                                                    ? {}
                                                    : {
                                                          sessionToken:
                                                              values.sessionToken.trim(),
                                                      }),
                                                ...(values.region.trim() === ''
                                                    ? {}
                                                    : {
                                                          region: values.region.trim(),
                                                      }),
                                                ...(values.endpoint.trim() ===
                                                ''
                                                    ? {}
                                                    : {
                                                          endpoint:
                                                              values.endpoint.trim(),
                                                      }),
                                                ...(values.hostedZoneId.trim() ===
                                                ''
                                                    ? {}
                                                    : {
                                                          hostedZoneId:
                                                              values.hostedZoneId.trim(),
                                                      }),
                                            }
                                          : {
                                                apiToken:
                                                    values.apiToken.trim(),
                                            }),
                                  },
                                  {
                                      onSuccess: (provider) => {
                                          form.reset()
                                          setShowToken(false)
                                          setCreated(provider)
                                          setStep('done')
                                      },
                                  }
                              )
                          }),
                      }
                    : {})}
            >
                {step === 'choose' ? (
                    <ul className="space-y-3">
                        {PROVIDER_KINDS.map((entry) => (
                            <li key={entry.type}>
                                <KindCard
                                    kind={entry}
                                    {...(entry.available
                                        ? {
                                              onChoose: () => {
                                                  setKindType(entry.type)
                                                  setStep('connect')
                                              },
                                          }
                                        : {})}
                                />
                            </li>
                        ))}
                    </ul>
                ) : null}

                {step === 'connect' && kind !== undefined ? (
                    <div className="space-y-4">
                        <p className="text-muted-foreground text-sm">
                            {kind.blurb}
                        </p>
                        <Field
                            label="Account name"
                            hint={
                                namesKnown
                                    ? 'Up to 64 characters. It tells your accounts apart, for example the team or the company that owns it.'
                                    : 'Up to 64 characters. The list of accounts could not be read, so a name already in use is only caught when you add.'
                            }
                            error={form.error('name')}
                            required
                        >
                            <TextInput
                                {...form.bind('name')}
                                autoComplete="off"
                                maxLength={128}
                            />
                        </Field>
                        {isRoute53 ? (
                            <>
                                <Field
                                    label="Access key id"
                                    hint="An IAM access key with Route 53 permissions."
                                    error={form.error('accessKeyId')}
                                    required
                                >
                                    <TextInput
                                        {...form.bind('accessKeyId')}
                                        autoComplete="off"
                                        autoCapitalize="none"
                                        spellCheck={false}
                                        mono
                                    />
                                </Field>
                                <Field
                                    label="Secret access key"
                                    error={form.error('secretAccessKey')}
                                    required
                                >
                                    <TextInput
                                        {...form.bind('secretAccessKey')}
                                        type={showToken ? 'text' : 'password'}
                                        autoComplete="off"
                                        autoCapitalize="none"
                                        spellCheck={false}
                                        mono
                                    />
                                </Field>
                                <Field label="Session token" optional>
                                    <TextInput
                                        {...form.bind('sessionToken')}
                                        type={showToken ? 'text' : 'password'}
                                        autoComplete="off"
                                        autoCapitalize="none"
                                        spellCheck={false}
                                        mono
                                    />
                                </Field>
                                <Button
                                    type="button"
                                    variant="quiet"
                                    size="sm"
                                    aria-pressed={showToken}
                                    onClick={() => {
                                        setShowToken((current) => !current)
                                    }}
                                >
                                    {showToken
                                        ? 'Hide the secret'
                                        : 'Show the secret'}
                                </Button>
                                <Field label="Region" optional>
                                    <TextInput
                                        {...form.bind('region')}
                                        autoComplete="off"
                                        mono
                                    />
                                </Field>
                                <Field
                                    label="Endpoint"
                                    hint="Leave empty for the AWS Route 53 endpoint."
                                    optional
                                >
                                    <TextInput
                                        {...form.bind('endpoint')}
                                        autoComplete="off"
                                        mono
                                    />
                                </Field>
                                <Field label="Hosted zone id" optional>
                                    <TextInput
                                        {...form.bind('hostedZoneId')}
                                        autoComplete="off"
                                        mono
                                    />
                                </Field>
                            </>
                        ) : (
                            <>
                                <Field
                                    label="API token"
                                    hint={`Create it in your ${kind.label} dashboard, then paste it here.`}
                                    error={form.error('apiToken')}
                                    required
                                >
                                    <TextInput
                                        {...form.bind('apiToken')}
                                        type={showToken ? 'text' : 'password'}
                                        autoComplete="off"
                                        autoCapitalize="none"
                                        spellCheck={false}
                                        mono
                                    />
                                </Field>
                                <Button
                                    type="button"
                                    variant="quiet"
                                    size="sm"
                                    aria-pressed={showToken}
                                    onClick={() => {
                                        setShowToken((current) => !current)
                                    }}
                                >
                                    {showToken
                                        ? 'Hide the token'
                                        : 'Show the token'}
                                </Button>
                            </>
                        )}
                        {kind.tokenNeeds.length > 0 ? (
                            <div>
                                <p className="text-sm font-medium">
                                    This token needs
                                </p>
                                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
                                    {kind.tokenNeeds.map((need) => (
                                        <li key={need}>{need}</li>
                                    ))}
                                </ul>
                            </div>
                        ) : null}
                        <InlineAlert
                            tone="info"
                            title="The token is never shown again"
                        >
                            {TOKEN_NEVER_SHOWN} If {kind.label} rejects the
                            token, nothing is saved.
                        </InlineAlert>
                        {create.error ? (
                            <InlineAlert
                                tone="danger"
                                title="The account was not added"
                            >
                                {errorMessage(create.error)}
                            </InlineAlert>
                        ) : null}
                    </div>
                ) : null}

                {step === 'done' &&
                created !== null &&
                shown !== null &&
                result !== null ? (
                    <div className="space-y-4">
                        <p>
                            <span className="font-medium">{result.name}</span>{' '}
                            is added as a {kindOf(result).label} account.
                        </p>
                        <div
                            className="space-y-1"
                            role="status"
                            aria-live="polite"
                        >
                            <StatusMark tone={shown.tone} word={shown.word} />
                            <p className="text-muted-foreground text-sm">
                                {shown.meaning}
                            </p>
                            {result.checkedAt === null ? null : (
                                <p className="text-muted-foreground text-sm">
                                    Checked <Time value={result.checkedAt} />
                                </p>
                            )}
                        </div>
                        {result.tokenState === 'notChecked' ? (
                            <Button
                                loading={verify.pending}
                                onClick={() => {
                                    verify.mutate({ id: created.id })
                                }}
                            >
                                Check the token now
                            </Button>
                        ) : null}
                        {result.tokenState === 'rejected' ? (
                            <p className="text-sm">
                                Open the account to replace the token.
                            </p>
                        ) : null}
                        {capabilitiesOf(result).length > 0 ? (
                            <p className="text-muted-foreground text-sm">
                                It can be used for:{' '}
                                {capabilitiesOf(result)
                                    .map(
                                        (capability) =>
                                            CAPABILITY_LABEL[capability]
                                    )
                                    .join(', ')}
                                .
                            </p>
                        ) : null}
                    </div>
                ) : null}
            </SheetContent>
        </Sheet>
    )
}

export function AddProviderSheet({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    if (!open) return null
    return (
        <AddProviderFlow
            onClose={() => {
                onOpenChange(false)
            }}
        />
    )
}

/** The previous name of the add sheet, kept so an importer that was not updated still works. */
export const ConnectProviderSheet = AddProviderSheet

export function ReplaceTokenSheet({
    provider,
    onClose,
}: {
    provider: NetworkDnsProvider
    onClose: () => void
}) {
    const kind = kindOf(provider)
    const isRoute53 = kind.type === 'route53'
    const form = useFormState({
        initial: {
            apiToken: '',
            accessKeyId: '',
            secretAccessKey: '',
            sessionToken: '',
            region: '',
            endpoint: '',
            hostedZoneId: '',
        },
        rules: {
            apiToken: [
                (value: string) =>
                    isRoute53 || value.trim() !== ''
                        ? undefined
                        : 'Enter the new API token',
            ],
            accessKeyId: [
                (value: string) =>
                    isRoute53 && value.trim() === ''
                        ? 'Enter the new access key id'
                        : undefined,
            ],
            secretAccessKey: [
                (value: string) =>
                    isRoute53 && value.trim() === ''
                        ? 'Enter the new secret access key'
                        : undefined,
            ],
        },
    })
    const replace = useReplaceDnsToken()
    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={`Replace the credentials for ${provider.name}`}
            description="The new credentials are checked with the provider before they replace the old ones. If they are rejected, the old credentials keep working."
            submitLabel="Replace credentials"
            pending={replace.pending}
            onSubmit={form.submit((values) => {
                replace.mutate(
                    {
                        id: provider.id,
                        ...(isRoute53
                            ? {
                                  accessKeyId: values.accessKeyId.trim(),
                                  secretAccessKey:
                                      values.secretAccessKey.trim(),
                                  ...(values.sessionToken.trim() === ''
                                      ? {}
                                      : {
                                            sessionToken:
                                                values.sessionToken.trim(),
                                        }),
                                  ...(values.region.trim() === ''
                                      ? {}
                                      : { region: values.region.trim() }),
                                  ...(values.endpoint.trim() === ''
                                      ? {}
                                      : { endpoint: values.endpoint.trim() }),
                                  ...(values.hostedZoneId.trim() === ''
                                      ? {}
                                      : {
                                            hostedZoneId:
                                                values.hostedZoneId.trim(),
                                        }),
                              }
                            : { apiToken: values.apiToken.trim() }),
                    },
                    { onSuccess: onClose }
                )
            })}
            error={replace.error ? errorMessage(replace.error) : undefined}
        >
            {isRoute53 ? (
                <>
                    <Field
                        label="New access key id"
                        error={form.error('accessKeyId')}
                        required
                    >
                        <TextInput
                            {...form.bind('accessKeyId')}
                            autoComplete="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            mono
                        />
                    </Field>
                    <Field
                        label="New secret access key"
                        error={form.error('secretAccessKey')}
                        required
                    >
                        <TextInput
                            {...form.bind('secretAccessKey')}
                            type="password"
                            autoComplete="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            mono
                        />
                    </Field>
                    <Field label="Session token" optional>
                        <TextInput
                            {...form.bind('sessionToken')}
                            type="password"
                            autoComplete="off"
                            mono
                        />
                    </Field>
                    <Field label="Region" optional>
                        <TextInput
                            {...form.bind('region')}
                            autoComplete="off"
                            mono
                        />
                    </Field>
                    <Field label="Endpoint" optional>
                        <TextInput
                            {...form.bind('endpoint')}
                            autoComplete="off"
                            mono
                        />
                    </Field>
                    <Field label="Hosted zone id" optional>
                        <TextInput
                            {...form.bind('hostedZoneId')}
                            autoComplete="off"
                            mono
                        />
                    </Field>
                </>
            ) : (
                <Field
                    label="New API token"
                    error={form.error('apiToken')}
                    required
                >
                    <TextInput
                        {...form.bind('apiToken')}
                        type="password"
                        autoComplete="off"
                        mono
                    />
                </Field>
            )}
            <InlineAlert
                tone="info"
                title="The credentials are never shown again"
            >
                {TOKEN_NEVER_SHOWN}
            </InlineAlert>
        </FormSheet>
    )
}

export function ProviderSettingsSheet({
    provider,
    onClose,
}: {
    provider: NetworkDnsProvider
    onClose: () => void
}) {
    const form = useFormState({
        initial: {
            name: provider.name,
            isActive: provider.isActive,
            dnsManagement: provider.dnsManagement,
            tunnelManagement: provider.tunnelManagement,
        },
        rules: { name: [rules.required('Enter a name for the account')] },
    })
    const update = useUpdateDnsProvider()
    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={`Edit ${provider.name}`}
            description="What the platform may do through this account. Turning something off hides its tab and stops writes; nothing is deleted at the provider."
            submitLabel="Save changes"
            pending={update.pending}
            onSubmit={form.submit((values) => {
                update.mutate(
                    {
                        id: provider.id,
                        name: values.name.trim(),
                        isActive: values.isActive,
                        dnsManagement: values.dnsManagement,
                        tunnelManagement: values.tunnelManagement,
                    },
                    { onSuccess: onClose }
                )
            })}
            error={update.error ? errorMessage(update.error) : undefined}
        >
            <Field label="Name" error={form.error('name')} required>
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>
            <Switch
                checked={form.values.isActive}
                onCheckedChange={(next) => {
                    form.set('isActive', next)
                }}
                label="Account switched on"
                description="A switched-off account is kept, but nothing is written through it."
            />
            <Switch
                checked={form.values.dnsManagement}
                onCheckedChange={(next) => {
                    form.set('dnsManagement', next)
                }}
                label="Manage DNS records"
                description="Lets the lanes and the edge create and remove records in this account’s zones."
            />
            <Switch
                checked={form.values.tunnelManagement}
                onCheckedChange={(next) => {
                    form.set('tunnelManagement', next)
                }}
                label="Run tunnels"
                description="Lets the console create and delete tunnels through this account."
            />
        </FormSheet>
    )
}

const SHOWN = 5

function names(paths: readonly string[]): string {
    const shown = paths.slice(0, SHOWN).join(', ')
    return paths.length > SHOWN
        ? `${shown} and ${String(paths.length - SHOWN)} more`
        : shown
}

/**
 * Says what removing the account breaks before it is confirmed: the public lane when it runs on a
 * tunnel of this account, and the groups and services that point at it. Anything that could not be
 * read is said as such, never counted as "nothing".
 */
export function RemoveProviderDialog({
    provider,
    usage,
    carriesEdge,
    open,
    onOpenChange,
    onRemoved,
}: {
    provider: NetworkDnsProvider
    usage: ProviderUsage | null
    carriesEdge: boolean | null
    open: boolean
    onOpenChange: (open: boolean) => void
    onRemoved?: () => void
}) {
    const remove = useRemoveDnsProvider()
    const kind = kindOf(provider)
    const lines: string[] = []
    if (carriesEdge === true) {
        lines.push(
            'The public lane runs on a tunnel of this account. Removing the account takes the public lane down.'
        )
    } else if (carriesEdge === null) {
        lines.push(
            'Whether the public lane runs on this account could not be checked.'
        )
    }
    if (usage === null) {
        lines.push('Which groups use this account could not be checked.')
    } else {
        if (usage.groups.length > 0) {
            lines.push(
                `${String(usage.groups.length)} ${usage.groups.length === 1 ? 'group uses' : 'groups use'} it for DNS: ${names(usage.groups.map((use) => use.path))}. Their records stop being written.`
            )
        }
        if (usage.services.length > 0) {
            lines.push(
                `${String(usage.services.length)} ${usage.services.length === 1 ? 'service points' : 'services point'} at it: ${names(usage.services.map((use) => use.path))}.`
            )
        }
    }
    if (lines.length === 0)
        lines.push('Nothing else is known to depend on this account.')

    return (
        <ConfirmDialog
            open={open}
            onOpenChange={onOpenChange}
            title={`Remove ${provider.name}?`}
            consequence={`The stored token is deleted and the platform can no longer read or write this ${kind.label} account. Records and tunnels already created at ${kind.label} stay where they are.`}
            confirmLabel="Remove the account"
            confirmPhrase={provider.name}
            pending={remove.pending}
            onConfirm={async () => {
                await remove.mutateAsync({ id: provider.id })
                onRemoved?.()
            }}
        >
            <ul className="list-disc space-y-1 pl-5">
                {lines.map((line) => (
                    <li key={line}>{line}</li>
                ))}
            </ul>
        </ConfirmDialog>
    )
}
