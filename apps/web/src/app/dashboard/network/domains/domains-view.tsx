'use client'

import { Building2, CircleAlert, Globe, Plus, Siren } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { DomainSetupDialog } from '@/app/dashboard/projects/_components/domains/DomainVerificationSteps'
import { EmptyState, PageErrorState, PageHeader } from '@/components/dashboard'
import {
    useProjectDomainMappingsForProjects,
    useProjectDomainsForProjects,
    useRemoveProjectDomain,
    useVerifyProjectDomain,
} from '@/domains/domain/hooks'
import { useProjectList } from '@/domains/project/hooks'
import { useCheckDomainGate } from '@/domains/reachability/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import {
    isDefinedORPCError,
    getErrorMessage,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'
import {
    AuthDashboardNetworkIngress,
    AuthDashboardProjects,
} from '@/routes'
import { usePush } from '@/routes/hooks'

import { AddDomainDialog } from './_components/add-domain-dialog'
import { DnsCheckDialog, RemoveDomainDialog } from './_components/dialogs'
import { DomainsTable } from './_components/domains-table'
import { useDomainReachability } from './_components/use-domain-reachability'

import type {
    CreatedDomain,
    DomainRow,
    ReachabilityResult,
} from './_components/domain-types'

function errorDescription(err: unknown, fallback: string): string {
    return isDefinedORPCError(err)
        ? getErrorMessage(err, fallback)
        : UNKNOWN_ORPC_ERROR_MESSAGE
}

interface SetupTarget {
    id: string
    domain: string
    method: string
    token: string | null
    status: string
    instructions?: string
    verifiedAt?: string | Date | null
}

/**
 * Domains — every custom domain across projects in one inventory (WEB-057),
 * with the same verification stepper as the project page (WEB-056).
 *
 * Ownership is proven by a DNS record; reachability says whether the name
 * actually lands on this stack. Certificate expiry and redirect policy are not
 * in the domain contract, so the table names that instead of inventing them.
 */
