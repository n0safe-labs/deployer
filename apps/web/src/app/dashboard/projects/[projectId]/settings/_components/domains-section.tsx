'use client'

import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import { addProjectDomainSchema } from '@deployer/project-contracts'
import type { ProjectDomain } from '@deployer/project-contracts'

import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { EmptyState } from '@/components/dashboard/EmptyState'
import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import {
    ConfirmDestructive,
    Form,
    FormField,
    FormSheet,
} from '@/components/forms'
import { domainEndpoints } from '@/domains/domain/endpoints'
import {
    useAddProjectDomain,
    useProjectDomains,
    useRemoveProjectDomain,
    useUpdateProjectDomain,
    useVerifyProjectDomain,
} from '@/domains/domain/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'
import { AuthDashboardNetworkDns } from '@/routes'

import { CopyButton } from '../../../_components/workload/CopyButton'

import { confirmDiscardThenClose } from './discard'
import { ReadRow, ReadRows, Rows, SectionHead } from './rows'


const describe = (error: unknown): string =>
    isDefinedORPCError(error)
        ? getErrorMessage(error)
        : UNKNOWN_ORPC_ERROR_MESSAGE

/**
 * Domains — the project's own hostnames, where they are added, verified and
 * bound.
 *
 * The zone stays with the DNS workbench: this section reads it and links there
 * rather than offering a second writer (REWORK §3, one owner per fact).
 */
