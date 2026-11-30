'use client'

import { useCertificates, useNodeAddress, useNodeDomains, useRenewCertificates } from '@/domains/certificates/hooks'
import { ISSUER_LABEL, type CertStatus } from '@/domains/certificates/model'
import { AppLink } from '@/lib/app-link'
import { PreviewNote } from '@/mocks/preview-note'

import {
    Button,
    DataTable,
    EmptyState,
    KeyValueList,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Section,
    Skeleton,
    StatusBadge,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

/**
 * Every certificate this node answers for, across all projects.
 *
 * The domains are REAL (each project's own contract, read once per project — the same
 * reads the project pages make). The certificates are sample data until the ACME
 * service exists; see `domains/certificates/hooks.ts`.
 */

const STATUS: Record<CertStatus, { tone: 'live' | 'motion' | 'fault' | 'idle'; word: string }> = {
    issued: { tone: 'live', word: 'Issued' },
    pending: { tone: 'motion', word: 'Issuing' },
    renewing: { tone: 'motion', word: 'Renewing' },
    failed: { tone: 'fault', word: 'Failed' },
    expired: { tone: 'fault', word: 'Expired' },
}

function daysLeft(validUntil: string | null): number | null {
    if (validUntil === null) return null
    return Math.floor((new Date(validUntil).getTime() - Date.now()) / 86_400_000)
}

export default function NetworkCertificatesPage() {
    const domains = useNodeDomains()
    const certificates = useCertificates(domains.refs, !domains.loading)
    const renew = useRenewCertificates()
    const address = useNodeAddress()

    const rows = certificates.data ?? []
    const issued = rows.filter((row) => row.status === 'issued').length
    const soon = rows.filter((row) => {
        const left = daysLeft(row.validUntil)
        return left !== null && left >= 0 && left <= 14
    }).length
    const broken = rows.filter((row) => row.status === 'failed' || row.status === 'expired').length

    if (domains.failed) {
        return (
            <PageFrame>
                <ReadError what="the domains on this node" onRetry={domains.refetch} />
            </PageFrame>
        )
    }

    return (
        <PageFrame>
            <PageHeader
                title="Certificates"
                description="Every certificate this node serves, for every project's domains. Issued automatically unless a domain carries its own."
                actions={
                    <Button
                        size="sm"
                        variant="secondary"
                        disabled={renew.isPending || rows.length === 0}
                        onClick={() => renew.mutate(rows.map((row) => row.id))}
                    >
                        Renew all
                    </Button>
                }
            />

            <div className="space-y-6">
                <PreviewNote what="Certificate state, issuers and expiry">
                    <p>Domains are real; certificates are sample data, so a renewal changes nothing.</p>
                </PreviewNote>

                {domains.unread.length > 0 ? (
                    <NotChecked
                        sources={domains.unread.map((name) => `domains of ${name}`)}
                        onRetry={domains.refetch}
                    />
                ) : null}

                <Section title="This node" description="How the CAs reach it to validate a domain.">
                    <Panel title="Address">
                        <KeyValueList
                            items={[
                                {
                                    label: 'Public address',
                                    value: address.loading ? '…' : (address.ip ?? 'Not known yet'),
                                    mono: true,
                                },
                                {
                                    label: 'What HTTP-01 needs',
                                    value: 'The domain resolves to this address, and port 80 is open.',
                                },
                                {
                                    label: 'What DNS-01 needs',
                                    value: 'The DNS provider account under Network → DNS, with a token that can write TXT records.',
                                },
                            ]}
                        />
                    </Panel>
                </Section>

                <Section
                    title="Certificates"
                    description="One row per domain that needs TLS."
                    actions={
                        <span className="flex items-center gap-2">
                            <StatusBadge tone="live" word={`${String(issued)} issued`} />
                            {soon > 0 ? <StatusBadge tone="motion" word={`${String(soon)} expiring soon`} /> : null}
                            {broken > 0 ? <StatusBadge tone="fault" word={`${String(broken)} broken`} /> : null}
                        </span>
                    }
                >
                    {domains.loading || certificates.isPending ? (
                        <Skeleton className="h-32 w-full" />
                    ) : rows.length === 0 ? (
                        <EmptyState
                            title="No domains to certify"
                            hint="Add a domain to a project and its certificate appears here."
                            action={
                                <Button size="sm" asChild>
                                    <AppLink href="/groups">Go to projects</AppLink>
                                </Button>
                            }
                        />
                    ) : (
                        <DataTable
                            caption="Certificates on this node"
                            rows={rows}
                            getRowId={(row) => row.id}
                            columns={[
                                {
                                    id: 'domain',
                                    header: 'Domain',
                                    primary: true,
                                    cell: (row) => (
                                        <span className="flex flex-col">
                                            <span className="font-mono text-sm">{row.domain}</span>
                                            <AppLink
                                                href={`/network`}
                                                className="text-muted-foreground text-xs hover:underline"
                                            >
                                                {row.projectName}
                                            </AppLink>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'status',
                                    header: 'Status',
                                    cell: (row) => (
                                        <StatusMark
                                            tone={STATUS[row.status].tone}
                                            word={STATUS[row.status].word}
                                        />
                                    ),
                                },
                                {
                                    id: 'issuer',
                                    header: 'Issuer',
                                    cell: (row) => ISSUER_LABEL[row.issuer],
                                },
                                {
                                    id: 'valid',
                                    header: 'Valid until',
                                    cell: (row) => {
                                        if (row.validUntil === null) {
                                            return (
                                                <span className="text-muted-foreground text-sm">
                                                    Not issued yet
                                                </span>
                                            )
                                        }
                                        const left = daysLeft(row.validUntil) ?? 0
                                        return (
                                            <span className="inline-flex flex-col">
                                                <Time value={row.validUntil} />
                                                <span
                                                    className={
                                                        left <= 14
                                                            ? 'text-destructive text-xs'
                                                            : 'text-muted-foreground text-xs'
                                                    }
                                                >
                                                    {left <= 0
                                                        ? 'expired'
                                                        : `${String(left)} days left`}
                                                </span>
                                            </span>
                                        )
                                    },
                                },
                                {
                                    id: 'ownership',
                                    header: 'Domain',
                                    cell: (row) => (
                                        <StatusMark
                                            tone={
                                                row.ownership === 'verified'
                                                    ? 'live'
                                                    : row.ownership === 'failed'
                                                      ? 'fault'
                                                      : 'motion'
                                            }
                                            word={row.ownership}
                                        />
                                    ),
                                },
                                {
                                    id: 'actions',
                                    header: '',
                                    cell: (row) => (
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            disabled={renew.isPending}
                                            onClick={() => renew.mutate([row.id])}
                                        >
                                            Renew
                                        </Button>
                                    ),
                                },
                            ]}
                        />
                    )}
                </Section>
            </div>
        </PageFrame>
    )
}
