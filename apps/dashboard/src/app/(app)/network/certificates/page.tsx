'use client'

import { useMemo } from 'react'

import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SearchInput,
    SegmentedControl,
    Skeleton,
    StatusBadge,
    StatusMark,
    Time,
    Tooltip,
    type SortState,
} from '@deployer/ui/dashboard'

import {
    certificateRows,
    useCertificates,
    useNodeAddress,
    useNodeDomains,
    useRefreshCertificates,
} from '@/domains/certificates/hooks'
import {
    STATUS,
    certificateFailure,
    daysLeft,
} from '@/domains/certificates/model'
import type { CertificateRow, CertStatus } from '@/domains/certificates/model'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useNow } from '@/lib/state/use-now'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Groups, GroupsPath } from '@/routes'

import { AcmeHttp01Section } from './_components/acme/acme-http01-section'
import { CertificateAssignmentsSection } from './_components/assignments/assignments'
import { CertificateAttemptsSection } from './_components/issuance/attempts'
import { IssuanceSection } from './_components/issuance/issuance'
import { ManagedCertificatesSection } from './_components/managed/managed-certificates'
import { TlsSettingsSection } from './_components/settings/tls-settings'

/**
 * Every certificate this console node answers for, across all projects.
 *
 * The top section is the fleet's probed inventory: one TLS handshake per verified domain,
 * refreshed daily or on demand. The management sections below own uploaded and ACME-issued
 * certificate versions, hostname assignments, TLS/ACME settings and issuance history.
 */

const STATUSES = ['all', 'valid', 'expiring', 'expired', 'missing'] as const
const LIST = {
    q: param.string(),
    status: param.oneOf(STATUSES, 'all'),
    sort: param.sort({ id: 'domain', direction: 'asc' }),
}

const SEVERITY: Record<CertStatus, number> = {
    expired: 0,
    missing: 1,
    expiring: 2,
    valid: 3,
}

function sortRows(
    rows: readonly CertificateRow[],
    sort: SortState | null
): CertificateRow[] {
    if (sort === null) return [...rows]
    const sign = sort.direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
        switch (sort.id) {
            case 'status':
                return sign * (SEVERITY[a.status] - SEVERITY[b.status])
            case 'valid':
                return sign * (a.notAfter ?? '').localeCompare(b.notAfter ?? '')
            case 'checked':
                return sign * a.lastCheckedAt.localeCompare(b.lastCheckedAt)
            default:
                return sign * a.host.localeCompare(b.host)
        }
    })
}