export function DomainsSection({
    projectId,
    project,
}: {
    projectId: string
    project: {
        baseDomain: string | null
        network: { zoneName: string | null } | null
    }
}) {
    const domains = useProjectDomains(projectId)
    const bindings = useQuery(
        domainEndpoints.getAvailableDomainsForService.queryOptions({
            input: { params: { projectId }, query: {} },
        })
    )
    const canWrite = useProjectCan(projectId, 'domain:write')
    const canVerify = useProjectCan(projectId, 'domain:verify')
    const remove = useRemoveProjectDomain()
    const update = useUpdateProjectDomain()
    const verify = useVerifyProjectDomain()

    const [adding, setAdding] = useState(false)
    const [removing, setRemoving] = useState<ProjectDomain | null>(null)

    const zone = project.network?.zoneName ?? project.baseDomain

    if (domains.error && !domains.data) {
        return (
            <PageError
                title="Could not load the project domains"
                onRetry={() => {
                    void domains.refetch()
                }}
            />
        )
    }

    const rows = domains.data ?? []
    const updatingId = update.isPending
        ? update.variables.params.domainId
        : undefined
    const verifyingId = verify.isPending
        ? verify.variables.params.domainId
        : undefined

    const bindingCount = (domainId: string): number | null => {
        const row = bindings.data?.find(
            (entry) => entry.projectDomainId === domainId
        )
        return row === undefined ? null : row.existingMappings.length
    }

    return (
        <section aria-labelledby="settings-domains" className="space-y-6">
            <SectionHead
                id="settings-domains"
                title="Domains"
                description="Hostnames this project owns. A service binds a subdomain of a verified domain; the zone itself is managed with the DNS provider."
                actions={
                    canWrite ? (
                        <Button
                            size="sm"
                            onClick={() => {
                                setAdding(true)
                            }}
                        >
                            <Plus className="mr-1.5 size-4" aria-hidden />
                            Add domain
                        </Button>
                    ) : undefined
                }
            />

            <ReadRows>
                <ReadRow
                    label="Provider zone"
                    value={zone ?? 'None attached'}
                    mono={zone !== null}
                    hint={
                        zone === null
                            ? 'Add a provider and a zone under Network → DNS.'
                            : undefined
                    }
                    action={
                        <AuthDashboardNetworkDns.Link
                            search={{ tab: 'zones' }}
                            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm underline underline-offset-4"
                        >
                            Manage the zone
                            <ArrowUpRight className="size-3" aria-hidden />
                        </AuthDashboardNetworkDns.Link>
                    }
                />
                <ReadRow
                    label="Attached domains"
                    value={String(rows.length)}
                    hint={
                        rows.length === 0
                            ? 'No domain is attached to this project.'
                            : undefined
                    }
                />
            </ReadRows>

            {bindings.error && !bindings.data ? (
                <p className="text-muted-foreground text-sm">
                    Service bindings could not be loaded — the counts below are
                    unknown, not zero.{' '}
                    <Button
                        variant="link"
                        size="sm"
                        className="h-auto p-0"
                        onClick={() => {
                            void bindings.refetch()
                        }}
                    >
                        Retry
                    </Button>
                </p>
            ) : null}

            {domains.isLoading ? (
                <DeferredLoading busy shape="table" rows={3} />
            ) : rows.length === 0 ? (
                <EmptyState
                    title="No domain attached"
                    reason="A verified domain lets this project's services answer on a hostname you own."
                    action={{
                        label: 'Add domain',
                        onClick: () => {
                            setAdding(true)
                        },
                        can: canWrite,
                    }}
                />
            ) : (
                <Rows>
                    {rows.map((domain) => {
                        const bound = bindingCount(domain.id)
                        return (
                            <div
                                key={domain.id}
                                className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3"
                            >
                                <div className="min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-mono text-sm break-all">
                                            {domain.domain}
                                        </span>
                                        <Status
                                            model="verification"
                                            value={domain.verificationStatus}
                                        />
                                        {domain.isPrimary ? (
                                            <Badge variant="secondary">
                                                Primary
                                            </Badge>
                                        ) : null}
                                    </div>
                                    <p className="text-muted-foreground text-xs">
                                        {bound === null
                                            ? 'Service bindings unknown'
                                            : bound === 0
                                              ? 'No service bound'
                                              : `${String(bound)} service ${bound === 1 ? 'binding' : 'bindings'}`}
                                        {' · added '}
                                        <Time iso={domain.createdAt} />
                                    </p>
                                    {domain.verificationStatus === 'pending' ? (
                                        <p className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
                                            <span>
                                                TXT value
                                                {domain.dnsRecordChecked
                                                    ? ' (record seen)'
                                                    : ''}
                                                :
                                            </span>
                                            <code className="font-mono break-all">
                                                {domain.verificationToken}
                                            </code>
                                            <CopyButton
                                                value={domain.verificationToken}
                                                label="Copy the verification token"
                                            />
                                        </p>
                                    ) : null}
                                </div>
                                <div className="flex flex-wrap items-center gap-1">
                                    {domain.verificationStatus !== 'verified' &&
                                    canVerify ? (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            disabled={
                                                verifyingId === domain.id
                                            }
                                            onClick={() => {
                                                void verify
                                                    .mutateAsync({
                                                        params: {
                                                            projectId,
                                                            domainId: domain.id,
                                                        },
                                                        // The write contract derives an
                                                        // update body from the entity; the
                                                        // route reads the params only.
                                                        body: {},
                                                    })
                                                    .then((result) => {
                                                        if (result.success) {
                                                            toast.success(
                                                                result.message
                                                            )
                                                        } else {
                                                            toast.error(
                                                                result.message
                                                            )
                                                        }
                                                    })
                                                    .catch(
                                                        (error: unknown) => {
                                                            toast.error(
                                                                'Verification failed',
                                                                {
                                                                    description:
                                                                        describe(
                                                                            error
                                                                        ),
                                                                }
                                                            )
                                                        }
                                                    )
                                            }}
                                        >
                                            {verifyingId === domain.id
                                                ? 'Checking…'
                                                : 'Verify now'}
                                        </Button>
                                    ) : null}
                                    {domain.isPrimary || !canWrite ? null : (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            disabled={
                                                updatingId === domain.id
                                            }
                                            onClick={() => {
                                                void update
                                                    .mutateAsync({
                                                        params: {
                                                            projectId,
                                                            domainId: domain.id,
                                                        },
                                                        body: {
                                                            isPrimary: true,
                                                        },
                                                    })
                                                    .then(() => {
                                                        toast.success(
                                                            `${domain.domain} is now the primary domain`
                                                        )
                                                    })
                                                    .catch(
                                                        (error: unknown) => {
                                                            toast.error(
                                                                'Could not change the primary domain',
                                                                {
                                                                    description:
                                                                        describe(
                                                                            error
                                                                        ),
                                                                }
                                                            )
                                                        }
                                                    )
                                            }}
                                        >
                                            Make primary
                                        </Button>
                                    )}
                                    {canWrite ? (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className="text-destructive hover:text-destructive"
                                            onClick={() => {
                                                setRemoving(domain)
                                            }}
                                        >
                                            Remove
                                        </Button>
                                    ) : null}
                                </div>
                            </div>
                        )
                    })}
                </Rows>
            )}

            {adding ? (
                <AddDomainSheet
                    projectId={projectId}
                    onClose={() => {
                        setAdding(false)
                    }}
                />
            ) : null}

            {removing ? (
                <ConfirmDestructive
                    level="consequence"
                    open
                    onOpenChange={(open) => {
                        if (!open) setRemoving(null)
                    }}
                    title="Remove domain"
                    objectName={removing.domain}
                    consequence="stops serving service URLs on this domain. Services bound to it lose their address; DNS records you created at the provider are untouched."
                    confirmLabel="Remove domain"
                    pending={remove.isPending}
                    onConfirm={async () => {
                        await remove
                            .mutateAsync({
                                params: {
                                    projectId,
                                    domainId: removing.id,
                                },
                            })
                            .then((result) => {
                                setRemoving(null)
                                toast.success(result.message)
                            })
                    }}
                />
            ) : null}
        </section>
    )
}

