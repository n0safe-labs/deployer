'use client'

import { useState } from 'react'

import {
    Button,
    Field,
    InlineAlert,
    Panel,
    StatusMark,
    TextInput,
} from '@deployer/ui/dashboard'

import {
    useCreateSsoDomainChallenge,
    useRemoveSsoDomain,
    useSsoDomains,
    useVerifySsoDomain,
} from '@/domains/identity-sso/hooks'

/** Email-domain ownership proofs (DNS TXT) required before a provider may route a domain. */
export function SsoDomainsPanel() {
    const domains = useSsoDomains()
    const create = useCreateSsoDomainChallenge()
    const verify = useVerifySsoDomain()
    const remove = useRemoveSsoDomain()
    const [domain, setDomain] = useState('')
    const [notice, setNotice] = useState<string | null>(null)

    const items = domains.data?.items ?? []

    return (
        <Panel
            title="Email domain ownership"
            description="A provider can only route an email domain after a DNS TXT record proves ownership. Empty domains leave it as the catch-all."
            padded
        >
            <div className="space-y-4">
                <Field
                    label="Domain"
                    hint="Bare lowercase hostname, for example acme.com."
                >
                    <div className="flex gap-2">
                        <TextInput
                            value={domain}
                            onChange={(event) => {
                                setDomain(event.target.value)
                                setNotice(null)
                            }}
                            placeholder="acme.com"
                        />
                        <Button
                            variant="secondary"
                            loading={create.isPending}
                            disabled={domain.trim() === ''}
                            onClick={() => {
                                create.mutate(domain.trim(), {
                                    onSuccess: (item) => {
                                        setNotice(
                                            `Challenge created for ${item.domain}. Add the TXT record, then verify.`
                                        )
                                        setDomain('')
                                    },
                                })
                            }}
                        >
                            Add challenge
                        </Button>
                    </div>
                </Field>
                {notice === null ? null : (
                    <InlineAlert tone="info">{notice}</InlineAlert>
                )}
                {create.error ? (
                    <InlineAlert tone="danger" title="Could not add domain">
                        {create.error instanceof Error
                            ? create.error.message
                            : 'The identity service refused the domain.'}
                    </InlineAlert>
                ) : null}
                {verify.error ? (
                    <InlineAlert tone="danger" title="Verification failed">
                        {verify.error instanceof Error
                            ? verify.error.message
                            : 'DNS verification did not succeed.'}
                    </InlineAlert>
                ) : null}
                {items.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No domain proof yet. Providers with no domains remain
                        the catch-all.
                    </p>
                ) : (
                    <ul className="divide-y">
                        {items.map((item) => (
                            <li
                                key={item.id}
                                className="space-y-2 py-3 text-sm"
                            >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                        <span className="font-medium">
                                            {item.domain}
                                        </span>
                                        <StatusMark
                                            tone={
                                                item.status === 'verified'
                                                    ? 'live'
                                                    : item.status === 'failed'
                                                      ? 'fault'
                                                      : 'idle'
                                            }
                                            word={
                                                item.status === 'verified'
                                                    ? 'Verified'
                                                    : item.status === 'failed'
                                                      ? 'Failed'
                                                      : 'Pending'
                                            }
                                        />
                                    </div>
                                    <div className="flex gap-2">
                                        <Button
                                            variant="quiet"
                                            size="sm"
                                            loading={verify.isPending}
                                            disabled={
                                                item.status === 'verified'
                                            }
                                            onClick={() => {
                                                verify.mutate(item.id)
                                            }}
                                        >
                                            Verify
                                        </Button>
                                        <Button
                                            variant="quiet"
                                            size="sm"
                                            loading={remove.isPending}
                                            onClick={() => {
                                                remove.mutate(item.id)
                                            }}
                                        >
                                            Remove
                                        </Button>
                                    </div>
                                </div>
                                <div className="text-muted-foreground space-y-1 text-xs">
                                    <p>
                                        TXT record{' '}
                                        <span className="font-mono">
                                            {item.recordName}
                                        </span>
                                    </p>
                                    <p>
                                        TXT value{' '}
                                        <span className="break-all font-mono">
                                            {item.verificationToken}
                                        </span>
                                    </p>
                                    <p>
                                        Attempts: {item.attempts}
                                        {item.providerId === null
                                            ? ''
                                            : ` · bound to provider ${item.providerId}`}
                                    </p>
                                    {item.lastError === null ? null : (
                                        <p className="text-destructive">
                                            {item.lastError}
                                        </p>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </Panel>
    )
}
