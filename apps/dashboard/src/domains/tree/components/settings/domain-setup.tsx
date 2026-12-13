'use client'

import { Plus } from 'lucide-react'
import { useState } from 'react'

import type {
    NetworkCertificate,
    ProjectDomainRow,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    CopyButton,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    SkeletonRows,
    StatusMark,
    Switch,
    TextInput,
    Time,
    Tooltip,
} from '@deployer/ui/dashboard'

import { useCertificates } from '@/domains/certificates/hooks'
import {
    certificateFailure,
    STATUS,
    daysLeft,
} from '@/domains/certificates/model'
import {
    useCreateDnsRecord,
    useNetworkDnsRecordCheck,
    useInspectDomain,
} from '@/domains/network/hooks'
import { useService } from '@/domains/services/hooks'
import { groupById } from '@/domains/tree/core/path'
import { resolveSetting } from '@/domains/tree/settings-previews/settings'
import { setSetting } from '@/domains/tree/core/state'
import { AppLink } from '@/lib/nav/app-link'
import { useNow } from '@/lib/state/use-now'
import { NetworkProviders } from '@/routes'

import {
    useAddProjectDomain,
    useDnsAccounts,
    useGroupDomainRows,
    useRemoveProjectDomain,
    useServiceAddressWrites,
    useVerifyProjectDomain,
} from './use-domain-setup'

import type { SchemaEditorContext } from './types'
import type { GroupNode, TreeState } from '../../core/types'

/**
 * The Domains and DNS page, below the two settings that name the domain and its account.
 *
 * Real: the domain rows (`groups.domains`), the DNS accounts (`network.dnsProviders`), the
 * zone/delegation read (`network.inspectDomain`) and the TXT read (`network.dnsRecordCheck`).
 * The add / verify / remove writes go to the project domain routes the project service already
 * implements; the BFF does not publish them yet, so the hook names them and the failure is the
 * server's own 404 until the route lands.
 */

const DOMAIN =
    /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i

/** The nearest group that is a real project: the API stores domains on the project. */
function projectGroupOf(
    state: TreeState,
    groupId: string
): GroupNode | undefined {
    let current: GroupNode | undefined = groupById(state, groupId)
    while (current?.projectId === null) {
        current =
            current.parentId === null
                ? undefined
                : groupById(state, current.parentId)
    }
    return current
}

function stringSetting(state: TreeState, nodeId: string, key: string): string {
    const resolved = resolveSetting(state, nodeId, key)
    return resolved !== null && typeof resolved.value === 'string'
        ? resolved.value.trim()
        : ''
}

export function DomainSetup({ ctx }: { ctx: SchemaEditorContext }) {
    const { state, nodeId, isGroup, readOnly } = ctx
    if (!isGroup) return null

    const domain = stringSetting(state, nodeId, 'domains.domain')
    const providerId = stringSetting(state, nodeId, 'domains.dnsProvider')
    const project = projectGroupOf(state, nodeId)

    return (
        <div className="-mx-4 mt-4 border-t border-border bg-muted/20 px-4 py-4">
            <div className="space-y-4">
                <DomainRecords
                    ctx={ctx}
                    domain={domain}
                    providerId={providerId}
                    projectId={project?.projectId ?? null}
                    readOnly={readOnly}
                />
                <ServiceAddresses ctx={ctx} readOnly={readOnly} />
            </div>
        </div>
    )
}

// ── The platform's domain rows ───────────────────────────────────────────────