export default function NetworkCertificatesPage() {
    const { state, set, reset } = useUrlState(LIST)
    const domains = useNodeDomains()
    const certificates = useCertificates(!domains.loading)
    const refresh = useRefreshCertificates()
    const address = useNodeAddress()
    const now = useNow()

    const allRows = useMemo(
        () => certificateRows(certificates.rows, domains.refs),
        [certificates.rows, domains.refs]
    )

    const counts = useMemo(
        () => ({
            valid: allRows.filter((row) => row.status === 'valid').length,
            expiring: allRows.filter((row) => row.status === 'expiring').length,
            broken: allRows.filter(
                (row) => row.status === 'expired' || row.status === 'missing'
            ).length,
        }),
        [allRows]
    )

    const rows = useMemo(() => {
        const needle = state.q.trim().toLowerCase()
        const filtered = allRows.filter(
            (row) =>
                (state.status === 'all' || row.status === state.status) &&
                (needle === '' ||
                    row.host.toLowerCase().includes(needle) ||
                    (row.issuer ?? '').toLowerCase().includes(needle) ||
                    (row.projectName ?? '').toLowerCase().includes(needle))
        )
        return sortRows(filtered, state.sort)
    }, [allRows, state.q, state.status, state.sort])

    const denied = certificates.denied.length > 0
    const checking = refresh.isPending

    return (
        <PageFrame>
            <PageHeader
                title="Certificates"
                description="The TLS certificate each verified domain presents, as the fleet's last handshake saw it. A probe checks every verified domain."
                actions={
                    <Button
                        size="sm"
                        variant="secondary"
                        disabled={checking || domains.loading || denied}
                        onClick={() => {
                            refresh.mutate({})
                        }}
                    >
                        {checking ? 'Probing…' : 'Probe all certificates'}
                    </Button>
                }
            />

            {denied ? null : (
                <div className="flex flex-wrap items-center gap-2">
                    <Badge>{allRows.length} certificates</Badge>
                    <StatusBadge
                        tone="live"
                        word={`${String(counts.valid)} valid`}
                    />
                    {counts.expiring > 0 ? (
                        <StatusBadge
                            tone="motion"
                            word={`${String(counts.expiring)} expiring`}
                        />
                    ) : null}
                    {counts.broken > 0 ? (
                        <StatusBadge
                            tone="fault"
                            word={`${String(counts.broken)} unhealthy`}
                        />
                    ) : null}
                    {certificates.loaded ? (
                        <span className="text-muted-foreground text-sm">
                            {certificates.generatedAt === null ? (
                                'The inventory has no timestamp.'
                            ) : (
                                <>
                                    as of{' '}
                                    <Time value={certificates.generatedAt} />
                                </>
                            )}
                        </span>
                    ) : null}
                </div>
            )}

            {domains.unread.length > 0 ? (
                <NotChecked
                    sources={domains.unread.map((name) => `domains of ${name}`)}
                    onRetry={domains.refetch}
                />
            ) : null}

            {denied ? (
                <InlineAlert title="Not available to your role">
                    Your role cannot read the certificate inventory. Ask someone
                    who administers the platform if you need it.
                </InlineAlert>
            ) : (
                <DataTable
                    caption="Certificates on this console node"
                    rows={rows}
                    getRowId={(row) => row.id}
                    columns={[
                        {
                            id: 'domain',
                            header: 'Domain',
                            primary: true,
                            sortable: true,
                            cell: (row) => (
                                <span className="flex min-w-0 flex-col">
                                    <span className="truncate font-mono text-sm">
                                        {row.host}
                                    </span>
                                    {row.projectName === null ? (
                                        <span className="text-muted-foreground text-xs">
                                            Project not read
                                        </span>
                                    ) : (
                                        <AppLink
                                            href={
                                                row.groupPath === null ||
                                                row.groupPath === ''
                                                    ? Groups()
                                                    : GroupsPath({
                                                          path: row.groupPath
                                                              .split('/')
                                                              .filter(
                                                                  (part) =>
                                                                      part !==
                                                                      ''
                                                              ),
                                                      })
                                            }
                                            className="text-muted-foreground truncate text-xs hover:underline"
                                        >
                                            {row.projectName}
                                        </AppLink>
                                    )}
                                </span>
                            ),
                        },
                        {
                            id: 'status',
                            header: 'Status',
                            sortable: true,
                            cell: (row) => {
                                const failure = certificateFailure(row)
                                return (
                                    <span className="flex min-w-0 flex-col">
                                        <StatusMark
                                            tone={STATUS[row.status].tone}
                                            word={STATUS[row.status].word}
                                        />
                                        {failure === null ? null : (
                                            <Tooltip content={failure.hint}>
                                                <span
                                                    tabIndex={0}
                                                    className="text-destructive max-w-48 truncate text-xs"
                                                >
                                                    {failure.word}
                                                </span>
                                            </Tooltip>
                                        )}
                                    </span>
                                )
                            },
                        },
                        {
                            id: 'issuer',
                            header: 'Issuer',
                            hideBelow: 'lg',
                            cell: (row) => (
                                <span className="flex min-w-0 flex-col">
                                    <span className="max-w-48 truncate text-sm">
                                        {row.issuer ?? '—'}
                                    </span>
                                    {row.subject === null ? null : (
                                        <span className="text-muted-foreground max-w-48 truncate text-xs">
                                            {row.subject}
                                        </span>
                                    )}
                                </span>
                            ),
                        },
                        {
                            id: 'valid',
                            header: 'Valid until',
                            sortable: true,
                            cell: (row) => {
                                if (row.notAfter === null) {
                                    return (
                                        <span className="text-muted-foreground text-sm">
                                            Not reported
                                        </span>
                                    )
                                }
                                const left = daysLeft(row.notAfter, now)
                                return (
                                    <span className="inline-flex flex-col">
                                        <Time value={row.notAfter} />
                                        <span
                                            className={
                                                left === null || left > 14
                                                    ? 'text-muted-foreground text-xs'
                                                    : left <= 0
                                                      ? 'text-destructive text-xs'
                                                      : 'text-foreground text-xs'
                                            }
                                        >
                                            {left === null
                                                ? 'Not reported'
                                                : left <= 0
                                                  ? 'Expired'
                                                  : `${String(left)} days left`}
                                        </span>
                                    </span>
                                )
                            },
                        },
                        {
                            id: 'checked',
                            header: 'Last checked',
                            align: 'end',
                            sortable: true,
                            hideBelow: 'sm',
                            cell: (row) => <Time value={row.lastCheckedAt} />,
                        },
                    ]}
                    sort={state.sort}
                    onSortChange={(sort) => {
                        set({ sort })
                    }}
                    toolbar={
                        <div className="flex flex-wrap items-center gap-3">
                            <SearchInput
                                className="max-w-xs"
                                aria-label="Search certificates"
                                placeholder="Search domain, issuer or project"
                                value={state.q}
                                onValueChange={(q) => {
                                    set({ q })
                                }}
                                debounceMs={250}
                            />
                            <SegmentedControl
                                aria-label="Certificate status"
                                value={state.status}
                                onValueChange={(status) => {
                                    set({
                                        status: status as (typeof STATUSES)[number],
                                    })
                                }}
                                options={[
                                    { value: 'all', label: 'All' },
                                    { value: 'valid', label: 'Valid' },
                                    { value: 'expiring', label: 'Expiring' },
                                    { value: 'expired', label: 'Expired' },
                                    { value: 'missing', label: 'Missing' },
                                ]}
                            />
                        </div>
                    }
                    loading={certificates.isPending}
                    notChecked={
                        certificates.notChecked.length > 0 ? (
                            <NotChecked
                                sources={['the certificate inventory']}
                                onRetry={() => void certificates.refetch()}
                            >
                                {certificates.detail ??
                                    'The fleet did not answer, so these rows are missing rather than absent.'}
                            </NotChecked>
                        ) : undefined
                    }
                    error={
                        certificates.failed ? (
                            <ReadError
                                what="the certificate inventory"
                                onRetry={() => void certificates.refetch()}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title={
                                allRows.length > 0
                                    ? 'No certificate matches'
                                    : 'No certificates found'
                            }
                            hint={
                                allRows.length > 0
                                    ? 'Clear the search or status filter to see every certificate.'
                                    : 'A certificate appears once a verified domain answers a TLS handshake. Probing checks every verified domain.'
                            }
                            action={
                                allRows.length > 0 ? (
                                    <Button variant="secondary" onClick={reset}>
                                        Clear filters
                                    </Button>
                                ) : (
                                    <Button
                                        size="sm"
                                        disabled={checking}
                                        onClick={() => {
                                            refresh.mutate({})
                                        }}
                                    >
                                        {checking
                                            ? 'Probing…'
                                            : 'Probe all certificates'}
                                    </Button>
                                )
                            }
                        />
                    }
                />
            )}

            <ManagedCertificatesSection />
            <CertificateAssignmentsSection />
            <TlsSettingsSection />
            <IssuanceSection />
            <AcmeHttp01Section />
            <CertificateAttemptsSection />

            <Panel
                title="How the fleet validates a domain"
                description="What a successful certificate check needs from this console node."
                padded
            >
                <KeyValueList
                    items={[
                        {
                            label: 'Public address',
                            value: address.loading ? (
                                <Skeleton className="h-4 w-32" />
                            ) : (
                                (address.ip ?? 'Not known yet')
                            ),
                            mono: true,
                        },
                        {
                            label: 'HTTP-01',
                            value: 'The domain resolves to this address and port 80 is open.',
                        },
                        {
                            label: 'DNS-01',
                            value: 'A DNS provider under Network → DNS whose token can write TXT records.',
                        },
                    ]}
                />
            </Panel>
        </PageFrame>
    )
}
