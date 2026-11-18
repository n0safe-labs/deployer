'use client'

import { useId, useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import { Form, FormField } from '@/components/forms'
import {
    useCreateDNSProvider,
    useReplaceDNSProviderToken,
    useUpdateDNSProvider,
} from '@/domains/dns-providers/hooks'
import { notify } from '@/lib/notify'

import type { ProviderSummary } from './provider-summary'

const PROVIDER_TYPES = [
    { value: 'cloudflare', label: 'Cloudflare' },
    { value: 'route53', label: 'Route 53' },
    { value: 'google-dns', label: 'Google Cloud DNS' },
    { value: 'digitalocean', label: 'DigitalOcean' },
    { value: 'other', label: 'Other' },
] as const

type ProviderType = (typeof PROVIDER_TYPES)[number]['value']

function isProviderType(value: string): value is ProviderType {
    return PROVIDER_TYPES.some((type) => type.value === value)
}

function messageOf(error: unknown): string {
    return error instanceof Error && error.message
        ? error.message
        : 'The provider refused the change.'
}

/** Add a token-backed DNS account. Inline: an account is an object, not a decision. */
export function AddProviderForm({ onClose }: { onClose: () => void }) {
    const create = useCreateDNSProvider()
    const [name, setName] = useState('')
    const [providerType, setProviderType] = useState<ProviderType>('cloudflare')
    const [apiToken, setApiToken] = useState('')
    const [accountEmail, setAccountEmail] = useState('')
    const [failure, setFailure] = useState<string | null>(null)

    async function submit() {
        setFailure(null)
        try {
            await create.mutateAsync({
                name,
                providerType,
                apiToken,
                accountEmail:
                    accountEmail.trim() === ''
                        ? undefined
                        : accountEmail.trim(),
            })
            notify.done(
                `Added ${name}`,
                'The token was verified before it was stored.'
            )
            onClose()
        } catch (error) {
            setFailure(messageOf(error))
        }
    }

    return (
        <Form
            pending={create.isPending}
            onSubmit={() => {
                void submit()
            }}
            className="space-y-3 border-l-2 py-2 pl-3"
        >
            <p className="text-sm font-medium">Add a DNS account</p>

            <div className="space-y-1.5">
                <Label htmlFor="provider-type">Provider</Label>
                <Select
                    value={providerType}
                    disabled={create.isPending}
                    onValueChange={(next) => {
                        if (isProviderType(next)) setProviderType(next)
                    }}
                >
                    <SelectTrigger id="provider-type">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {PROVIDER_TYPES.map((type) => (
                            <SelectItem key={type.value} value={type.value}>
                                {type.label}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <p className="text-muted-foreground text-xs">
                    Only Cloudflare exposes a zone and record browser; the
                    others are stored for the reconciler and the edge.
                </p>
            </div>

            <FormField
                label="Name"
                hint="How this account is named in the console."
                required
                validate={(value) =>
                    value.trim() === '' ? 'Give the account a name.' : undefined
                }
            >
                <Input
                    value={name}
                    autoComplete="off"
                    disabled={create.isPending}
                    onChange={(event) => {
                        setName(event.target.value)
                    }}
                />
            </FormField>

            <FormField
                label="API token"
                hint="The API verifies the token before it stores it."
                required
                validate={(value) =>
                    value.trim() === '' ? 'A token is required.' : undefined
                }
            >
                <Input
                    type="password"
                    value={apiToken}
                    autoComplete="off"
                    disabled={create.isPending}
                    onChange={(event) => {
                        setApiToken(event.target.value)
                    }}
                />
            </FormField>

            <FormField
                label="Account email"
                hint="Optional; some providers scope a token to an account email."
            >
                <Input
                    type="email"
                    value={accountEmail}
                    autoComplete="off"
                    disabled={create.isPending}
                    onChange={(event) => {
                        setAccountEmail(event.target.value)
                    }}
                />
            </FormField>

            {failure === null ? null : (
                <p role="alert" className="text-destructive text-sm">
                    {failure}
                </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" size="sm" disabled={create.isPending}>
                    {create.isPending ? 'Adding…' : 'Add account'}
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={create.isPending}
                    onClick={onClose}
                >
                    Cancel
                </Button>
            </div>
        </Form>
    )
}

/**
 * Rotate the stored token in place. The API verifies the new token before
 * writing, so a rejected one leaves the working credential (and the edge)
 * untouched — the reason a rejected account has an exit that is not "delete it"
 * (`wave-4/05` D-06).
 */
export function ReplaceTokenForm({
    provider,
    onClose,
}: {
    provider: ProviderSummary
    onClose: () => void
}) {
    const replace = useReplaceDNSProviderToken()
    const [apiToken, setApiToken] = useState('')
    const [failure, setFailure] = useState<string | null>(null)

    async function submit() {
        setFailure(null)
        try {
            await replace.mutateAsync({
                params: { id: provider.id },
                body: { apiToken },
            })
            notify.done(
                `Token replaced for ${provider.name}`,
                'The new token answered before it was stored.'
            )
            onClose()
        } catch (error) {
            // The API verifies before it writes: a rejection is a no-op, and the
            // operator needs to know that, not fear they just broke the edge.
            setFailure(
                `The new token was rejected, so the current token is still in use — ${messageOf(error)}`
            )
        }
    }

    return (
        <Form
            pending={replace.isPending}
            onSubmit={() => {
                void submit()
            }}
            className="space-y-3 border-l-2 py-2 pl-3"
        >
            <p className="text-sm font-medium">
                Replace the token for{' '}
                <span className="font-mono">{provider.name}</span>
            </p>
            <p className="text-muted-foreground text-xs">
                The new token is verified first. If it is rejected, the current
                token stays in place.
            </p>

            <FormField
                label="New API token"
                required
                validate={(value) =>
                    value.trim() === '' ? 'A token is required.' : undefined
                }
            >
                <Input
                    type="password"
                    value={apiToken}
                    autoComplete="off"
                    disabled={replace.isPending}
                    onChange={(event) => {
                        setApiToken(event.target.value)
                    }}
                />
            </FormField>

            {failure === null ? null : (
                <p role="alert" className="text-destructive text-sm">
                    {failure}
                </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" size="sm" disabled={replace.isPending}>
                    {replace.isPending ? 'Verifying…' : 'Replace token'}
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={replace.isPending}
                    onClick={onClose}
                >
                    Cancel
                </Button>
            </div>
        </Form>
    )
}

/** Name, active flag and the two feature flags the contract exposes. */
export function ProviderSettingsForm({
    provider,
    onClose,
}: {
    provider: ProviderSummary & {
        features: { dnsManagement: boolean; tunnelManagement: boolean }
    }
    onClose: () => void
}) {
    const update = useUpdateDNSProvider()
    const id = useId()
    const activeId = `${id}-active`
    const dnsId = `${id}-dns`
    const tunnelsId = `${id}-tunnels`
    const [name, setName] = useState(provider.name)
    const [isActive, setIsActive] = useState(provider.isActive)
    const [dnsManagement, setDnsManagement] = useState(
        provider.features.dnsManagement
    )
    const [tunnelManagement, setTunnelManagement] = useState(
        provider.features.tunnelManagement
    )
    const [failure, setFailure] = useState<string | null>(null)

    async function submit() {
        setFailure(null)
        try {
            await update.mutateAsync({
                params: { id: provider.id },
                body: {
                    name,
                    isActive,
                    features: { dnsManagement, tunnelManagement },
                },
            })
            notify.done(`Saved ${name}`, 'Account settings updated.')
            onClose()
        } catch (error) {
            setFailure(messageOf(error))
        }
    }

    return (
        <Form
            pending={update.isPending}
            onSubmit={() => {
                void submit()
            }}
            className="space-y-3 border-l-2 py-2 pl-3"
        >
            <p className="text-sm font-medium">Account settings</p>

            <FormField
                label="Name"
                required
                validate={(value) =>
                    value.trim() === '' ? 'Give the account a name.' : undefined
                }
            >
                <Input
                    value={name}
                    autoComplete="off"
                    disabled={update.isPending}
                    onChange={(event) => {
                        setName(event.target.value)
                    }}
                />
            </FormField>

            <div className="flex items-center gap-2">
                <Switch
                    id={activeId}
                    checked={isActive}
                    disabled={update.isPending}
                    onCheckedChange={setIsActive}
                />
                <label htmlFor={activeId} className="text-sm font-normal">
                    Active — the reconciler and the edge may use this account
                </label>
            </div>

            <div className="flex items-center gap-2">
                <Switch
                    id={dnsId}
                    checked={dnsManagement}
                    disabled={update.isPending}
                    onCheckedChange={setDnsManagement}
                />
                <label htmlFor={dnsId} className="text-sm font-normal">
                    Write DNS records
                </label>
            </div>

            <div className="flex items-center gap-2">
                <Switch
                    id={tunnelsId}
                    checked={tunnelManagement}
                    disabled={update.isPending}
                    onCheckedChange={setTunnelManagement}
                />
                <label htmlFor={tunnelsId} className="text-sm font-normal">
                    Manage tunnels
                </label>
            </div>

            {failure === null ? null : (
                <p role="alert" className="text-destructive text-sm">
                    {failure}
                </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" size="sm" disabled={update.isPending}>
                    {update.isPending ? 'Saving…' : 'Save account'}
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={update.isPending}
                    onClick={onClose}
                >
                    Cancel
                </Button>
            </div>
        </Form>
    )
}