/**
 * Add a domain. A form in a sheet, never a dialog; the verification record the
 * server returns is shown in place so the operator leaves with what they need.
 */
function AddDomainSheet({
    projectId,
    onClose,
}: {
    projectId: string
    onClose: () => void
}) {
    const add = useAddProjectDomain()
    const [domain, setDomain] = useState('')
    const [primary, setPrimary] = useState(false)
    const [failure, setFailure] = useState<string | null>(null)
    const [created, setCreated] = useState<{
        recordName: string
        recordValue: string
        verified: boolean
    } | null>(null)

    const domainError = addProjectDomainSchema.shape.domain.safeParse(
        domain.trim()
    )

    async function submit() {
        setFailure(null)
        if (!domainError.success) return
        try {
            const result = await add.mutateAsync({
                params: { projectId },
                body: {
                    domain: domainError.data,
                    isPrimary: primary,
                },
            })
            setCreated({
                recordName:
                    result.projectDomain.verificationInstructions.recordName,
                recordValue:
                    result.projectDomain.verificationInstructions.recordValue,
                verified:
                    result.projectDomain.verificationStatus === 'verified',
            })
        } catch (error) {
            setFailure(describe(error))
        }
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            pending={add.isPending}
            title={created === null ? 'Add a domain' : 'Domain added'}
            description={
                created === null
                    ? 'The domain belongs to this project. Verification is a TXT record the server checks on save.'
                    : 'Point the record at the value below, then verify. The check also runs on its own.'
            }
            guard={
                created === null
                    ? {
                          initial: { domain: '', primary: false },
                          current: { domain, primary },
                      }
                    : undefined
            }
            onDiscard={
                created === null
                    ? () => {
                          confirmDiscardThenClose(onClose)
                      }
                    : undefined
            }
        >
            {created === null ? (
                <Form onSubmit={() => void submit()} pending={add.isPending}>
                    <div className="space-y-4">
                        <FormField
                            label="Domain"
                            hint="A hostname you own, without a path or a wildcard: example.com."
                            required
                            disabled={add.isPending}
                            error={
                                domain.trim() === '' || domainError.success
                                    ? undefined
                                    : domainError.error.issues[0]?.message
                            }
                        >
                            <Input
                                value={domain}
                                autoComplete="off"
                                spellCheck={false}
                                disabled={add.isPending}
                                placeholder="example.com"
                                onChange={(event) => {
                                    setDomain(event.target.value)
                                }}
                            />
                        </FormField>
                        <FormField
                            label="Make it the primary domain"
                            hint="Used when a service does not pick a domain itself."
                            disabled={add.isPending}
                        >
                            <Switch
                                checked={primary}
                                disabled={add.isPending}
                                onCheckedChange={setPrimary}
                            />
                        </FormField>

                        {failure === null ? null : (
                            <p role="alert" className="text-destructive text-sm">
                                {failure}
                            </p>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                            <Button
                                type="button"
                                variant="outline"
                                disabled={add.isPending}
                                onClick={onClose}
                            >
                                Cancel
                            </Button>
                            <Button
                                type="submit"
                                disabled={add.isPending || !domainError.success}
                            >
                                {add.isPending ? 'Adding…' : 'Add domain'}
                            </Button>
                        </div>
                    </div>
                </Form>
            ) : (
                <div className="space-y-4">
                    {created.verified ? (
                        <p className="text-sm">
                            The server already verified this domain.
                        </p>
                    ) : (
                        <>
                            <p className="text-sm">
                                Add this TXT record at your DNS provider:
                            </p>
                            <dl className="space-y-2 text-sm">
                                <div className="flex flex-wrap items-center gap-2">
                                    <dt className="text-muted-foreground w-20">
                                        Name
                                    </dt>
                                    <dd className="flex items-center gap-1 font-mono text-xs">
                                        {created.recordName}
                                        <CopyButton
                                            value={created.recordName}
                                            label="Copy the record name"
                                        />
                                    </dd>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <dt className="text-muted-foreground w-20">
                                        Value
                                    </dt>
                                    <dd className="flex items-center gap-1 font-mono text-xs">
                                        {created.recordValue}
                                        <CopyButton
                                            value={created.recordValue}
                                            label="Copy the record value"
                                        />
                                    </dd>
                                </div>
                            </dl>
                        </>
                    )}
                    <div className="flex justify-end pt-2">
                        <Button type="button" onClick={onClose}>
                            Done
                        </Button>
                    </div>
                </div>
            )}
        </FormSheet>
    )
}