function DomainRecords({
    ctx,
    domain,
    providerId,
    projectId,
    readOnly,
}: {
    ctx: SchemaEditorContext
    domain: string
    providerId: string
    projectId: string | null
    readOnly: boolean
}) {
    const rows = useGroupDomainRows(ctx.nodeId)
    const certificates = useCertificates()
    const accounts = useDnsAccounts()
    const add = useAddProjectDomain(projectId ?? '')
    const verify = useVerifyProjectDomain(projectId ?? '')
    const remove = useRemoveProjectDomain(projectId ?? '')

    const certificateByDomain = new Map(
        certificates.rows.map((certificate) => [
            certificate.projectDomainId,
            certificate,
        ])
    )

    const [adding, setAdding] = useState(false)
    const [draft, setDraft] = useState('')
    const [primary, setPrimary] = useState(false)
    const [failure, setFailure] = useState<string | null>(null)
    const [created, setCreated] = useState<null | {
        recordName: string
        recordValue: string
        instructions: string
    }>(null)
    const [removing, setRemoving] = useState<ProjectDomainRow | null>(null)

    const account =
        accounts.data?.providers.find((entry) => entry.id === providerId) ??
        null
    const providers = accounts.data?.providers ?? []
    const unread =
        accounts.isError || accounts.data?.notChecked.includes('dnsProviders')

    function openAdd() {
        setDraft(domain)
        setPrimary(false)
        setFailure(null)
        setCreated(null)
        setAdding(true)
    }

    async function submit() {
        setFailure(null)
        if (projectId === null) {
            setFailure(
                'This group is not backed by a project, so a domain cannot be owned here.'
            )
            return
        }
        const name = draft.trim().toLowerCase()
        if (!DOMAIN.test(name)) {
            setFailure('Enter a domain such as example.com.')
            return
        }
        try {
            const result = await add.mutateAsync({
                domain: name,
                isPrimary: primary,
            })
            setCreated({
                recordName: result.recordName,
                recordValue: result.recordValue,
                instructions: result.instructions,
            })
            // The group names the domain it answers on; leave an existing name alone.
            if (domain === '') {
                ctx.apply(
                    (current) =>
                        setSetting(current, ctx.nodeId, 'domains.domain', name),
                    `Set the domain to ${name}`
                )
            }
        } catch (error) {
            setFailure(errorMessage(error))
        }
    }

    const cannotWrite = readOnly || projectId === null

    return (
        <Panel
            title="Platform domain"
            meta={
                rows.data === undefined
                    ? undefined
                    : String(rows.data.domains.length)
            }
            actions={
                <Button size="sm" disabled={cannotWrite} onClick={openAdd}>
                    Add domain
                </Button>
            }
            description="A domain the platform records for this project. Services bind a subdomain of a verified domain."
        >
            {projectId === null ? (
                <div className="p-4">
                    <InlineAlert
                        tone="info"
                        title="This group is not backed by a project"
                    >
                        Domains belong to a project. Create the project-backed
                        group (or move this group under one) before adding a
                        domain.
                    </InlineAlert>
                </div>
            ) : null}

            {domain === '' ? (
                <div className="p-4">
                    <InlineAlert tone="info" title="No domain is set above">
                        Set a domain on the line above, then add it here so the
                        platform can check it and services can use it.
                    </InlineAlert>
                </div>
            ) : null}

            <div className="border-border border-b px-4 py-3 text-sm">
                <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-muted-foreground">DNS account</span>
                    {providerId === '' ? (
                        <span>
                            None chosen. Set one above so records can be
                            written.
                        </span>
                    ) : accounts.isPending ? (
                        <span>Reading the DNS accounts…</span>
                    ) : account === null ? (
                        <span>
                            {unread
                                ? 'The chosen account could not be read.'
                                : 'The chosen account is no longer connected.'}{' '}
                            <AppLink
                                href={NetworkProviders()}
                                className="font-medium underline underline-offset-2"
                            >
                                Manage accounts
                            </AppLink>
                        </span>
                    ) : (
                        <>
                            <span className="font-medium">{account.name}</span>
                            <StatusMark
                                tone={
                                    account.status === 'connected'
                                        ? 'live'
                                        : account.status === 'error'
                                          ? 'fault'
                                          : 'idle'
                                }
                                word={account.status}
                            />
                        </>
                    )}
                </p>
                {providers.length === 0 && !accounts.isPending ? (
                    <p className="text-muted-foreground mt-1">
                        {unread ? (
                            'The DNS accounts could not be read, so none is listed. This is not the same as none being connected.'
                        ) : (
                            <>
                                No DNS account is connected.{' '}
                                <AppLink
                                    href={NetworkProviders()}
                                    className="font-medium underline underline-offset-2"
                                >
                                    Connect one
                                </AppLink>{' '}
                                to let the platform write the records it needs.
                            </>
                        )}
                    </p>
                ) : null}
            </div>

            {rows.isPending ? (
                <SkeletonRows rows={2} />
            ) : rows.isError && rows.data === undefined ? (
                <div className="p-4">
                    <ReadError
                        what="the domains"
                        onRetry={() => void rows.refetch()}
                    />
                </div>
            ) : rows.data.domains.length === 0 ? (
                <div className="p-4">
                    <p className="text-muted-foreground text-sm">
                        The platform records no domain for this project yet.
                        Adding one returns the TXT record to publish.
                    </p>
                </div>
            ) : (
                <ul className="divide-border divide-y">
                    {rows.data.domains.map((row) => (
                        <DomainRow
                            key={row.id}
                            row={row}
                            providerId={providerId}
                            certificate={
                                certificateByDomain.get(row.id) ?? null
                            }
                            certificateUnread={certificates.notChecked.includes(
                                'certificates'
                            )}
                            certificateDenied={certificates.denied.includes(
                                'certificates'
                            )}
                            verifying={
                                verify.isPending && verify.variables === row.id
                            }
                            removing={
                                remove.isPending && remove.variables === row.id
                            }
                            disabled={cannotWrite}
                            onVerify={() => {
                                verify.mutate(row.id)
                            }}
                            onRemove={() => {
                                setRemoving(row)
                            }}
                        />
                    ))}
                </ul>
            )}

            <FormSheet
                open={adding}
                onOpenChange={(next) => {
                    setAdding(next)
                    if (!next) {
                        setCreated(null)
                        setFailure(null)
                    }
                }}
                title={
                    created === null
                        ? 'Add a domain'
                        : 'Publish the verification record'
                }
                description={
                    created === null
                        ? 'The domain belongs to this project. Adding it returns the one TXT record the platform checks.'
                        : 'Add this record at your DNS provider. The platform also checks it on its own after you add it.'
                }
                submitLabel={created === null ? 'Add domain' : 'Done'}
                pending={add.pending}
                error={failure ?? undefined}
                onSubmit={() => {
                    if (created === null) void submit()
                    else setAdding(false)
                }}
            >
                {created === null ? (
                    <div className="space-y-4">
                        <Field
                            label="Domain"
                            hint="A hostname you own, without a path or a wildcard."
                            required
                        >
                            <TextInput
                                value={draft}
                                onChange={(event) => {
                                    setDraft(event.target.value)
                                }}
                                placeholder="example.com"
                                autoComplete="off"
                                spellCheck={false}
                                mono
                            />
                        </Field>
                        <Field
                            label="Make it the primary domain"
                            hint="Used when a service does not pick a domain itself."
                            optional
                        >
                            <Switch
                                checked={primary}
                                onCheckedChange={setPrimary}
                            />
                        </Field>
                    </div>
                ) : (
                    <div className="space-y-4">
                        <dl className="space-y-2 text-sm">
                            <div className="flex flex-wrap items-center gap-2">
                                <dt className="text-muted-foreground w-16">
                                    Type
                                </dt>
                                <dd className="font-mono text-xs">TXT</dd>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <dt className="text-muted-foreground w-16">
                                    Name
                                </dt>
                                <dd className="flex min-w-0 items-center gap-1 font-mono text-xs break-all">
                                    {created.recordName}
                                    <CopyButton
                                        value={created.recordName}
                                        label="the record name"
                                    />
                                </dd>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <dt className="text-muted-foreground w-16">
                                    Value
                                </dt>
                                <dd className="flex min-w-0 items-center gap-1 font-mono text-xs break-all">
                                    {created.recordValue}
                                    <CopyButton
                                        value={created.recordValue}
                                        label="the record value"
                                    />
                                </dd>
                            </div>
                        </dl>
                        {created.instructions === '' ? null : (
                            <p className="text-muted-foreground text-sm">
                                {created.instructions}
                            </p>
                        )}
                        <p className="text-muted-foreground text-sm">
                            After the record answers, press Verify now on the
                            row. Verification also retries on its own.
                        </p>
                    </div>
                )}
            </FormSheet>

            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoving(null)
                }}
                title={`Remove ${removing?.domain ?? 'this domain'}?`}
                consequence="Services bound to this domain lose their address. DNS records you created at the provider are untouched."
                confirmLabel="Remove domain"
                pending={remove.pending}
                onConfirm={() => {
                    if (removing === null) return
                    remove.mutate(removing.id, {
                        onSuccess: () => {
                            setRemoving(null)
                        },
                    })
                }}
            />
        </Panel>
    )
}

