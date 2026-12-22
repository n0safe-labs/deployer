'use client'

import { useState } from 'react'

import type { StatusDomainChallengeType } from '@deployer/bff-contracts/modules/status-domains/status-domains'
import {
    Button,
    CopyButton,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    StatusMark,
    Textarea,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import { statusDomainsCopy } from '../copy'
import {
    useAddStatusDomain,
    useInstallStatusCertificate,
    useRemoveStatusDomain,
    useRequestStatusCertificate,
    useStatusDomains,
    useVerifyStatusDomain,
} from '../hooks'
import {
    certificatePemGuard,
    challengeSummary,
    statusDomainErrorText,
    tlsSummary,
    verificationMark,
} from '../model'

interface DomainsPanelProps {
    /** The selected root group; absent while the tree is still loading. */
    readonly rootId?: string
}

function challengeOptions(): readonly {
    readonly value: StatusDomainChallengeType
    readonly label: string
}[] {
    return [
        {
            value: 'txt',
            label: statusDomainsCopy.challengeTypes.txt,
        },
        {
            value: 'cname',
            label: statusDomainsCopy.challengeTypes.cname,
        },
    ]
}

/**
 * Settings → Status page → Custom domains.
 *
 * Every fact is a persisted server row: challenge values come from the added
 * domain, verification reflects real DNS lookups, and TLS state reflects only
 * parsed public certificate metadata. A failed verify/certificate request is
 * shown as a refusal, never as a success; no private key or PEM body is ever
 * stored or rendered.
 */
export function DomainsPanel({ rootId }: DomainsPanelProps) {
    const copy = statusDomainsCopy
    const query = useStatusDomains(rootId)
    const [hostname, setHostname] = useState('')
    const [challengeType, setChallengeType] =
        useState<StatusDomainChallengeType>('txt')
    const [installFor, setInstallFor] = useState<string | null>(null)
    const [certificatePem, setCertificatePem] = useState('')
    const [localError, setLocalError] = useState<string | null>(null)
    const now = new Date()

    const addDomain = useAddStatusDomain(rootId ?? '')
    const removeDomain = useRemoveStatusDomain(rootId ?? '')
    const verifyDomain = useVerifyStatusDomain(rootId ?? '')
    const requestCertificate = useRequestStatusCertificate(rootId ?? '')
    const installCertificate = useInstallStatusCertificate(rootId ?? '')

    if (rootId === undefined) {
        return (
            <Panel title={copy.panelTitle} description={copy.panelDescription}>
                <div className="p-4">
                    <InlineAlert tone="info" title={copy.rootMissingTitle}>
                        {copy.rootMissingBody}
                    </InlineAlert>
                </div>
            </Panel>
        )
    }

    const items = query.data?.items ?? []

    const submitAdd = () => {
        if (hostname.trim() === '') return
        addDomain.mutate(
            { hostname, challengeType },
            {
                onSuccess: () => {
                    setHostname('')
                },
            }
        )
    }

    const submitInstall = (domainId: string) => {
        const guarded = certificatePemGuard(certificatePem)
        if (!guarded.ok) {
            setLocalError(guarded.reason)
            return
        }
        setLocalError(null)
        installCertificate.mutate(
            { domainId, certificatePem: guarded.value },
            {
                onSuccess: () => {
                    setInstallFor(null)
                    setCertificatePem('')
                },
            }
        )
    }

    return (
        <Panel
            title={copy.panelTitle}
            description={copy.panelDescription}
            meta={
                query.data === undefined ? undefined : query.data.items.length
            }
        >
            <div className="space-y-5 p-4">
                <section className="space-y-3">
                    <div>
                        <h3 className="font-medium">{copy.addTitle}</h3>
                        <p className="text-muted-foreground text-sm">
                            {copy.addDescription}
                        </p>
                    </div>
                    <Field label={copy.hostnameLabel} hint={copy.hostnameHint}>
                        <TextInput
                            value={hostname}
                            onChange={(event) => {
                                setHostname(event.target.value)
                            }}
                            placeholder={copy.hostnamePlaceholder}
                            mono
                        />
                    </Field>
                    <Field label={copy.challengeTypeLabel}>
                        <Select
                            value={challengeType}
                            onValueChange={(value) => {
                                setChallengeType(
                                    value === 'cname' ? 'cname' : 'txt'
                                )
                            }}
                            options={challengeOptions()}
                        />
                    </Field>
                    <Button
                        size="sm"
                        loading={addDomain.isPending}
                        disabled={addDomain.isPending || hostname.trim() === ''}
                        onClick={submitAdd}
                    >
                        {addDomain.isPending
                            ? copy.addingButton
                            : copy.addButton}
                    </Button>
                    {addDomain.isError ? (
                        <InlineAlert
                            tone="danger"
                            title={copy.actionFailedTitle}
                        >
                            {statusDomainErrorText(addDomain.error)}
                        </InlineAlert>
                    ) : null}
                </section>

                <section className="space-y-3">
                    {query.isPending ? (
                        <p className="text-muted-foreground text-sm">
                            {copy.loading}
                        </p>
                    ) : query.isError && query.data === undefined ? (
                        <ReadError
                            what={copy.readWhat}
                            onRetry={() => {
                                void query.refetch()
                            }}
                        />
                    ) : items.length === 0 ? (
                        <InlineAlert tone="info" title={copy.emptyTitle}>
                            {copy.emptyBody}
                        </InlineAlert>
                    ) : (
                        <ul className="space-y-3">
                            {items.map((domain) => {
                                const challenge = challengeSummary(domain)
                                const tls = tlsSummary(domain, now)
                                const vMark = verificationMark(
                                    domain.verificationStatus
                                )
                                const verifying =
                                    verifyDomain.isPending &&
                                    verifyDomain.variables === domain.id
                                const requesting =
                                    requestCertificate.isPending &&
                                    requestCertificate.variables === domain.id
                                const installing =
                                    installCertificate.isPending &&
                                    installCertificate.variables?.domainId ===
                                        domain.id
                                const removing =
                                    removeDomain.isPending &&
                                    removeDomain.variables === domain.id
                                const open = installFor === domain.id
                                return (
                                    <li
                                        key={domain.id}
                                        className="border-border space-y-3 rounded-lg border p-4"
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="font-mono text-sm break-all">
                                                {domain.hostname}
                                            </span>
                                            <span className="flex flex-wrap gap-2">
                                                <StatusMark
                                                    tone={vMark.tone}
                                                    word={vMark.word}
                                                />
                                                <StatusMark
                                                    tone={tls.mark.tone}
                                                    word={tls.mark.word}
                                                />
                                            </span>
                                        </div>

                                        <dl className="grid gap-2 text-sm sm:grid-cols-2">
                                            <div>
                                                <dt className="text-muted-foreground">
                                                    {
                                                        copy.domainFacts
                                                            .challengeType
                                                    }
                                                </dt>
                                                <dd>{challenge.typeLabel}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-muted-foreground">
                                                    {
                                                        copy.domainFacts
                                                            .verification
                                                    }
                                                </dt>
                                                <dd>{vMark.word}</dd>
                                            </div>
                                            <div className="sm:col-span-2">
                                                <dt className="text-muted-foreground">
                                                    {
                                                        copy.domainFacts
                                                            .challengeName
                                                    }
                                                </dt>
                                                <dd className="flex flex-wrap items-center gap-1 font-mono text-xs break-all">
                                                    <span>
                                                        {challenge.name}
                                                    </span>
                                                    <CopyButton
                                                        value={challenge.name}
                                                        label={
                                                            copy.domainFacts
                                                                .copyChallengeName
                                                        }
                                                    />
                                                </dd>
                                            </div>
                                            <div className="sm:col-span-2">
                                                <dt className="text-muted-foreground">
                                                    {
                                                        copy.domainFacts
                                                            .challengeValue
                                                    }
                                                </dt>
                                                <dd className="flex flex-wrap items-center gap-1 font-mono text-xs break-all">
                                                    <span>
                                                        {challenge.value}
                                                    </span>
                                                    <CopyButton
                                                        value={challenge.value}
                                                        label={
                                                            copy.domainFacts
                                                                .copyChallengeValue
                                                        }
                                                    />
                                                </dd>
                                            </div>
                                            <div>
                                                <dt className="text-muted-foreground">
                                                    {copy.domainFacts.tls}
                                                </dt>
                                                <dd>
                                                    <StatusMark
                                                        tone={tls.mark.tone}
                                                        word={tls.mark.word}
                                                    />
                                                </dd>
                                            </div>
                                            <div>
                                                <dt className="text-muted-foreground">
                                                    {copy.domainFacts.renewal}
                                                </dt>
                                                <dd>{tls.renewalText}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-muted-foreground">
                                                    {copy.domainFacts.expires}
                                                </dt>
                                                <dd>
                                                    {tls.notAfter === null ? (
                                                        copy.never
                                                    ) : (
                                                        <span>
                                                            <Time
                                                                value={
                                                                    tls.notAfter
                                                                }
                                                                mode="absolute"
                                                            />
                                                        </span>
                                                    )}
                                                    <span className="text-muted-foreground block text-xs">
                                                        {tls.expiryText}
                                                    </span>
                                                </dd>
                                            </div>
                                            {domain.tlsIssuedAt ===
                                            null ? null : (
                                                <div>
                                                    <dt className="text-muted-foreground">
                                                        {
                                                            copy.domainFacts
                                                                .issuedAt
                                                        }
                                                    </dt>
                                                    <dd>
                                                        <Time
                                                            value={
                                                                domain.tlsIssuedAt
                                                            }
                                                            mode="absolute"
                                                        />
                                                    </dd>
                                                </div>
                                            )}
                                            {domain.tlsRequestedAt ===
                                            null ? null : (
                                                <div>
                                                    <dt className="text-muted-foreground">
                                                        {
                                                            copy.domainFacts
                                                                .requestedAt
                                                        }
                                                    </dt>
                                                    <dd>
                                                        <Time
                                                            value={
                                                                domain.tlsRequestedAt
                                                            }
                                                            mode="absolute"
                                                        />
                                                    </dd>
                                                </div>
                                            )}
                                            {domain.verificationError ===
                                            null ? null : (
                                                <div className="sm:col-span-2">
                                                    <dt className="text-muted-foreground">
                                                        {
                                                            copy.domainFacts
                                                                .verificationError
                                                        }
                                                    </dt>
                                                    <dd className="text-fault text-xs break-words">
                                                        {
                                                            domain.verificationError
                                                        }
                                                    </dd>
                                                </div>
                                            )}
                                            {tls.error === null ? null : (
                                                <div className="sm:col-span-2">
                                                    <dt className="text-muted-foreground">
                                                        {
                                                            copy.domainFacts
                                                                .tlsError
                                                        }
                                                    </dt>
                                                    <dd className="text-fault text-xs break-words">
                                                        {tls.error}
                                                    </dd>
                                                </div>
                                            )}
                                        </dl>

                                        <p className="text-muted-foreground text-xs break-words">
                                            {challenge.instruction}
                                        </p>

                                        <div className="flex flex-wrap gap-2">
                                            <Button
                                                size="sm"
                                                loading={verifying}
                                                disabled={verifying}
                                                onClick={() => {
                                                    verifyDomain.mutate(
                                                        domain.id
                                                    )
                                                }}
                                            >
                                                {verifying
                                                    ? copy.verifyingButton
                                                    : copy.verifyButton}
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="secondary"
                                                loading={requesting}
                                                disabled={
                                                    requesting ||
                                                    domain.verificationStatus !==
                                                        'verified'
                                                }
                                                onClick={() => {
                                                    requestCertificate.mutate(
                                                        domain.id
                                                    )
                                                }}
                                            >
                                                {requesting
                                                    ? copy.requestingCertificateButton
                                                    : copy.requestCertificateButton}
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="secondary"
                                                onClick={() => {
                                                    setLocalError(null)
                                                    setInstallFor(
                                                        open ? null : domain.id
                                                    )
                                                }}
                                            >
                                                {open
                                                    ? copy.installHideButton
                                                    : copy.installToggleButton}
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="quiet"
                                                loading={removing}
                                                disabled={removing}
                                                onClick={() => {
                                                    if (
                                                        window.confirm(
                                                            copy.removeConfirm
                                                        )
                                                    ) {
                                                        removeDomain.mutate(
                                                            domain.id
                                                        )
                                                    }
                                                }}
                                            >
                                                {copy.removeButton}
                                            </Button>
                                        </div>

                                        {verifyDomain.isError &&
                                        verifyDomain.variables === domain.id ? (
                                            <InlineAlert
                                                tone="danger"
                                                title={copy.actionFailedTitle}
                                            >
                                                {statusDomainErrorText(
                                                    verifyDomain.error
                                                )}
                                            </InlineAlert>
                                        ) : null}
                                        {requestCertificate.isError &&
                                        requestCertificate.variables ===
                                            domain.id ? (
                                            <InlineAlert
                                                tone="danger"
                                                title={copy.actionFailedTitle}
                                            >
                                                {statusDomainErrorText(
                                                    requestCertificate.error
                                                )}
                                            </InlineAlert>
                                        ) : null}
                                        {removeDomain.isError &&
                                        removeDomain.variables === domain.id ? (
                                            <InlineAlert
                                                tone="danger"
                                                title={copy.actionFailedTitle}
                                            >
                                                {statusDomainErrorText(
                                                    removeDomain.error
                                                )}
                                            </InlineAlert>
                                        ) : null}

                                        {open ? (
                                            <div className="space-y-2">
                                                <p className="text-muted-foreground text-xs">
                                                    {copy.installDescription}
                                                </p>
                                                <Field
                                                    label={copy.pemLabel}
                                                    hint={copy.pemHint}
                                                >
                                                    <Textarea
                                                        value={certificatePem}
                                                        onChange={(event) => {
                                                            setCertificatePem(
                                                                event.target
                                                                    .value
                                                            )
                                                        }}
                                                        placeholder={
                                                            copy.pemPlaceholder
                                                        }
                                                        mono
                                                        rows={8}
                                                    />
                                                </Field>
                                                {localError === null ? null : (
                                                    <InlineAlert
                                                        tone="danger"
                                                        title={
                                                            copy.actionFailedTitle
                                                        }
                                                    >
                                                        {localError}
                                                    </InlineAlert>
                                                )}
                                                {installCertificate.isError &&
                                                installCertificate.variables
                                                    ?.domainId === domain.id ? (
                                                    <InlineAlert
                                                        tone="danger"
                                                        title={
                                                            copy.actionFailedTitle
                                                        }
                                                    >
                                                        {statusDomainErrorText(
                                                            installCertificate.error
                                                        )}
                                                    </InlineAlert>
                                                ) : null}
                                                <Button
                                                    size="sm"
                                                    loading={installing}
                                                    disabled={
                                                        installing ||
                                                        certificatePem.trim() ===
                                                            ''
                                                    }
                                                    onClick={() => {
                                                        submitInstall(domain.id)
                                                    }}
                                                >
                                                    {installing
                                                        ? copy.installing
                                                        : copy.installSubmit}
                                                </Button>
                                            </div>
                                        ) : null}
                                    </li>
                                )
                            })}
                        </ul>
                    )}
                </section>
            </div>
        </Panel>
    )
}
