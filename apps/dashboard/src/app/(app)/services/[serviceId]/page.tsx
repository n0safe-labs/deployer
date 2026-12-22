'use client'

import { useState, type ReactNode } from 'react'

import type {
    ProjectServiceDomain,
    ProjectServiceView,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    CopyButton,
    DataTable,
    deploymentStatus,
    DeploymentStatusMark,
    EmptyState,
    errorMessage,
    Field,
    FormSheet,
    HealthStatusMark,
    InlineAlert,
    KeyValueList,
    Missing,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    rules,
    Select,
    StatusBadge,
    StatusMark,
    Switch,
    Textarea,
    Time,
    TextInput,
    useFormState,
    type DataTableColumn,
    type Tone,
} from '@deployer/ui/dashboard'

import { NewReleaseSheet } from '@/app/(app)/releases/_components/new-release-sheet'
import { GraphLink } from '@/domains/infra/components/graph-link'
import { nodeIds } from '@/domains/infra/types'
import { WatchButton } from '@/domains/activity/components/watch-button'
import { CommentPanel } from '@/domains/comments/components/comment-panel'
import { useServiceHealth } from '@/domains/service-config/hooks/service-health-hooks'
import { useRestartService } from '@/domains/service-config/hooks/runtime-hooks'
import { useApplyEnvironmentChanges } from '@/domains/service-runtime/hooks'
import {
    useAttachServiceDomain,
    useDetachServiceDomain,
    useRemoveServiceById,
    useService,
    useServiceEnvironments,
    useUpdateServiceById,
} from '@/domains/services/hooks'
import { ServiceDependenciesPanel } from '@/domains/services-index/dependencies-panel'
import { ServiceEnvironmentPausePanel } from '@/domains/environments/pause/components/service-environment-pause-panel'
import {
    overviewStatus,
    probeInScope,
    releaseInScope,
} from '@/domains/services-index/overview-status'
import { ComposeSourcePanel } from '@/domains/topology/components/compose-review'
import { useServiceComposeReview } from '@/domains/topology/compose/compose-review-hooks'
import {
    composeGateBlocks,
    composeGateStatusOf,
    composeSourceIdentityFromService,
    provisionalComposeSource,
} from '@/domains/topology/compose/compose-review-server'
import { useProjectTopology } from '@/domains/topology/core/store'
import { MoveSheet } from '@/domains/tree/components/move-sheet'
import { ServicePlacementPanel } from '@/domains/tree/components/service-placement-panel'
import { DraftNotice } from '@/domains/tree/components/setup/draft-notice'
import { SERVICES_DRAFT_COPY } from '@/domains/services/copy'
import {
    instancesOf,
    visibleEnvironments,
} from '@/domains/tree/environments/environments'
import { groupById, internalName, pathOfNode } from '@/domains/tree/core/path'
import { resolveSetting } from '@/domains/tree/settings-previews/settings'
import { useTree } from '@/domains/tree/core/store'
import { AppLink } from '@/lib/nav/app-link'
import { isNotFound } from '@/lib/orpc'
import { addressOf, serviceTypeLabel } from '@/domains/services/format'
import { textValue } from '@/lib/format/text-humanize/text'
import { Groups, GroupsPath, Releases, ReleasesReleaseId } from '@/routes'
import { usePush } from '@/routes/hooks'

import { ServiceCompositionSummary } from './_components/composition-summary'
import { InstanceScope } from './_components/instance-scope'
import { useServiceRoute } from './_components/params'
import { ServiceCrumbs } from './_components/service-crumbs'
import { ServiceSkeleton } from './_components/service-skeleton'
import { DevSessionPanel } from './_components/dev-session-panel'
import { ServiceTabs } from './_components/service-tabs'

type ServiceData = ProjectServiceView['service']
type Release = ProjectServiceView['releases'][number]