/** One project domain, its record and the two actions that make it usable. */
function DomainRow({
    row,
    providerId,
    certificate,
    certificateUnread,
    certificateDenied,
    verifying,
    removing,
    disabled,
    onVerify,
    onRemove,
}: {
    row: ProjectDomainRow
    providerId: string
    /** The last probe of this domain, when the inventory has one. */
    certificate: NetworkCertificate | null
    /** True when the inventory did not answer: no row is not "no certificate". */
    certificateUnread: boolean
    /** True when this caller may not read the inventory. */
    certificateDenied: boolean
    verifying: boolean
    removing: boolean
    disabled: boolean
    onVerify: () => void
    onRemove: () => void
}) {
    const state =
        row.verification === 'verified'
            ? { tone: 'live' as const, word: 'Verified' }
            : row.verification === 'failed'
              ? { tone: 'fault' as const, word: 'Failed' }
              : { tone: 'motion' as const, word: 'Waiting for the record' }
    const now = useNow()
    const failure =
        certificate === null ? null : certificateFailure(certificate)
    const left =
        certificate?.notAfter === null || certificate?.notAfter === undefined
            ? null
            : daysLeft(certificate.notAfter, now)

    return (
        <li className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="font-mono text-sm break-all">
                        {row.domain}
                    </span>
                    {row.primary ? <Badge>Primary</Badge> : null}
                    <StatusMark tone={state.tone} word={state.word} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {row.verification === 'pending' ? (
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={verifying}
                            disabled={disabled}
                            onClick={onVerify}
                        >
                            Verify now
                        </Button>
                    ) : null}
                    <Button
                        size="sm"
                        variant="quiet"
                        loading={removing}
                        disabled={disabled}
                        onClick={onRemove}
                    >
                        Remove
                    </Button>
                </div>
            </div>

            {row.verification === 'verified' ? (
                <div className="space-y-2">
                    <p className="text-muted-foreground text-sm">
                        Services can bind a subdomain now.
                        {row.verifiedAt === null ? null : (
                            <>
                                {' '}
                                Verified <Time value={row.verifiedAt} />.
                            </>
                        )}
                    </p>
                    {certificateDenied ? (
                        <p className="text-muted-foreground text-sm">
                            Your role cannot read the certificate inventory, so
                            this domain&rsquo;s certificate state is hidden.
                        </p>
                    ) : certificateUnread ? (
                        <p className="text-muted-foreground text-sm">
                            The certificate inventory was not read, so this
                            domain&rsquo;s certificate state is unknown.
                        </p>
                    ) : certificate === null ? (
                        <p className="text-muted-foreground text-sm">
                            No certificate has been probed for this domain yet.
                            Probe the inventory from Network &rarr;
                            Certificates.
                        </p>
                    ) : (
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                            <StatusMark
                                tone={STATUS[certificate.status].tone}
                                word={STATUS[certificate.status].word}
                            />
                            {certificate.notAfter === null ? null : (
                                <span className="text-muted-foreground">
                                    {left === null
                                        ? `Valid until ${certificate.notAfter}`
                                        : left <= 0
                                          ? 'Expired'
                                          : `${String(left)} days left`}
                                </span>
                            )}
                            {failure === null ? null : (
                                <Tooltip content={failure.hint}>
                                    <span
                                        tabIndex={0}
                                        className="text-destructive"
                                    >
                                        {failure.word}
                                    </span>
                                </Tooltip>
                            )}
                        </div>
                    )}
                </div>
            ) : (
                <VerificationRecord row={row} providerId={providerId} />
            )}
        </li>
    )
}

