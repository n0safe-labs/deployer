'use client'

import { useState } from 'react'

import { Field, Select, TextInput } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { NetworkProviders } from '@/routes'

import { useNetworkDnsProviders, useNetworkDnsZones } from '../hooks'

/**
 * A hostname under a domain one of the operator's DNS accounts manages.
 *
 * Typing a domain into a box invites typos and names no account can serve. The accounts already
 * know which zones they manage, so the person PICKS the domain (and the account, when there is
 * more than one) and only types the part in front of it. The parent still holds one plain string:
 * every change reports the composed hostname through `onChange`.
 *
 * It falls back to a plain text box, never to a dead end, when there is nothing to pick from: no
 * DNS account yet, the account's zones could not be read, or the person asks to type it. The
 * fallback says which of those it is.
 */
export function HostnamePicker({
    label,
    hint,
    error,
    required = false,
    optional = false,
    value,
    onChange,
    placeholder = 'apps.example.com',
}: {
    label: string
    hint?: string
    error?: string | undefined
    required?: boolean
    optional?: boolean
    /** The composed hostname the parent holds. */
    value: string
    onChange: (hostname: string) => void
    placeholder?: string
}) {
    const accounts = useNetworkDnsProviders()
    const [chosenAccount, setChosenAccount] = useState('')
    const [zoneName, setZoneName] = useState('')
    const [subdomain, setSubdomain] = useState('')
    const [typeIt, setTypeIt] = useState(false)

    const active = (accounts.data?.providers ?? []).filter(
        (account) => account.isActive
    )
    // One account needs no choosing: it is the account.
    const accountId =
        chosenAccount !== ''
            ? chosenAccount
            : active.length === 1
              ? (active[0]?.id ?? '')
              : ''
    const zones = useNetworkDnsZones(accountId)
    const zoneChoices = zones.data?.zones ?? []
    const canPick =
        !typeIt &&
        accountId !== '' &&
        zones.data?.notChecked.length === 0 &&
        zoneChoices.length > 0

    const compose = (zone: string, prefix: string) =>
        [prefix.trim().replace(/^\.+|\.+$/g, ''), zone]
            .filter((part) => part !== '')
            .join('.')

    if (!canPick) {
        const why = typeIt
            ? 'Type the full hostname.'
            : accounts.isPending
              ? 'Reading the DNS accounts…'
              : active.length === 0
                ? 'No DNS account to pick a domain from.'
                : accountId === ''
                  ? 'Choose a DNS account to pick from its domains, or type the hostname.'
                  : zones.isPending
                    ? 'Reading the account’s domains…'
                    : 'This account’s domains could not be listed, so type the hostname.'
        return (
            <Field
                label={label}
                hint={[hint, why].filter(Boolean).join(' ')}
                error={error}
                required={required}
                optional={optional}
            >
                <TextInput
                    value={value}
                    onChange={(event) => {
                        onChange(event.target.value)
                    }}
                    placeholder={placeholder}
                    autoComplete="off"
                    mono
                />
                {active.length > 1 && accountId === '' ? (
                    <Select
                        className="mt-2"
                        aria-label="DNS account"
                        value={chosenAccount}
                        onValueChange={(next) => {
                            setChosenAccount(next)
                            setZoneName('')
                            setTypeIt(false)
                            onChange('')
                        }}
                        options={active.map((account) => ({
                            value: account.id,
                            label: account.name,
                        }))}
                        placeholder="Pick from a DNS account"
                    />
                ) : null}
                {active.length === 0 && !accounts.isPending ? (
                    <p className="text-muted-foreground mt-1 text-sm">
                        <AppLink
                            href={NetworkProviders()}
                            className="text-foreground underline"
                        >
                            Add a DNS account
                        </AppLink>{' '}
                        to pick from its domains.
                    </p>
                ) : null}
                {typeIt ? (
                    <button
                        type="button"
                        className="text-foreground mt-1 text-sm underline"
                        onClick={() => {
                            setTypeIt(false)
                            onChange('')
                        }}
                    >
                        Pick from a domain instead
                    </button>
                ) : null}
            </Field>
        )
    }

    return (
        <Field
            label={label}
            hint={hint}
            error={error}
            required={required}
            optional={optional}
            group
        >
            <div className="space-y-2">
                {active.length > 1 ? (
                    <Select
                        aria-label="DNS account"
                        value={accountId}
                        onValueChange={(next) => {
                            setChosenAccount(next)
                            setZoneName('')
                            onChange('')
                        }}
                        options={active.map((account) => ({
                            value: account.id,
                            label: account.name,
                        }))}
                        placeholder="Choose a DNS account"
                    />
                ) : null}
                <Select
                    aria-label="Domain"
                    value={zoneName}
                    onValueChange={(next) => {
                        setZoneName(next)
                        onChange(compose(next, subdomain))
                    }}
                    options={zoneChoices.map((zone) => ({
                        value: zone.name,
                        label: zone.name,
                    }))}
                    placeholder="Choose a domain"
                />
                <TextInput
                    aria-label="Subdomain (optional)"
                    value={subdomain}
                    onChange={(event) => {
                        setSubdomain(event.target.value)
                        onChange(compose(zoneName, event.target.value))
                    }}
                    placeholder="Subdomain, such as apps (optional)"
                    autoComplete="off"
                    mono
                />
                <p className="text-muted-foreground text-sm">
                    {zoneName === '' ? (
                        'The hostname is the domain, with the subdomain in front when you add one.'
                    ) : (
                        <>
                            Hostname:{' '}
                            <span className="text-foreground font-mono">
                                {compose(zoneName, subdomain)}
                            </span>
                        </>
                    )}{' '}
                    <button
                        type="button"
                        className="text-foreground underline"
                        onClick={() => {
                            setTypeIt(true)
                        }}
                    >
                        Type it instead
                    </button>
                </p>
            </div>
        </Field>
    )
}
