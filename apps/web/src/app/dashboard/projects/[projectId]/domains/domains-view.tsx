'use client'

import { Globe, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Table,
    TableBody,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState, PageSkeleton } from '@/components/dashboard'
import {
    useAddProjectDomain,
    useProjectDomains,
    useRemoveProjectDomain,
    useUpdateProjectDomain,
    useVerifyProjectDomain,
} from '@/domains/domain/hooks'
import { useProject } from '@/domains/project/hooks'
import { getErrorMessage, isDefinedORPCError } from '@/lib/orpc/typed-errors'
import { AuthDashboardProjectsProjectIdDomains } from '@/routes'
import { useParams } from '@/routes/hooks'

import {
    AddDomainDialog,
    type AddDomainValues,
} from '../../_components/domains/AddDomainDialog'
import {
    ChangePrimaryDomainDialog,
    RemoveDomainDialog,
} from '../../_components/domains/DomainDialogs'
import { DomainSetupDialog } from '../../_components/domains/DomainVerificationSteps'
import {
    ProjectDomainRow,
    type ProjectDomain,
} from '../../_components/domains/ProjectDomainRow'
import { InlineError } from '../../_components/workload/WorkloadStates'

const messageFor = (err: unknown, fallback: string): string =>
    isDefinedORPCError(err) ? getErrorMessage(err, fallback) : fallback

interface SetupTarget {
    id: string
    domain: string
    method: string
    token: string | null
    status: string
    instructions?: string
    verifiedAt?: string | Date | null
}