/** The exact TXT record, and whether this DNS account already answers with it. */
function VerificationRecord({
    row,
    providerId,
}: {
    row: ProjectDomainRow
    providerId: string
}) {
    const recordName = `_deployer-verify.${row.domain}`
    const create = useCreateDnsRecord()
    const inspect = useInspectDomain(
        { providerId, domain: row.domain },
        providerId !== '' && row.verification === 'pending'
    )
    const check = useNetworkDnsRecordCheck(
        {
            providerId,
            zoneId: inspect.data?.zone?.id ?? '',
            recordName,
            recordType: 'TXT',
            recordContent: row.verificationToken,
        },
        inspect.data?.zone !== null && inspect.data?.zone !== undefined
    )

    return (
        <div className="space-y-2 text-sm">
            <p className="text-muted-foreground">
                Publish this TXT record at the DNS provider, then verify. The
                platform also retries on its own.
            </p>
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground w-16">Name</span>
                <code className="font-mono text-xs break-all">
                    {recordName}
                </code>
                <CopyButton value={recordName} label="the record name" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground w-16">Value</span>
                <code className="font-mono text-xs break-all">
                    {row.verificationToken}
                </code>
                <CopyButton
                    value={row.verificationToken}
                    label="the record value"
                />
            </div>
            {providerId === '' ? (
                <p className="text-muted-foreground">
                    Choose a DNS account above to check the record from here.
                </p>
            ) : inspect.isError ? (
                <p className="text-muted-foreground">
                    The chosen account’s zone could not be read, so the record
                    was not checked.
                </p>
            ) : inspect.data === undefined ? (
                <p className="text-muted-foreground">
                    Reading the chosen account’s zone…
                </p>
            ) : inspect.data.zone === null ? (
                <p className="text-muted-foreground">
                    This account has no zone for the name. Write the record
                    wherever the domain’s DNS is served.
                </p>
            ) : check.isPending ? (
                <p className="text-muted-foreground">Checking the record…</p>
            ) : check.data === undefined ? null : check.data.matchesContent ===
              true ? (
                <p className="text-live">The TXT record is published.</p>
            ) : check.data.exists === true ? (
                <p className="text-fault">
                    A TXT record exists at that name, but its value is not this
                    token.
                </p>
            ) : (
                <p className="text-muted-foreground">
                    No TXT record at that name yet.{' '}
                    <button
                        type="button"
                        className="font-medium underline underline-offset-2"
                        onClick={() => void check.refetch()}
                    >
                        Check again
                    </button>
                </p>
            )}
            {inspect.data?.zone !== null &&
            inspect.data?.zone !== undefined &&
            check.data?.matchesContent !== true ? (
                <Button
                    size="sm"
                    loading={create.pending}
                    onClick={() => {
                        const zone = inspect.data?.zone
                        if (zone === null || zone === undefined) return
                        create.mutate(
                            {
                                providerId,
                                zoneId: zone.id,
                                type: 'TXT',
                                name: recordName,
                                content: row.verificationToken,
                            },
                            {
                                onSuccess: () => {
                                    void check.refetch()
                                },
                            }
                        )
                    }}
                >
                    Publish it for me
                </Button>
            ) : null}
        </div>
    )
}