function EditServiceSheet({
    service,
    open,
    onOpenChange,
}: {
    service: ServiceData
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const form = useFormState({
        initial: {
            name: service.name,
            description: service.description ?? '',
            port: service.port === null ? '' : String(service.port),
            healthCheckPath: service.healthCheckPath ?? '',
        },
        rules: {
            name: [
                rules.required('Enter a service name'),
                rules.maxLength(100),
            ],
            description: [rules.maxLength(500)],
            healthCheckPath: [rules.maxLength(300)],
            port: [
                (value: string) =>
                    value.trim() === '' ||
                    (/^\d+$/.test(value.trim()) &&
                        Number(value) >= 1 &&
                        Number(value) <= 65535)
                        ? undefined
                        : 'Enter a port between 1 and 65535',
            ],
        },
    })
    const save = useUpdateServiceById(
        service.id,
        { label: 'Save service', success: 'Service saved' },
        {
            onSuccess: () => {
                onOpenChange(false)
            },
        }
    )
    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title={`Edit ${service.name}`}
            submitLabel="Save service"
            pending={save.pending}
            submitDisabled={!form.dirty}
            onSubmit={form.submit((values) => {
                save.mutate({
                    name: values.name.trim(),
                    description: values.description.trim() || null,
                    port:
                        values.port.trim() === '' ? null : Number(values.port),
                    healthCheckPath: values.healthCheckPath.trim() || null,
                })
            })}
            error={save.error ? errorMessage(save.error) : undefined}
        >
            <div className="space-y-4">
                <Field label="Name" error={form.error('name')} required>
                    <TextInput {...form.bind('name')} autoComplete="off" />
                </Field>
                <Field
                    label="Description"
                    error={form.error('description')}
                    optional
                >
                    <Textarea {...form.bind('description')} rows={2} />
                </Field>
                {service.type === 'worker' ? null : (
                    <Field
                        label="Port"
                        hint="The port the service listens on. Empty means none."
                        error={form.error('port')}
                        optional
                    >
                        <TextInput
                            {...form.bind('port')}
                            inputMode="numeric"
                            autoComplete="off"
                        />
                    </Field>
                )}
                {service.type === 'application' ? (
                    <Field
                        label="Health check path"
                        hint="A path that answers 200 when the service is ready, like /health. Empty turns the check off."
                        error={form.error('healthCheckPath')}
                        optional
                    >
                        <TextInput
                            {...form.bind('healthCheckPath')}
                            mono
                            autoComplete="off"
                        />
                    </Field>
                ) : null}
            </div>
        </FormSheet>
    )
}

function AddAddressSheet({
    serviceId,
    domains,
    open,
    onOpenChange,
}: {
    serviceId: string
    domains: ProjectServiceView['attachableDomains']
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const [domainId, setDomainId] = useState('')
    const [primary, setPrimary] = useState(false)
    const form = useFormState({
        initial: { subdomain: '', basePath: '' },
        rules: {
            subdomain: [
                rules.matches(
                    /^$|^[a-z0-9]+(-[a-z0-9]+)*$/i,
                    'Use letters, numbers and dashes, without dots'
                ),
                rules.maxLength(63),
            ],
            basePath: [
                (value: string) =>
                    value.trim() === '' || value.trim().startsWith('/')
                        ? undefined
                        : 'Start the path with a slash, like /api',
                rules.maxLength(255),
            ],
        },
    })
    const attach = useAttachServiceDomain(serviceId, {
        onSuccess: () => {
            form.reset()
            setDomainId('')
            setPrimary(false)
            onOpenChange(false)
        },
    })
    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    setDomainId('')
                    setPrimary(false)
                }
                onOpenChange(next)
            }}
            title="Add an address"
            description="Choose a verified domain, and optionally a subdomain or a path."
            submitLabel="Add address"
            pending={attach.pending}
            submitDisabled={domainId === ''}
            onSubmit={form.submit((values) => {
                attach.mutate({
                    projectDomainId: domainId,
                    subdomain: values.subdomain.trim() || null,
                    basePath: values.basePath.trim() || null,
                    isPrimary: primary,
                })
            })}
            error={attach.error ? errorMessage(attach.error) : undefined}
        >
            <div className="space-y-4">
                <Field
                    label="Domain"
                    hint="Only verified domains of the group are listed."
                    required
                >
                    <Select
                        value={domainId}
                        onValueChange={setDomainId}
                        placeholder="Choose a domain"
                        options={domains.map((domain) => ({
                            value: domain.id,
                            label: domain.domain,
                        }))}
                    />
                </Field>
                <Field
                    label="Subdomain"
                    hint="Leave empty to use the domain itself."
                    error={form.error('subdomain')}
                    optional
                >
                    <TextInput {...form.bind('subdomain')} mono />
                </Field>
                <Field
                    label="Path"
                    hint="Like /api, to share one address between services. Leave empty for the whole address."
                    error={form.error('basePath')}
                    optional
                >
                    <TextInput
                        {...form.bind('basePath')}
                        mono
                        autoComplete="off"
                    />
                </Field>
                <Switch
                    checked={primary}
                    onCheckedChange={setPrimary}
                    label="Make it the primary address"
                    description="The address shown first for this service."
                />
            </div>
        </FormSheet>
    )
}

// ── overview pieces ──────────────────────────────────────────────────────────

function StatusFact({
    label,
    children,
}: {
    label: string
    children: ReactNode
}) {
    return (
        <div className="min-w-0 space-y-1">
            <dt className="text-muted-foreground text-xs font-medium">
                {label}
            </dt>
            <dd className="text-sm">{children}</dd>
        </div>
    )
}

/**
 * A deployment attempt's word, never "Live": a successful attempt proves the release was
 * accepted, not that it is still serving. The running-release fact is the one that says "Live".
 */