export function ProjectDomainsView() {
    const { projectId } = useParams(AuthDashboardProjectsProjectIdDomains)
    const { data: project } = useProject(projectId)
    const domainsQuery = useProjectDomains(projectId)
    const addDomain = useAddProjectDomain()
    const updateDomain = useUpdateProjectDomain()
    const removeDomain = useRemoveProjectDomain()
    const verifyDomain = useVerifyProjectDomain()

    const [addOpen, setAddOpen] = useState(false)
    const [removing, setRemoving] = useState<ProjectDomain | null>(null)
    const [promoting, setPromoting] = useState<ProjectDomain | null>(null)
    const [setup, setSetup] = useState<SetupTarget | null>(null)
    const domains = useMemo(() => domainsQuery.data ?? [], [domainsQuery.data])
    const currentPrimary = domains.find((d) => d.isPrimary)

    if (domainsQuery.isLoading)
        return (
            <PageSkeleton
                blocks={1}
                withStrip={false}
                header={false}
                label="Loading domains"
            />
        )
    if (domainsQuery.error) {
        return (
            <InlineError
                title="Could not load domains"
                error={domainsQuery.error}
                onRetry={() => {
                    void domainsQuery.refetch()
                }}
            />
        )
    }

    const add = async (values: AddDomainValues) => {
        try {
            const result = await addDomain.mutateAsync({
                params: { projectId },
                body: values,
            })
            const created = result.projectDomain
            setSetup({
                id: created.id,
                domain: created.domain,
                method: created.verificationMethod,
                token: created.verificationToken,
                status: created.verificationStatus,
                instructions: created.verificationInstructions.instructions,
                verifiedAt: created.verifiedAt,
            })
            toast.success('Domain added — create the DNS record, then verify')
            setAddOpen(false)
        } catch (err) {
            toast.error(messageFor(err, 'Failed to add domain'))
        }
    }

    const verify = async (target: { id: string; domain: string }) => {
        try {
            const result = await verifyDomain.mutateAsync({
                params: { projectId, domainId: target.id },
                body: {},
            })
            if (result.status === 'verified') {
                toast.success(`${target.domain} verified`)
                return true
            }
            toast.info('Not verified yet', {
                description:
                    'The record may still be propagating — check it matches exactly, then retry.',
            })
            return false
        } catch (err) {
            toast.error('Verification failed', {
                description: messageFor(
                    err,
                    'The ownership record was not found.'
                ),
            })
            return false
        }
    }

    const makePrimary = async () => {
        if (!promoting) return
        const target = promoting
        try {
            // The API sets the flag but does not clear it on the old primary, so the
            // two writes happen here in order: clear first, promote second.
            if (currentPrimary && currentPrimary.id !== target.id) {
                await updateDomain.mutateAsync({
                    params: { projectId, domainId: currentPrimary.id },
                    body: { isPrimary: false },
                })
            }
            await updateDomain.mutateAsync({
                params: { projectId, domainId: target.id },
                body: { isPrimary: true },
            })
            toast.success(`${target.domain} is now the primary domain`)
            setPromoting(null)
        } catch (err) {
            toast.error(messageFor(err, 'Failed to change the primary domain'))
        }
    }

    return (
        <>
            <Card>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                    <div>
                        <CardTitle>Domains</CardTitle>
                        <CardDescription>
                            Domains registered for{' '}
                            {project?.name ?? 'this project'}. Services bind to
                            them under Service → Configuration → Network &amp;
                            domains; reachability is checked automatically.
                        </CardDescription>
                    </div>
                    <Button
                        size="sm"
                        onClick={() => {
                            setAddOpen(true)
                        }}
                    >
                        <Plus className="mr-2 size-4" />
                        Add domain
                    </Button>
                </CardHeader>
                <CardContent>
                    {domains.length === 0 ? (
                        <EmptyState
                            icon={Globe}
                            title="No domains yet"
                            description="Add a domain you own, verify it, then bind it to a service from the service's Network & domains page."
                            action={{
                                label: 'Add domain',
                                onClick: () => {
                                    setAddOpen(true)
                                },
                            }}
                        />
                    ) : (
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>Domain</TableHead>
                                        <TableHead>Verification</TableHead>
                                        <TableHead>Reachability</TableHead>
                                        <TableHead>Primary</TableHead>
                                        <TableHead>Added</TableHead>
                                        <TableHead className="w-28 text-right">
                                            Actions
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {domains.map((d) => (
                                        <ProjectDomainRow
                                            key={d.id}
                                            domain={d}
                                            verifyPending={
                                                verifyDomain.isPending
                                            }
                                            onVerify={(domain) => {
                                                void verify(domain)
                                            }}
                                            onSetup={(domain) => {
                                                setSetup({
                                                    id: domain.id,
                                                    domain: domain.domain,
                                                    method:
                                                        domain.verificationMethod ??
                                                        'txt_record',
                                                    token:
                                                        domain.verificationToken ??
                                                        null,
                                                    status: domain.verificationStatus,
                                                    verifiedAt:
                                                        domain.verifiedAt ??
                                                        null,
                                                })
                                            }}
                                            onRemove={setRemoving}
                                            onSetPrimary={setPromoting}
                                        />
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    )}
                </CardContent>
            </Card>

            {addOpen ? (
                <AddDomainDialog
                    pending={addDomain.isPending}
                    onAdd={add}
                    onClose={() => {
                        setAddOpen(false)
                    }}
                />
            ) : null}
            {removing ? (
                <RemoveDomainDialog
                    target={removing}
                    currentPrimary={currentPrimary}
                    otherDomains={domains}
                    pending={removeDomain.isPending}
                    onClose={() => {
                        setRemoving(null)
                    }}
                    onConfirm={() => {
                        void removeDomain
                            .mutateAsync({
                                params: { projectId, domainId: removing.id },
                            })
                            .then(() => {
                                toast.success('Domain removed')
                                setRemoving(null)
                            })
                            .catch((err: unknown) => {
                                toast.error(
                                    messageFor(err, 'Failed to remove domain')
                                )
                            })
                    }}
                />
            ) : null}
            {promoting ? (
                <ChangePrimaryDomainDialog
                    target={promoting}
                    currentPrimary={currentPrimary}
                    pending={updateDomain.isPending}
                    onClose={() => {
                        setPromoting(null)
                    }}
                    onConfirm={() => {
                        void makePrimary()
                    }}
                />
            ) : null}
            {setup ? (
                <DomainSetupDialog
                    open
                    domain={setup.domain}
                    method={setup.method}
                    token={setup.token}
                    status={setup.status}
                    instructions={setup.instructions}
                    verifiedAt={setup.verifiedAt}
                    verifyPending={verifyDomain.isPending}
                    onVerify={() => {
                        void verify(setup).then((ok) => {
                            if (ok) setSetup(null)
                        })
                    }}
                    onClose={() => {
                        setSetup(null)
                    }}
                />
            ) : null}
        </>
    )
}