// ── Attach / detach a domain on a service ───────────────────────────────────

function ServiceAddresses({
    ctx,
    readOnly,
}: {
    ctx: SchemaEditorContext
    readOnly: boolean
}) {
    const services = ctx.state.services.filter(
        (service) => service.groupId === ctx.nodeId
    )
    const [serviceId, setServiceId] = useState('')

    if (services.length === 0) {
        return (
            <Panel
                title="Service addresses"
                description="A domain is attached to a service here, or on the service's own page."
            >
                <div className="p-4">
                    <p className="text-muted-foreground text-sm">
                        This group has no service yet.
                    </p>
                </div>
            </Panel>
        )
    }

    const chosen =
        services.find((service) => service.id === serviceId) ?? services[0]

    return (
        <Panel
            title="Service addresses"
            description="Attach a verified domain to a service in this group, or remove one."
            actions={
                <Select
                    aria-label="Service"
                    className="w-56"
                    value={chosen?.id ?? ''}
                    onValueChange={setServiceId}
                    options={services.map((service) => ({
                        value: service.id,
                        label: service.name,
                    }))}
                />
            }
        >
            {chosen === undefined ? null : (
                <ServiceAddressEditor
                    key={chosen.id}
                    serviceId={chosen.id}
                    readOnly={readOnly}
                />
            )}
        </Panel>
    )
}