export function DomainsView() {
    const pushProjects = usePush(AuthDashboardProjects)
    const {
        data: projectsData,
        isLoading: projectsLoading,
        error: projectsError,
        refetch: refetchProjects,
    } = useProjectList({
        query: { limit: 100, offset: 0 },
    })
    const projects = useMemo(
        () =>
            (projectsData?.data ?? []).map((p) => ({ id: p.id, name: p.name })),
        [projectsData]
    )
    const projectIds = useMemo(() => projects.map((p) => p.id), [projects])

    const domainResults = useProjectDomainsForProjects(projectIds)
    const mappingResults = useProjectDomainMappingsForProjects(projectIds)

    const [projectFilter, setProjectFilter] = useState('all')
    const [addOpen, setAddOpen] = useState(false)
    const [toRemove, setToRemove] = useState<DomainRow | null>(null)
    const [dnsCheck, setDnsCheck] = useState<ReachabilityResult | null>(null)
    const [setup, setSetup] = useState<SetupTarget | null>(null)

    const rows = useMemo<DomainRow[]>(() => {
        return projects.flatMap((project, index) => {
            const mappings = mappingResults[index]?.data ?? []
            return (domainResults[index]?.data ?? []).map((domain) => {
                const mapping = mappings.find(
                    (entry) => entry.projectDomainId === domain.id
                )
                return {
                    id: domain.id,
                    domain: domain.domain,
                    verificationStatus: domain.verificationStatus,
                    verificationMethod: domain.verificationMethod,
                    verificationToken: domain.verificationToken,
                    verifiedAt: domain.verifiedAt
                        ? new Date(domain.verifiedAt).toISOString()
                        : null,
                    isPrimary: domain.isPrimary,
                    projectId: project.id,
                    projectName: project.name,
                    bindings:
                        mapping?.existingMappings.map((binding) => ({
                            serviceName: binding.serviceName,
                            fullUrl: binding.fullUrl,
                        })) ?? [],
                }
            })
        })
    }, [projects, domainResults, mappingResults])

    const reach = useDomainReachability(rows)
    const { data: gate } = useCheckDomainGate()
    const verify = useVerifyProjectDomain()
    const remove = useRemoveProjectDomain()

    const gateBlocked = gate?.allowed === false
    const domainsLoading =
        projectsLoading || domainResults.some((result) => result.isLoading)
    const domainsError =
        domainResults.find((result) => result.error !== null)?.error ?? null
    const bindingsUnavailable = mappingResults.some(
        (result) => result.isError
    )

    const shown =
        projectFilter === 'all'
            ? rows
            : rows.filter((row) => row.projectId === projectFilter)
    const addProjectId =
        projectFilter !== 'all'
            ? projectFilter
            : (projects[0]?.id ?? '')
    const canAdd = useProjectCan(addProjectId, 'domain:write')

    const refetchAll = async () => {
        await Promise.all([
            refetchProjects(),
            ...domainResults.map((result) => result.refetch()),
            ...mappingResults.map((result) => result.refetch()),
        ])
    }

    const handleVerify = async (target: { id: string; domain: string }) => {
        const projectId = rows.find((row) => row.id === target.id)?.projectId
        if (!projectId) return false
        try {
            const result = await verify.mutateAsync({
                params: { projectId, domainId: target.id },
                body: {},
            })
            if (result.status === 'verified') {
                toast.success(`${target.domain} verified`)
                return true
            }
            toast.info('Not verified yet', {
                description:
                    'The DNS record may still be propagating — check it matches exactly, then try again in a few minutes.',
            })
            return false
        } catch (err) {
            toast.error('Verification failed', {
                description: errorDescription(
                    err,
                    'The DNS record was not found.'
                ),
            })
            return false
        }
    }

    const handleInspect = async (row: DomainRow) => {
        const result = await reach.run(row.domain, row.id)
        if (result === null)
            toast.error('The DNS check failed', {
                description: 'The check could not run. Try again.',
            })
        else setDnsCheck(result)
    }

    const handleRemove = async () => {
        if (toRemove === null) return
        const projectId = toRemove.projectId
        if (!projectId) return
        try {
            await remove.mutateAsync({
                params: { projectId, domainId: toRemove.id },
            })
            toast.success(`${toRemove.domain} removed`)
            setToRemove(null)
        } catch (err) {
            toast.error('Could not remove the domain', {
                description: errorDescription(err, 'Unknown error'),
            })
        }
    }

    const openSetupFromRow = (row: DomainRow) => {
        setSetup({
            id: row.id,
            domain: row.domain,
            method: row.verificationMethod,
            token: row.verificationToken,
            status: row.verificationStatus,
            verifiedAt: row.verifiedAt,
        })
    }

    const openSetupFromCreated = (created: CreatedDomain) => {
        setSetup({
            id: created.id,
            domain: created.domain,
            method: created.method,
            token: created.token,
            status: created.status,
            instructions: created.instructions,
            verifiedAt: created.verifiedAt,
        })
    }

    const header = (
        <PageHeader
            eyebrow="Network"
            title="Domains"
            description="Every custom domain across your projects: ownership, bindings, reachability and the next step. Certificate state is on the Certificates page; redirect rules are not exposed by the API."
            actions={
                <Button
                    size="sm"
                    onClick={() => {
                        setAddOpen(true)
                    }}
                    disabled={gateBlocked || projects.length === 0 || !canAdd}
                    title={
                        !canAdd
                            ? 'You do not have permission to add domains to this project.'
                            : gateBlocked
                              ? 'The public edge must be ready before a domain can be added.'
                              : undefined
                    }
                >
                    <Plus className="size-4" />
                    Add domain
                </Button>
            }
        />
    )

    if (projectsLoading) {
        return (
            <div
                className="space-y-6"
                aria-busy="true"
                aria-label="Loading domains"
            >
                <Skeleton className="h-16 w-full max-w-xl" />
                <Skeleton className="h-64 w-full rounded-xl" />
            </div>
        )
    }
    if (projectsError !== null) {
        return (
            <PageErrorState
                title="Failed to load projects"
                message={errorDescription(
                    projectsError,
                    'Projects could not be read.'
                )}
                onRetry={() => void refetchProjects()}
            />
        )
    }
    if (projects.length === 0) {
        return (
            <div className="space-y-6">
                {header}
                <EmptyState
                    icon={Building2}
                    title="No projects yet"
                    description="Domains belong to a project — create a project first, then add its domains here."
                    action={{
                        label: 'Create a project',
                        onClick: () => {
                            pushProjects({})
                        },
                    }}
                />
            </div>
        )
    }

    return (
        <div className="space-y-6">
            {header}

            <div className="flex flex-wrap items-center gap-3">
                <Label
                    htmlFor="domains-project"
                    className="text-muted-foreground text-sm"
                >
                    Project
                </Label>
                <Select value={projectFilter} onValueChange={setProjectFilter}>
                    <SelectTrigger
                        id="domains-project"
                        className="w-64 max-w-full"
                    >
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All projects</SelectItem>
                        {projects.map((p) => (
                            <SelectItem key={p.id} value={p.id}>
                                {p.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <span className="text-muted-foreground text-sm">
                    {shown.length} of {rows.length} domain
                    {rows.length === 1 ? '' : 's'}
                </span>
            </div>

            {!canAdd ? (
                <p className="text-muted-foreground text-sm">
                    Your role does not allow adding domains to this project.
                    Ask a project owner for a write role.
                </p>
            ) : null}

            {gateBlocked ? (
                <Alert variant="destructive">
                    <Siren className="size-4" />
                    <AlertTitle>Domains cannot be added yet</AlertTitle>
                    <AlertDescription>
                        {gate.reason ?? 'The public edge is not ready.'} Custom
                        domains are served on the public lane — set it up in{' '}
                        <AuthDashboardNetworkIngress.Link className="font-medium underline">
                            Network → Ingress &amp; edge
                        </AuthDashboardNetworkIngress.Link>
                        .
                    </AlertDescription>
                </Alert>
            ) : null}

            {bindingsUnavailable ? (
                <Alert>
                    <CircleAlert className="size-4" />
                    <AlertTitle>Bindings could not be listed</AlertTitle>
                    <AlertDescription>
                        The domains loaded, but the service-binding query failed,
                        so the Bindings column is incomplete. Reachability and
                        verification below are unaffected.
                    </AlertDescription>
                </Alert>
            ) : null}

            {domainsLoading ? (
                <Skeleton className="h-48 w-full rounded-xl" />
            ) : domainsError !== null ? (
                <PageErrorState
                    title="Failed to load domains"
                    message={errorDescription(
                        domainsError,
                        'The domain list could not be read.'
                    )}
                    onRetry={() => void refetchAll()}
                />
            ) : shown.length === 0 ? (
                <EmptyState
                    icon={Globe}
                    title={
                        rows.length === 0
                            ? 'No domains yet — add one'
                            : 'No domains in this project'
                    }
                    description={
                        rows.length === 0
                            ? 'A domain lets a project be reached on your own name instead of a generated address.'
                            : 'Switch the filter to All projects, or add a domain to this project.'
                    }
                    action={
                        gateBlocked || !canAdd
                            ? undefined
                            : {
                                  label: 'Add domain',
                                  onClick: () => {
                                      setAddOpen(true)
                                  },
                              }
                    }
                />
            ) : (
                <DomainsTable
                    domains={shown}
                    reachability={reach.states}
                    publicIp={reach.publicIp}
                    verifyPending={verify.isPending}
                    checkPending={reach.isChecking}
                    onVerify={(row) => void handleVerify(row)}
                    onInspect={(row) => void handleInspect(row)}
                    onRecheck={(row) => void reach.run(row.domain, row.id)}
                    onSetup={openSetupFromRow}
                    onRemove={setToRemove}
                />
            )}

            <AddDomainDialog
                key={addProjectId}
                open={addOpen}
                projectId={addProjectId}
                projects={projects}
                onOpenChange={setAddOpen}
                onAdded={(created) => {
                    openSetupFromCreated(created)
                    void refetchAll()
                }}
            />
            <RemoveDomainDialog
                domain={toRemove?.domain ?? null}
                pending={remove.isPending}
                onCancel={() => {
                    setToRemove(null)
                }}
                onConfirm={() => void handleRemove()}
            />
            <DnsCheckDialog
                result={dnsCheck}
                onClose={() => {
                    setDnsCheck(null)
                }}
            />
            {setup ? (
                <DomainSetupDialog
                    open
                    domain={setup.domain}
                    method={setup.method}
                    token={setup.token}
                    status={setup.status}
                    instructions={setup.instructions}
                    verifiedAt={setup.verifiedAt}
                    verifyPending={verify.isPending}
                    onVerify={() => {
                        void handleVerify(setup).then((ok) => {
                            if (ok) setSetup(null)
                        })
                    }}
                    onClose={() => {
                        setSetup(null)
                    }}
                />
            ) : null}
        </div>
    )
}