function attemptMark(status: string): { tone: Tone; word: string } {
    return status === 'success'
        ? { tone: 'live', word: 'Succeeded' }
        : deploymentStatus(status)
}

interface Need {
    id: string
    tone: Tone
    word: string
    text: ReactNode
    action?: ReactNode
}

function NeedsPanel({
    needs,
    unreadReleases,
    retry,
}: {
    needs: Need[]
    unreadReleases: boolean
    retry: () => void
}) {
    return (
        <section
            id="needs-doing"
            aria-label="What needs doing"
            className="scroll-mt-4"
        >
            <Panel title="What needs doing" meta={String(needs.length)}>
                {needs.length === 0 ? (
                    unreadReleases ? (
                        <NotChecked sources={['deployments']} onRetry={retry} />
                    ) : (
                        <p className="px-4 py-4 text-sm">
                            Nothing needs doing. Every check this page can make
                            passed.
                        </p>
                    )
                ) : (
                    <ul className="divide-border divide-y">
                        {needs.map((need) => (
                            <li
                                key={need.id}
                                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3"
                            >
                                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                                    <StatusMark
                                        tone={need.tone}
                                        word={need.word}
                                    />
                                    <span className="text-sm">{need.text}</span>
                                </div>
                                {need.action}
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>
        </section>
    )
}

function ReleaseRow({ release }: { release: Release }) {
    return (
        <AppLink
            href={Releases(undefined, { run: release.id })}
            className="hover:bg-muted/60 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors"
        >
            <span className="truncate font-medium">
                {release.name}
                <span className="text-muted-foreground font-normal">
                    {' '}
                    in {release.environment}
                    {release.branch ? `, ${release.branch}` : ''}
                    {release.commit ? ` at ${release.commit}` : ''}
                </span>
            </span>
            <DeploymentStatusMark status={release.status} />
            <span className="text-muted-foreground text-xs">
                <Time value={release.createdAt} />
            </span>
        </AppLink>
    )
}

export default function ServicePage() {
    const { projectId, serviceId, groupPath } = useServiceRoute()
    const { state } = useTree()
    const pushGroup = usePush(GroupsPath)
    const pushRelease = usePush(ReleasesReleaseId)
    const query = useService(serviceId)
    const health = useServiceHealth(serviceId)
    const environments = useServiceEnvironments(serviceId)
    const composeReview = useServiceComposeReview(serviceId, true)
    const topology = useProjectTopology(projectId)
    const toggle = useUpdateServiceById(serviceId, {
        label: 'Update service',
        success: 'Service updated',
    })
    const detach = useDetachServiceDomain(serviceId)
    const remove = useRemoveServiceById(serviceId, {
        onSuccess: () => {
            pushGroup({
                path: groupPath.split('/').filter((part) => part !== ''),
            })
        },
    })
    const restart = useRestartService(serviceId, {
        onStarted: (releaseId) => {
            pushRelease({ releaseId })
        },
    })
    const applyEnvironmentChanges = useApplyEnvironmentChanges(serviceId)
    const [deploying, setDeploying] = useState(false)
    const [redeploying, setRedeploying] = useState(false)
    const [editing, setEditing] = useState(false)
    const [moving, setMoving] = useState(false)
    const [addingAddress, setAddingAddress] = useState(false)
    const [deleting, setDeleting] = useState(false)
    const [detaching, setDetaching] = useState<ProjectServiceDomain | null>(
        null
    )
    /** The chosen instance id; null shows all of them. */
    const [instanceId, setInstanceId] = useState<string | null>(null)

    const data = query.data
    const retry = () => void query.refetch()

    if (query.isPending) return <ServiceSkeleton />
    if (!data) {
        return (
            <PageFrame>
                <PageHeader
                    title="Service"
                    breadcrumbs={
                        <ServiceCrumbs serviceId={serviceId} name="Service" />
                    }
                />
                {isNotFound(query.error) ? (
                    <Missing
                        what="service with this id"
                        hint="It was deleted, or the link is from before it existed. Open its group to see what is there."
                        action={{
                            label:
                                groupPath === ''
                                    ? 'Open groups'
                                    : 'Open the group',
                            href:
                                groupPath === ''
                                    ? Groups()
                                    : GroupsPath({
                                          path: groupPath
                                              .split('/')
                                              .filter((part) => part !== ''),
                                      }),
                        }}
                    />
                ) : (
                    <ReadError what="this service" onRetry={retry} />
                )}
            </PageFrame>
        )
    }

    const { service } = data
    const isDraft = service.state === 'draft'
    const unread = (name: ProjectServiceView['notChecked'][number]) =>
        data.notChecked.includes(name)
    const requiredDependents =
        data.impact?.dependents.filter((dependent) => dependent.required) ?? []

    // ── what is it, and which instance are we looking at ──
    const path = pathOfNode(state, serviceId)
    const instances = instancesOf(state, serviceId)
    const chosen = instances.find((instance) => instance.id === instanceId)
    const scopeEnvironment = chosen?.environment ?? null
    const shared = instances.length === 1 && instances[0]?.environment === null
    const scopeWords = shared
        ? 'the shared instance'
        : chosen === undefined
          ? 'all instances'
          : (chosen.environment ?? 'the shared instance')
    const scopeEnvironmentId =
        scopeEnvironment === null
            ? null
            : (environments.data?.environments.find(
                  (environment) =>
                      environment.name.trim().toLowerCase() ===
                      scopeEnvironment.trim().toLowerCase()
              )?.id ?? null)

    // ── the three facts about right now: running release, last attempt, probe health ──
    // The newest attempt is not live health: a failed attempt can leave the previous success
    // serving, and a successful attempt says nothing about the probe store. Keep them apart.
    const status = overviewStatus({
        releases: data.releases,
        releasesTotal: data.releasesTotal,
        releasesUnread: unread('releases'),
        environment: scopeEnvironment,
        probe: probeInScope(health.data, {
            environment: scopeEnvironment,
            environmentId: scopeEnvironmentId,
        }),
        probeChecked: health.data?.historyStored === true,
    })
    const latest =
        status.attempt.state === 'found' ? status.attempt.release : undefined
    const releases = unread('releases')
        ? []
        : data.releases.filter((release) =>
              releaseInScope(release, scopeEnvironment)
          )
    const earlier =
        latest === undefined
            ? releases
            : releases.filter((release) => release.id !== latest.id)
    // Replaying the service's newest success across every environment would redeploy
    // production when a preview instance is selected. A scoped instance goes through the
    // environment-scoped replay; all instances (or the shared one) keep the service restart.
    const scopedRedeploy = chosen !== undefined && chosen.environment !== null
    const redeployEnvironmentMissing =
        scopedRedeploy && scopeEnvironmentId === null
    const redeployPending = restart.pending || applyEnvironmentChanges.pending

    // ── what needs doing ──
    const needs: Need[] = []
    const topologyService = topology.state.services.find(
        (entry) => entry.serviceId === serviceId
    )
    const composeSource = topologyService?.compose
    const reconstructedCompose = composeSourceIdentityFromService(service)
    const composeSourceForPanel =
        composeSource ??
        (reconstructedCompose === null
            ? undefined
            : provisionalComposeSource(reconstructedCompose))
    const hasCompose = composeSourceForPanel !== undefined
    const composeStatus = composeReview.isError
        ? 'unavailable'
        : composeGateStatusOf(composeReview.data)
    const composeBlocked = composeGateBlocks(composeStatus, hasCompose)
    if (!service.active) {
        needs.push({
            id: 'paused',
            tone: 'idle',
            word: 'Paused',
            text: 'Deployments are paused; running containers keep serving.',
            action: (
                <Button
                    size="sm"
                    loading={toggle.pending}
                    onClick={() => {
                        toggle.mutate({ active: true })
                    }}
                >
                    Resume service
                </Button>
            ),
        })
    }
    if (latest?.status === 'failed') {
        needs.push({
            id: 'failed',
            tone: 'fault',
            word: 'Failed',
            text: `The latest deployment (${latest.name}) failed.`,
            action: (
                <Button asChild size="sm">
                    <AppLink href={Releases(undefined, { run: latest.id })}>
                        See why it failed
                    </AppLink>
                </Button>
            ),
        })
    }
    if (latest?.status === 'awaiting_approval') {
        needs.push({
            id: 'approval',
            tone: 'fault',
            word: 'Blocked',
            text: `The deployment ${latest.name} is waiting for someone to approve it.`,
            action: (
                <Button asChild size="sm">
                    <AppLink href={Releases(undefined, { run: latest.id })}>
                        Open the deployment
                    </AppLink>
                </Button>
            ),
        })
    }
    const approvals = resolveSetting(state, serviceId, 'releases.approvals')
    const approvalsOn =
        approvals !== null &&
        approvals.value !== false &&
        !['none', 'off', 'no', 'never', '0', ''].includes(
            textValue(approvals.value).toLowerCase()
        )
    if (
        approvals?.locked === true &&
        approvals.enforcedBy !== null &&
        approvalsOn
    ) {
        needs.push({
            id: 'policy',
            tone: 'idle',
            word: 'Locked',
            text: `${groupById(state, approvals.enforcedBy)?.name ?? 'A group above'} requires approval before a deployment goes out, and this service cannot change that.`,
        })
    }
    if (visibleEnvironments(state, serviceId).length > 0 && shared) {
        needs.push({
            id: 'environments',
            tone: 'idle',
            word: 'To do',
            text: 'The groups above declare environments, but this service runs in none of them.',
            action: (
                <Button asChild size="sm">
                    <a href="#placement">Choose where it runs</a>
                </Button>
            ),
        })
    }
    if (composeBlocked && composeSourceForPanel !== undefined) {
        needs.push({
            id: 'compose',
            tone: 'fault',
            word: 'Blocked',
            text:
                composeStatus === 'missing'
                    ? `The compose file ${composeSourceForPanel.path} has no reviewed baseline yet, so deployments wait.`
                    : composeStatus === 'unavailable'
                      ? 'The compose review could not be read, so deployments wait.'
                      : `The compose file ${composeSourceForPanel.path} changed since a reviewer accepted it, so deployments wait.`,
            action: (
                <Button asChild size="sm">
                    <a href="#compose-source">Review the change</a>
                </Button>
            ),
        })
    }

    const addressColumns: DataTableColumn<ProjectServiceDomain>[] = [
        {
            id: 'url',
            header: 'Address',
            primary: true,
            cell: (domain) => (
                <span className="flex items-center gap-2">
                    <span className="font-mono">
                        {addressOf(
                            domain.domain,
                            domain.subdomain,
                            domain.basePath
                        )}
                    </span>
                    {domain.primary ? <Badge>Primary</Badge> : null}
                </span>
            ),
        },
        {
            id: 'tls',
            header: 'HTTPS',
            hideBelow: 'sm',
            cell: (domain) =>
                domain.sslEnabled ? (
                    <StatusMark tone="live" word="On" />
                ) : (
                    <StatusMark tone="idle" word="Off" />
                ),
        },
    ]

    return (
        <PageFrame>
            <PageHeader
                title={service.name}
                description={service.description ?? undefined}
                meta={
                    path === '' ? undefined : (
                        <span className="flex flex-wrap items-center gap-1 text-sm">
                            Internal name{' '}
                            <span className="text-foreground font-mono break-all">
                                {internalName(path)}
                            </span>
                            <CopyButton
                                value={internalName(path)}
                                label="internal name"
                            />
                        </span>
                    )
                }
                breadcrumbs={
                    <ServiceCrumbs serviceId={serviceId} name={service.name} />
                }
                actions={
                    <>
                        <Button
                            variant="primary"
                            disabled={composeBlocked || isDraft}
                            title={
                                isDraft
                                    ? SERVICES_DRAFT_COPY.publishBeforeDeploy
                                    : composeBlocked
                                      ? 'Review the compose change before deploying'
                                      : undefined
                            }
                            onClick={() => {
                                setDeploying(true)
                            }}
                        >
                            Deploy
                        </Button>
                        <Button
                            variant="secondary"
                            loading={redeployPending}
                            disabled={redeployEnvironmentMissing || isDraft}
                            title={
                                redeployEnvironmentMissing
                                    ? environments.isPending
                                        ? 'Reading the instance environment…'
                                        : 'This instance has no matching environment to redeploy'
                                    : undefined
                            }
                            onClick={() => {
                                setRedeploying(true)
                            }}
                        >
                            Redeploy last build
                        </Button>
                        <Button
                            onClick={() => {
                                setEditing(true)
                            }}
                        >
                            Edit service
                        </Button>
                        <Button
                            onClick={() => {
                                setMoving(true)
                            }}
                        >
                            Move service
                        </Button>
                        {service.active ? (
                            <Button
                                loading={toggle.pending}
                                onClick={() => {
                                    toggle.mutate({ active: false })
                                }}
                            >
                                Pause service
                            </Button>
                        ) : (
                            <Button
                                loading={toggle.pending}
                                onClick={() => {
                                    toggle.mutate({ active: true })
                                }}
                            >
                                Resume service
                            </Button>
                        )}
                        <WatchButton
                            projectId={projectId}
                            resourceKind="service"
                            resourceId={serviceId}
                            resourceLabel={service.name}
                        />
                        <GraphLink
                            nodeId={nodeIds.treeGroup(groupPath)}
                            label="Show group in graph"
                        />
                    </>
                }
            />
            <ServiceTabs serviceId={serviceId} />

            {query.isError ? (
                <InlineAlert
                    tone="warn"
                    title="This page may be out of date"
                    action={
                        <Button size="sm" onClick={retry}>
                            Try again
                        </Button>
                    }
                >
                    The last refresh failed, so you are seeing what was read
                    before. Try again, and check that the API is reachable if it
                    keeps failing.
                </InlineAlert>
            ) : null}

            {toggle.isError ? (
                <InlineAlert
                    tone="warn"
                    title="Couldn’t update the service"
                    action={
                        <Button size="sm" onClick={retry}>
                            Reload
                        </Button>
                    }
                >
                    {errorMessage(toggle.error)}
                </InlineAlert>
            ) : null}

            <section
                aria-label="Status"
                className="border-border bg-card space-y-3 rounded-lg border p-4"
            >
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                    <div className="min-w-0 space-y-1">
                        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="text-muted-foreground text-sm">
                                Right now in {scopeWords}
                            </span>
                            {service.active ? null : (
                                <StatusBadge tone="idle" word="Paused" />
                            )}
                        </p>
                        {service.active ? null : (
                            <p className="text-muted-foreground text-sm">
                                Deployments are paused; running containers keep
                                serving.
                            </p>
                        )}
                    </div>
                    <p className="text-sm">
                        {needs.length === 0 ? (
                            'Nothing needs doing.'
                        ) : (
                            <a
                                href="#needs-doing"
                                className="text-primary font-medium hover:underline"
                            >
                                {needs.length === 1
                                    ? '1 thing needs doing'
                                    : `${String(needs.length)} things need doing`}
                            </a>
                        )}
                    </p>
                </div>
                <dl className="border-border grid gap-4 border-t pt-3 sm:grid-cols-3">
                    <StatusFact label="Running release">
                        {status.running.state === 'not-checked' ? (
                            <div className="space-y-1">
                                <StatusMark tone="idle" word="Not checked" />
                                <p className="text-muted-foreground text-xs">
                                    The deployments could not be read, so the
                                    running release is unknown.
                                </p>
                            </div>
                        ) : status.running.state === 'none' ? (
                            <div className="space-y-1">
                                <span>
                                    No successful release in the loaded window.
                                </span>
                                {status.running.truncated ? (
                                    <p className="text-muted-foreground text-xs">
                                        The window is the newest{' '}
                                        {String(status.running.loaded)}{' '}
                                        deployments; an older success may exist
                                        outside it.
                                    </p>
                                ) : (
                                    <p className="text-muted-foreground text-xs">
                                        Nothing has succeeded in {scopeWords}{' '}
                                        yet.
                                    </p>
                                )}
                            </div>
                        ) : (
                            <div className="space-y-1">
                                <AppLink
                                    href={Releases(undefined, {
                                        run: status.running.release.id,
                                    })}
                                    className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 hover:underline"
                                >
                                    <DeploymentStatusMark
                                        status={status.running.release.status}
                                    />
                                    <span className="font-medium">
                                        {status.running.release.name}
                                    </span>
                                    <span className="text-muted-foreground">
                                        <Time
                                            value={
                                                status.running.release.createdAt
                                            }
                                        />
                                    </span>
                                </AppLink>
                                <p className="text-muted-foreground text-xs">
                                    The newest successful release in scope.
                                </p>
                            </div>
                        )}
                    </StatusFact>
                    <StatusFact label="Last attempt">
                        {status.attempt.state === 'not-checked' ? (
                            <div className="space-y-1">
                                <StatusMark tone="idle" word="Not checked" />
                                <p className="text-muted-foreground text-xs">
                                    The deployments could not be read, so the
                                    last attempt is unknown.
                                </p>
                            </div>
                        ) : status.attempt.state === 'none' ? (
                            <span>No deployment in {scopeWords} yet.</span>
                        ) : (
                            <div className="space-y-1">
                                <AppLink
                                    href={Releases(undefined, {
                                        run: status.attempt.release.id,
                                    })}
                                    className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 hover:underline"
                                >
                                    <StatusMark
                                        {...attemptMark(
                                            status.attempt.release.status
                                        )}
                                    />
                                    <span className="font-medium">
                                        {status.attempt.release.name}
                                    </span>
                                    <span className="text-muted-foreground">
                                        <Time
                                            value={
                                                status.attempt.release.createdAt
                                            }
                                        />
                                    </span>
                                </AppLink>
                                <p className="text-muted-foreground text-xs">
                                    The newest attempt in scope, whatever its
                                    result. This is not the live state.
                                </p>
                            </div>
                        )}
                    </StatusFact>
                    <StatusFact label="Probe health">
                        {health.isPending ? (
                            <span className="text-muted-foreground">
                                Reading…
                            </span>
                        ) : status.probe.state === 'not-checked' ? (
                            <div className="space-y-1">
                                <StatusMark tone="idle" word="Not checked" />
                                <p className="text-muted-foreground text-xs">
                                    The probe history could not be read.
                                </p>
                            </div>
                        ) : status.probe.state === 'none' ? (
                            <div className="space-y-1">
                                <span>No probe stored</span>
                                <p className="text-muted-foreground text-xs">
                                    No stored probe observed {scopeWords}.
                                </p>
                            </div>
                        ) : (
                            <div className="space-y-1">
                                <span className="inline-flex items-center gap-2">
                                    <HealthStatusMark
                                        status={status.probe.probe.status}
                                    />
                                    <span className="text-muted-foreground">
                                        <Time
                                            value={status.probe.probe.checkedAt}
                                        />
                                    </span>
                                </span>
                                <p className="text-muted-foreground text-xs">
                                    The newest stored probe, not a live
                                    container check.
                                </p>
                            </div>
                        )}
                    </StatusFact>
                </dl>
                <InstanceScope
                    instances={instances}
                    value={chosen?.id ?? null}
                    onChange={setInstanceId}
                />
            </section>

            <DraftNotice serviceId={serviceId} />

            <ServiceEnvironmentPausePanel
                serviceId={serviceId}
                projectId={projectId}
            />

            {composeSourceForPanel === undefined ? null : (
                <div id="compose-source" className="scroll-mt-4">
                    <ComposeSourcePanel
                        projectId={projectId}
                        serviceId={serviceId}
                        source={composeSourceForPanel}
                    />
                </div>
            )}

            <div id="components" className="scroll-mt-4 space-y-6">
                <ServiceCompositionSummary serviceId={serviceId} />
            </div>

            <div id="placement" className="scroll-mt-4">
                <ServicePlacementPanel
                    serviceId={serviceId}
                    onMove={() => {
                        setMoving(true)
                    }}
                />
            </div>

            <div id="dependencies" className="scroll-mt-4">
                <ServiceDependenciesPanel
                    serviceId={serviceId}
                    projectId={projectId}
                />
            </div>

            <DevSessionPanel serviceId={serviceId} />

            <div id="comments" className="scroll-mt-4">
                <CommentPanel
                    projectId={projectId}
                    resourceKind="service"
                    resourceId={serviceId}
                />
            </div>

            <Panel
                title={`Latest deployment${shared || chosen === undefined ? '' : ` in ${scopeWords}`}`}
            >
                {unread('releases') ? (
                    <NotChecked sources={['deployments']} onRetry={retry} />
                ) : latest === undefined ? (
                    <EmptyState
                        title={
                            shared || chosen === undefined
                                ? 'No deployment for this service yet'
                                : `No deployment in ${scopeWords} yet`
                        }
                        hint="A deployment starts when you push to the tracked branch or start one with Deploy."
                        action={
                            <Button
                                disabled={composeBlocked}
                                title={
                                    composeBlocked
                                        ? 'Review the compose change before deploying'
                                        : undefined
                                }
                                onClick={() => {
                                    setDeploying(true)
                                }}
                            >
                                Deploy
                            </Button>
                        }
                    />
                ) : (
                    <ReleaseRow release={latest} />
                )}
            </Panel>

            <NeedsPanel
                needs={needs}
                unreadReleases={unread('releases')}
                retry={retry}
            />

            <Panel title="Details" padded>
                <KeyValueList
                    items={[
                        {
                            label: 'Kind',
                            value: serviceTypeLabel(service.type),
                        },
                        {
                            label: 'Repository',
                            value: service.sourceUrl,
                            mono: true,
                            hidden: service.providerId === 'container-registry',
                        },
                        {
                            label: 'Branch',
                            value: service.branch,
                            mono: true,
                            hidden: service.providerId === 'container-registry',
                        },
                        {
                            label: 'Image',
                            value: service.image,
                            mono: true,
                            hidden: service.image === null,
                        },
                        {
                            label: 'Port',
                            value:
                                service.port === null
                                    ? null
                                    : String(service.port),
                        },
                        {
                            label: 'Health check path',
                            value: service.healthCheckPath,
                            mono: true,
                        },
                        { label: 'Service id', value: service.id, mono: true },
                        {
                            label: 'Created',
                            value: <Time value={service.createdAt} />,
                        },
                        {
                            label: 'Updated',
                            value: <Time value={service.updatedAt} />,
                        },
                    ]}
                />
            </Panel>

            <Panel
                title="Addresses"
                meta={
                    unread('domains') ? undefined : String(data.domains.length)
                }
                actions={
                    <Button
                        disabled={data.attachableDomains.length === 0}
                        onClick={() => {
                            setAddingAddress(true)
                        }}
                    >
                        Add address
                    </Button>
                }
                description={
                    !unread('projectDomains') &&
                    data.attachableDomains.length === 0
                        ? 'Verify a domain in the group first, then add addresses under it.'
                        : undefined
                }
            >
                <DataTable
                    caption="Addresses"
                    rows={data.domains}
                    getRowId={(domain) => domain.id}
                    columns={addressColumns}
                    maxHeight="none"
                    notChecked={
                        unread('domains') ? (
                            <NotChecked
                                sources={['addresses']}
                                onRetry={retry}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="This service has no address yet"
                            hint="Add an address under one of the group's verified domains to reach it from the internet."
                            action={
                                <AppLink
                                    href={GroupsPath(
                                        {
                                            path: groupPath
                                                .split('/')
                                                .filter((part) => part !== ''),
                                        },
                                        { tab: 'settings', section: 'domains' }
                                    )}
                                    className="text-primary text-sm font-medium hover:underline"
                                >
                                    Manage the group&apos;s domains
                                </AppLink>
                            }
                        />
                    }
                    rowActions={(domain) => [
                        {
                            label: 'Remove address',
                            tone: 'danger',
                            onSelect: () => {
                                setDetaching(domain)
                            },
                        },
                    ]}
                    rowActionsLabel={(domain) => `Actions for ${domain.domain}`}
                />
            </Panel>

            {earlier.length > 0 ? (
                <Panel
                    title="Earlier deployments"
                    meta={`${String(earlier.length)} of ${String(Math.max(data.releasesTotal - 1, earlier.length))}`}
                    actions={
                        <AppLink
                            href={Releases()}
                            className="text-primary text-sm font-medium hover:underline"
                        >
                            All deployments
                        </AppLink>
                    }
                >
                    <ul className="divide-border divide-y">
                        {earlier.map((release) => (
                            <li key={release.id}>
                                <ReleaseRow release={release} />
                            </li>
                        ))}
                    </ul>
                </Panel>
            ) : null}

            <Panel
                title="Delete service"
                padded
                description="Deleting removes the service, its sub-services and their deployment records."
            >
                {unread('impact') ? (
                    <NotChecked
                        sources={['what depends on this service']}
                        onRetry={retry}
                    />
                ) : requiredDependents.length > 0 ? (
                    <InlineAlert
                        tone="warn"
                        title="Other services need this one"
                    >
                        Remove the dependency from{' '}
                        {requiredDependents.map((d) => d.name).join(', ')}{' '}
                        before deleting.
                    </InlineAlert>
                ) : null}
                <div className="mt-3">
                    <Button
                        variant="danger"
                        disabled={requiredDependents.length > 0}
                        onClick={() => {
                            setDeleting(true)
                        }}
                    >
                        Delete service
                    </Button>
                </div>
            </Panel>

            <EditServiceSheet
                key={service.updatedAt}
                service={service}
                open={editing}
                onOpenChange={setEditing}
            />
            <MoveSheet
                open={moving}
                onOpenChange={setMoving}
                nodeId={serviceId}
            />
            <AddAddressSheet
                serviceId={serviceId}
                domains={data.attachableDomains}
                open={addingAddress}
                onOpenChange={setAddingAddress}
            />
            <ConfirmDialog
                open={detaching !== null}
                onOpenChange={(open) => {
                    if (!open) setDetaching(null)
                }}
                title={`Remove address ${detaching ? addressOf(detaching.domain, detaching.subdomain, detaching.basePath) : ''}?`}
                consequence="The service stops answering on this address. The domain stays in the group."
                confirmLabel="Remove address"
                pending={detach.pending}
                onConfirm={() =>
                    detaching ? detach.mutateAsync(detaching.id) : undefined
                }
            />
            <ConfirmDialog
                open={deleting}
                onOpenChange={setDeleting}
                title={`Delete service ${service.name}?`}
                consequence={[
                    'This removes the service and its deployment records. It cannot be undone.',
                    data.impact && data.impact.children.length > 0
                        ? `Its ${String(data.impact.children.length)} sub-services are deleted too.`
                        : '',
                ]
                    .filter((line) => line !== '')
                    .join(' ')}
                confirmLabel="Delete service"
                confirmPhrase={service.name}
                pending={remove.pending}
                onConfirm={() => remove.mutateAsync()}
            />
            <ConfirmDialog
                open={redeploying}
                onOpenChange={setRedeploying}
                title="Redeploy the last build?"
                consequence={
                    scopedRedeploy
                        ? `The runtime redeploys the last successful release in ${scopeEnvironment ?? 'this instance'} from its recorded image; nothing is rebuilt. If that environment has no successful release to replay, nothing is queued.`
                        : 'The runtime deploys the last successful release again from its recorded image; nothing is rebuilt. If the service has no successful release, nothing is queued.'
                }
                confirmLabel="Redeploy last build"
                destructive={false}
                pending={redeployPending}
                onConfirm={async () => {
                    if (!scopedRedeploy) {
                        await restart.mutateAsync()
                        return
                    }
                    if (scopeEnvironmentId === null) return
                    const started =
                        await applyEnvironmentChanges.mutateAsync(
                            scopeEnvironmentId
                        )
                    setRedeploying(false)
                    pushRelease({ releaseId: started.releaseId })
                }}
            />
            <NewReleaseSheet
                open={deploying}
                onOpenChange={setDeploying}
                projectId={projectId}
                serviceId={serviceId}
            />
        </PageFrame>
    )
}