function ServiceAddressEditor({
    serviceId,
    readOnly,
}: {
    serviceId: string
    readOnly: boolean
}) {
    const service = useService(serviceId)
    const writes = useServiceAddressWrites(serviceId)
    const [adding, setAdding] = useState(false)
    const [domainId, setDomainId] = useState('')
    const [subdomain, setSubdomain] = useState('')
    const [basePath, setBasePath] = useState('')
    const [primary, setPrimary] = useState(false)
    const [removing, setRemoving] = useState<null | {
        id: string
        url: string
    }>(null)
    const data = service.data
    const pathError =
        basePath.trim() !== '' && !basePath.trim().startsWith('/')
            ? 'Start the path with a slash, like /api.'
            : undefined

    if (service.isPending) return <SkeletonRows rows={2} />
    if (data === undefined) {
        return (
            <div className="p-4">
                <ReadError
                    what="this service’s addresses"
                    onRetry={() => void service.refetch()}
                />
            </div>
        )
    }

    const unreadDomains = data.notChecked.includes('domains')
    const unreadProjectDomains = data.notChecked.includes('projectDomains')
    const attachable = data.attachableDomains

    return (
        <div className="space-y-3 p-4">
            {attachable.length === 0 ? (
                unreadProjectDomains ? (
                    <InlineAlert
                        tone="warn"
                        title="Verified domains could not be read"
                    >
                        A domain may be available; this is not the same as none.
                        Read the service again before adding an address.
                    </InlineAlert>
                ) : (
                    <InlineAlert tone="info" title="No verified domain to bind">
                        Add and verify a domain above first. Only verified
                        domains can back an address.
                    </InlineAlert>
                )
            ) : null}

            {unreadDomains ? (
                <p className="text-muted-foreground text-sm">
                    The current addresses could not be read.
                </p>
            ) : data.domains.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    This service has no address yet.
                </p>
            ) : (
                <ul className="divide-border divide-y">
                    {data.domains.map((address) => (
                        <li
                            key={address.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2"
                        >
                            <div className="min-w-0">
                                <p className="font-mono text-sm break-all">
                                    {address.url}
                                </p>
                                <p className="text-muted-foreground text-xs">
                                    {address.domain}
                                    {address.subdomain === null
                                        ? ''
                                        : ` · ${address.subdomain}`}
                                    {address.basePath === null
                                        ? ''
                                        : ` · ${address.basePath}`}
                                    {address.primary ? ' · primary' : ''}
                                </p>
                            </div>
                            <Button
                                size="sm"
                                variant="quiet"
                                disabled={readOnly || writes.detach.pending}
                                onClick={() => {
                                    setRemoving({
                                        id: address.id,
                                        url: address.url,
                                    })
                                }}
                            >
                                Remove
                            </Button>
                        </li>
                    ))}
                </ul>
            )}

            <div className="flex justify-end">
                <Button
                    size="sm"
                    variant="secondary"
                    iconStart={<Plus aria-hidden />}
                    disabled={readOnly || attachable.length === 0}
                    onClick={() => {
                        setAdding(true)
                    }}
                >
                    Add address
                </Button>
            </div>

            <FormSheet
                open={adding}
                onOpenChange={(next) => {
                    setAdding(next)
                    if (!next) {
                        setDomainId('')
                        setSubdomain('')
                        setBasePath('')
                        setPrimary(false)
                    }
                }}
                title="Add an address"
                description="Choose a verified domain, then a subdomain or path. TLS is issued automatically."
                submitLabel="Add address"
                pending={writes.attach.pending}
                submitDisabled={domainId === '' || pathError !== undefined}
                error={
                    writes.attach.error === null
                        ? undefined
                        : errorMessage(writes.attach.error)
                }
                onSubmit={(event) => {
                    event.preventDefault()
                    if (domainId === '') return
                    const path = basePath.trim()
                    if (path !== '' && !path.startsWith('/')) return
                    writes.attach.mutate(
                        {
                            projectDomainId: domainId,
                            subdomain:
                                subdomain.trim() === ''
                                    ? null
                                    : subdomain.trim(),
                            basePath: path === '' ? null : path,
                            isPrimary: primary,
                        },
                        {
                            onSuccess: () => {
                                setAdding(false)
                                setDomainId('')
                                setSubdomain('')
                                setBasePath('')
                                setPrimary(false)
                            },
                        }
                    )
                }}
            >
                <div className="space-y-4">
                    <Field
                        label="Domain"
                        hint={
                            unreadProjectDomains
                                ? 'Verified domains could not be fully read.'
                                : undefined
                        }
                        required
                    >
                        <Select
                            value={domainId}
                            onValueChange={setDomainId}
                            placeholder="Choose a verified domain"
                            options={attachable.map((entry) => ({
                                value: entry.id,
                                label: entry.domain,
                            }))}
                        />
                    </Field>
                    <Field
                        label="Subdomain"
                        hint="Leave empty to use the domain itself."
                        optional
                    >
                        <TextInput
                            value={subdomain}
                            onChange={(event) => {
                                setSubdomain(event.target.value)
                            }}
                            mono
                            placeholder="api"
                            autoComplete="off"
                        />
                    </Field>
                    <Field
                        label="Path"
                        hint="Like /api, to share one address between services."
                        error={pathError}
                        optional
                    >
                        <TextInput
                            value={basePath}
                            onChange={(event) => {
                                setBasePath(event.target.value)
                            }}
                            mono
                            placeholder="/api"
                            autoComplete="off"
                        />
                    </Field>
                    <Field label="Make it the primary address" optional>
                        <Switch
                            checked={primary}
                            onCheckedChange={setPrimary}
                        />
                    </Field>
                </div>
            </FormSheet>

            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoving(null)
                }}
                title={`Remove ${removing?.url ?? 'this address'}?`}
                consequence="The address stops answering. The domain and its DNS records stay."
                confirmLabel="Remove address"
                pending={writes.detach.pending}
                onConfirm={() => {
                    if (removing === null) return
                    writes.detach.mutate(removing.id, {
                        onSuccess: () => {
                            setRemoving(null)
                        },
                    })
                }}
            />
        </div>
    )
}
