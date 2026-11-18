'use client'

import { useState } from 'react'
import { toast } from 'sonner'

import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import { projectDeploymentStrategySchema } from '@deployer/contracts-common'
import {
    type projectDeploymentConfigSchema,
    type projectResourceConfigSchema,
} from '@deployer/contracts-entities'

import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageError } from '@/components/dashboard/PageStates'
import {
    Form,
    FormField,
    FormSaveBar,
    useDirtyGuard,
    type FormFieldError,
} from '@/components/forms'
import {
    useProjectDeploymentConfig,
    useProjectGeneralConfig,
    useProjectResourceConfig,
    useProjectSecurityConfig,
    useUpdateProjectDeploymentConfig,
    useUpdateProjectGeneralConfig,
    useUpdateProjectResourceConfig,
    useUpdateProjectSecurityConfig,
} from '@/domains/project/hooks'
import type { InertSettingId } from '@/domains/project/inert-settings'
import { useProjectCan } from '@/lib/access/project-permissions'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'

import { InertSettingBadge } from '../../../_components/configuration/InertSettingBadge'
import { ProjectContractsCard } from '../../_components/project-contracts-card'
import { changedValues, isEmptyChangeSet } from '../_utils/change-set'

import { FieldRow, Rows, SectionHead } from './rows'


import type { z } from 'zod'

type DeploymentDraft = z.infer<typeof projectDeploymentConfigSchema>
type ResourceDraft = z.infer<typeof projectResourceConfigSchema>

interface IdentityDraft {
    name: string
    description: string
    baseDomain: string
}

interface SecurityDraft {
    enableHttpsRedirect: boolean
    enableBasicAuth: boolean
}

interface Draft {
    identity: IdentityDraft
    deployment: DeploymentDraft
    security: SecurityDraft
    resource: ResourceDraft
}

const STRATEGY_LABEL: Record<DeploymentDraft['deploymentStrategy'], string> = {
    rolling: 'Rolling',
    blue_green: 'Blue-green',
    canary: 'Canary',
}

const describe = (error: unknown): string =>
    isDefinedORPCError(error)
        ? getErrorMessage(error)
        : UNKNOWN_ORPC_ERROR_MESSAGE

/** Bounds come from the write contract, so a field cannot promise a range the API refuses. */
function rangeIssue(
    issues: FormFieldError[],
    id: string,
    label: string,
    value: number,
    min: number,
    max: number,
    unit: string
) {
    if (!Number.isFinite(value) || value < min || value > max) {
        issues.push({
            id,
            label,
            message: `${String(min)} to ${String(max)} ${unit}.`,
        })
    }
}

function issuesFor(draft: Draft): FormFieldError[] {
    const issues: FormFieldError[] = []

    const name = draft.identity.name.trim()
    if (name.length === 0) {
        issues.push({
            id: 'ps-name',
            label: 'Name',
            message: 'A project needs a name.',
        })
    } else if (name.length > 100) {
        issues.push({
            id: 'ps-name',
            label: 'Name',
            message: '100 characters or fewer.',
        })
    }

    rangeIssue(
        issues,
        'ps-health',
        'Health check timeout',
        draft.deployment.healthCheckTimeout,
        5,
        600,
        'seconds'
    )
    rangeIssue(
        issues,
        'ps-timeout',
        'Deployment timeout',
        draft.deployment.deploymentTimeout,
        60,
        3600,
        'seconds'
    )
    rangeIssue(
        issues,
        'ps-cleanup',
        'Auto cleanup',
        draft.deployment.autoCleanupDays,
        1,
        365,
        'days'
    )
    rangeIssue(
        issues,
        'ps-preview',
        'Max preview environments',
        draft.deployment.maxPreviewEnvironments,
        1,
        50,
        'environments'
    )
    rangeIssue(
        issues,
        'ps-max-services',
        'Max services',
        draft.resource.maxServicesPerProject,
        1,
        100,
        'services'
    )

    for (const [id, label, value] of [
        ['ps-cpu', 'CPU limit', draft.resource.defaultCpuLimit],
        ['ps-memory', 'Memory limit', draft.resource.defaultMemoryLimit],
        ['ps-storage', 'Storage limit', draft.resource.defaultStorageLimit],
    ] as const) {
        if (value.trim().length === 0) {
            issues.push({ id, label, message: 'A value is required.' })
        }
    }

    return issues
}

/**
 * General — identity, then the defaults every service starts from.
 *
 * Reads four config surfaces because the API splits them; the form is one draft
 * with one save bar. Each group is diffed against the snapshot it was seeded
 * from and only the touched fields are sent, so a save never writes an untouched
 * default back as an explicit value.
 */
export function GeneralSection({ projectId }: { projectId: string }) {
    const general = useProjectGeneralConfig(projectId)
    const deployment = useProjectDeploymentConfig(projectId)
    const security = useProjectSecurityConfig(projectId)
    const resource = useProjectResourceConfig(projectId)
    const canEdit = useProjectCan(projectId, 'project:write')

    const queries = [general, deployment, security, resource]
    const failed = queries.find((query) => query.error && !query.data)
    if (failed) {
        return (
            <PageError
                title="Could not load the project settings"
                message="The settings were not read. Try again — nothing on this page was saved."
                onRetry={() => {
                    void Promise.all(queries.map((query) => query.refetch()))
                }}
            />
        )
    }
    if (
        !general.data ||
        !deployment.data ||
        !security.data ||
        !resource.data
    ) {
        return <DeferredLoading busy shape="form" rows={6} />
    }

    return (
        <GeneralForm
            projectId={projectId}
            canEdit={canEdit}
            initial={{
                identity: {
                    name: general.data.name,
                    description: general.data.description ?? '',
                    baseDomain: general.data.baseDomain ?? '',
                },
                deployment: { ...deployment.data },
                security: {
                    enableHttpsRedirect: security.data.enableHttpsRedirect,
                    enableBasicAuth: security.data.enableBasicAuth,
                },
                resource: { ...resource.data },
            }}
            securityFacts={{
                allowedDomains: security.data.allowedDomains.length,
                ipWhitelist: security.data.ipWhitelist.length,
            }}
        />
    )
}

function GeneralForm({
    projectId,
    canEdit,
    initial,
    securityFacts,
}: {
    projectId: string
    canEdit: boolean
    initial: Draft
    securityFacts: { allowedDomains: number; ipWhitelist: number }
}) {
    const updateGeneral = useUpdateProjectGeneralConfig()
    const updateDeployment = useUpdateProjectDeploymentConfig()
    const updateSecurity = useUpdateProjectSecurityConfig()
    const updateResource = useUpdateProjectResourceConfig()

    const [draft, setDraft] = useState<Draft | null>(null)
    const [pending, setPending] = useState(false)
    const [failure, setFailure] = useState<string | null>(null)

    const current = draft ?? initial
    const guard = useDirtyGuard(initial, current)
    const issues = issuesFor(current)
    const issue = (id: string): string | undefined =>
        issues.find((entry) => entry.id === id)?.message

    function patch<K extends keyof Draft>(group: K, values: Partial<Draft[K]>) {
        setDraft({ ...current, [group]: { ...current[group], ...values } })
    }

    async function save() {
        setFailure(null)
        // The bar already lists them; sending an invalid body would only earn a 400.
        if (issues.length > 0) return

        const identity: Partial<IdentityDraft> = changedValues(
            initial.identity,
            current.identity
        )
        if (identity.name !== undefined) {
            identity.name = identity.name.trim()
        }
        if (identity.description !== undefined) {
            identity.description = identity.description.trim()
        }
        if (identity.baseDomain !== undefined) {
            identity.baseDomain = identity.baseDomain.trim()
        }

        const deploymentPatch = changedValues(
            initial.deployment,
            current.deployment
        )
        const securityPatch = changedValues(
            initial.security,
            current.security
        )
        const resourcePatch = changedValues(initial.resource, current.resource)

        const jobs: Promise<unknown>[] = []
        if (!isEmptyChangeSet(identity)) {
            jobs.push(
                updateGeneral.mutateAsync({
                    params: { id: projectId },
                    body: identity,
                })
            )
        }
        if (!isEmptyChangeSet(deploymentPatch)) {
            jobs.push(
                updateDeployment.mutateAsync({
                    params: { id: projectId },
                    body: deploymentPatch,
                })
            )
        }
        if (!isEmptyChangeSet(securityPatch)) {
            jobs.push(
                updateSecurity.mutateAsync({
                    params: { id: projectId },
                    body: securityPatch,
                })
            )
        }
        if (!isEmptyChangeSet(resourcePatch)) {
            jobs.push(
                updateResource.mutateAsync({
                    params: { id: projectId },
                    body: resourcePatch,
                })
            )
        }
        if (jobs.length === 0) return

        setPending(true)
        try {
            await Promise.all(jobs)
            setDraft(null)
            toast.success('Project settings saved')
        } catch (error) {
            setFailure(describe(error))
        } finally {
            setPending(false)
        }
    }

    return (
        <div className="space-y-6">
            <SectionHead
                id="settings-general"
                title="General"
                description="Identity, and the deployment, security and resource defaults every service in this project starts from."
            />
            {canEdit ? null : (
                <p className="text-muted-foreground text-sm">
                    Editing the project needs the <code>project:write</code>{' '}
                    capability. These values are read-only for your role.
                </p>
            )}

            <Form onSubmit={() => void save()} pending={pending}>
                <div className="space-y-8">
                    <div className="space-y-3">
                        <h3 className="text-muted-foreground text-xs font-medium tracking-[0.18em] uppercase">
                            Identity
                        </h3>
                        <Rows>
                            <FieldRow>
                                <FormField
                                    id="ps-name"
                                    label="Name"
                                    required
                                    disabled={!canEdit}
                                    error={issue('ps-name')}
                                >
                                    <Input
                                        value={current.identity.name}
                                        maxLength={100}
                                        disabled={!canEdit}
                                        onChange={(event) => {
                                            patch('identity', {
                                                name: event.target.value,
                                            })
                                        }}
                                    />
                                </FormField>
                            </FieldRow>
                            <FieldRow>
                                <FormField
                                    id="ps-description"
                                    label="Description"
                                    hint="One line shown on the projects list and the project header."
                                    disabled={!canEdit}
                                >
                                    <Input
                                        value={current.identity.description}
                                        disabled={!canEdit}
                                        onChange={(event) => {
                                            patch('identity', {
                                                description: event.target.value,
                                            })
                                        }}
                                    />
                                </FormField>
                            </FieldRow>
                            <FieldRow>
                                <FormField
                                    id="ps-domain"
                                    label="Base domain"
                                    hint="The default parent of generated service URLs. A provider zone overrides it."
                                    disabled={!canEdit}
                                >
                                    <Input
                                        value={current.identity.baseDomain}
                                        placeholder="example.com"
                                        disabled={!canEdit}
                                        spellCheck={false}
                                        onChange={(event) => {
                                            patch('identity', {
                                                baseDomain: event.target.value,
                                            })
                                        }}
                                    />
                                </FormField>
                            </FieldRow>
                        </Rows>
                    </div>

                    <div className="space-y-3">
                        <h3 className="text-muted-foreground text-xs font-medium tracking-[0.18em] uppercase">
                            Deployment defaults
                        </h3>
                        <Rows>
                            <FieldRow>
                                <div className="grid gap-2">
                                    <Label htmlFor="ps-strategy">
                                        Strategy
                                    </Label>
                                    <Select
                                        value={
                                            current.deployment
                                                .deploymentStrategy
                                        }
                                        disabled={!canEdit}
                                        onValueChange={(value) => {
                                            patch('deployment', {
                                                deploymentStrategy:
                                                    projectDeploymentStrategySchema.parse(
                                                        value
                                                    ),
                                            })
                                        }}
                                    >
                                        <SelectTrigger
                                            id="ps-strategy"
                                            className="w-full sm:w-56"
                                        >
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {projectDeploymentStrategySchema.options.map(
                                                (strategy) => (
                                                    <SelectItem
                                                        key={strategy}
                                                        value={strategy}
                                                    >
                                                        {
                                                            STRATEGY_LABEL[
                                                                strategy
                                                            ]
                                                        }
                                                    </SelectItem>
                                                )
                                            )}
                                        </SelectContent>
                                    </Select>
                                    <p className="text-muted-foreground text-xs">
                                        The default strategy for a new
                                        deployment of any service here.
                                    </p>
                                </div>
                            </FieldRow>
                            <NumberField
                                id="ps-health"
                                label="Health check timeout"
                                unit="seconds"
                                min={5}
                                max={600}
                                value={current.deployment.healthCheckTimeout}
                                disabled={!canEdit}
                                error={issue('ps-health')}
                                onChange={(value) => {
                                    patch('deployment', {
                                        healthCheckTimeout: value,
                                    })
                                }}
                            />
                            <NumberField
                                id="ps-timeout"
                                label="Deployment timeout"
                                unit="seconds"
                                min={60}
                                max={3600}
                                value={current.deployment.deploymentTimeout}
                                disabled={!canEdit}
                                inert="deployment.deploymentTimeout"
                                error={issue('ps-timeout')}
                                onChange={(value) => {
                                    patch('deployment', {
                                        deploymentTimeout: value,
                                    })
                                }}
                            />
                            <NumberField
                                id="ps-cleanup"
                                label="Auto cleanup"
                                unit="days"
                                min={1}
                                max={365}
                                value={current.deployment.autoCleanupDays}
                                disabled={!canEdit}
                                inert="deployment.autoCleanupDays"
                                error={issue('ps-cleanup')}
                                onChange={(value) => {
                                    patch('deployment', {
                                        autoCleanupDays: value,
                                    })
                                }}
                            />
                            <NumberField
                                id="ps-preview"
                                label="Max preview environments"
                                unit="environments"
                                min={1}
                                max={50}
                                value={
                                    current.deployment.maxPreviewEnvironments
                                }
                                disabled={!canEdit}
                                inert="deployment.maxPreviewEnvironments"
                                error={issue('ps-preview')}
                                onChange={(value) => {
                                    patch('deployment', {
                                        maxPreviewEnvironments: value,
                                    })
                                }}
                            />
                            <FieldRow>
                                <FormField
                                    id="ps-rollback"
                                    label={
                                        <SettingLabel
                                            label="Enable rollback"
                                            inert="deployment.enableRollback"
                                        />
                                    }
                                    hint="Offer Rollback on a finished deployment."
                                    disabled={!canEdit}
                                >
                                    <Switch
                                        id="ps-rollback"
                                        checked={
                                            current.deployment.enableRollback
                                        }
                                        disabled={!canEdit}
                                        onCheckedChange={(checked) => {
                                            patch('deployment', {
                                                enableRollback: checked,
                                            })
                                        }}
                                    />
                                </FormField>
                            </FieldRow>
                            <FieldRow>
                                <FormField
                                    id="ps-approval"
                                    label={
                                        <SettingLabel
                                            label="Require approval for production"
                                            inert="deployment.requireApprovalForProduction"
                                        />
                                    }
                                    hint="A production deployment waits for a second person."
                                    disabled={!canEdit}
                                >
                                    <Switch
                                        id="ps-approval"
                                        checked={
                                            current.deployment
                                                .requireApprovalForProduction
                                        }
                                        disabled={!canEdit}
                                        onCheckedChange={(checked) => {
                                            patch('deployment', {
                                                requireApprovalForProduction:
                                                    checked,
                                            })
                                        }}
                                    />
                                </FormField>
                            </FieldRow>
                        </Rows>
                    </div>

                    <div className="space-y-3">
                        <h3 className="text-muted-foreground text-xs font-medium tracking-[0.18em] uppercase">
                            Security defaults
                        </h3>
                        <Rows>
                            <FieldRow>
                                <FormField
                                    id="ps-https"
                                    label="Redirect HTTP to HTTPS"
                                    hint="Applied to this project's public routes."
                                    disabled={!canEdit}
                                >
                                    <Switch
                                        id="ps-https"
                                        checked={
                                            current.security.enableHttpsRedirect
                                        }
                                        disabled={!canEdit}
                                        onCheckedChange={(checked) => {
                                            patch('security', {
                                                enableHttpsRedirect: checked,
                                            })
                                        }}
                                    />
                                </FormField>
                            </FieldRow>
                            <FieldRow>
                                <FormField
                                    id="ps-basic"
                                    label={
                                        <SettingLabel
                                            label="Basic auth"
                                            inert="security.enableBasicAuth"
                                        />
                                    }
                                    hint="A username and password on the project's public routes."
                                    disabled={!canEdit}
                                >
                                    <Switch
                                        id="ps-basic"
                                        checked={
                                            current.security.enableBasicAuth
                                        }
                                        disabled={!canEdit}
                                        onCheckedChange={(checked) => {
                                            patch('security', {
                                                enableBasicAuth: checked,
                                            })
                                        }}
                                    />
                                </FormField>
                            </FieldRow>
                            <FieldRow>
                                <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
                                    <span>
                                        {securityFacts.allowedDomains} allowed
                                        domain
                                        {securityFacts.allowedDomains === 1
                                            ? ''
                                            : 's'}
                                        , {securityFacts.ipWhitelist} IP
                                        allow-list{' '}
                                        {securityFacts.ipWhitelist === 1
                                            ? 'entry'
                                            : 'entries'}
                                        .
                                    </span>
                                    <InertSettingBadge id="security.allowedDomains" />
                                    <InertSettingBadge id="security.ipWhitelist" />
                                </p>
                            </FieldRow>
                        </Rows>
                    </div>

                    <div className="space-y-3">
                        <h3 className="text-muted-foreground text-xs font-medium tracking-[0.18em] uppercase">
                            Resource defaults
                        </h3>
                        <Rows>
                            <FieldRow>
                                <FormField
                                    id="ps-cpu"
                                    label={
                                        <SettingLabel
                                            label="CPU limit"
                                            inert="resources.defaultCpuLimit"
                                        />
                                    }
                                    hint="Copied into a new service, e.g. 0.5."
                                    disabled={!canEdit}
                                    error={issue('ps-cpu')}
                                >
                                    <Input
                                        id="ps-cpu"
                                        value={current.resource.defaultCpuLimit}
                                        disabled={!canEdit}
                                        onChange={(event) => {
                                            patch('resource', {
                                                defaultCpuLimit:
                                                    event.target.value,
                                            })
                                        }}
                                    />
                                </FormField>
                            </FieldRow>
                            <FieldRow>
                                <FormField
                                    id="ps-memory"
                                    label={
                                        <SettingLabel
                                            label="Memory limit"
                                            inert="resources.defaultMemoryLimit"
                                        />
                                    }
                                    hint="e.g. 512Mi."
                                    disabled={!canEdit}
                                    error={issue('ps-memory')}
                                >
                                    <Input
                                        id="ps-memory"
                                        value={
                                            current.resource.defaultMemoryLimit
                                        }
                                        disabled={!canEdit}
                                        onChange={(event) => {
                                            patch('resource', {
                                                defaultMemoryLimit:
                                                    event.target.value,
                                            })
                                        }}
                                    />
                                </FormField>
                            </FieldRow>
                            <FieldRow>
                                <FormField
                                    id="ps-storage"
                                    label={
                                        <SettingLabel
                                            label="Storage limit"
                                            inert="resources.defaultStorageLimit"
                                        />
                                    }
                                    hint="e.g. 1Gi."
                                    disabled={!canEdit}
                                    error={issue('ps-storage')}
                                >
                                    <Input
                                        id="ps-storage"
                                        value={
                                            current.resource.defaultStorageLimit
                                        }
                                        disabled={!canEdit}
                                        onChange={(event) => {
                                            patch('resource', {
                                                defaultStorageLimit:
                                                    event.target.value,
                                            })
                                        }}
                                    />
                                </FormField>
                            </FieldRow>
                            <NumberField
                                id="ps-max-services"
                                label="Max services per project"
                                unit="services"
                                min={1}
                                max={100}
                                value={current.resource.maxServicesPerProject}
                                disabled={!canEdit}
                                inert="resources.maxServicesPerProject"
                                error={issue('ps-max-services')}
                                onChange={(value) => {
                                    patch('resource', {
                                        maxServicesPerProject: value,
                                    })
                                }}
                            />
                        </Rows>
                    </div>
                </div>

                {canEdit ? (
                    <div className="mt-6 space-y-2">
                        {failure === null ? null : (
                            <p
                                role="alert"
                                className="text-destructive text-sm"
                            >
                                {failure}
                            </p>
                        )}
                        <FormSaveBar
                            dirtyCount={guard.dirtyCount}
                            pending={pending}
                            invalidFields={issues}
                            onSave={() => {
                                void save()
                            }}
                            onDiscard={() => {
                                setDraft(null)
                                setFailure(null)
                            }}
                        />
                    </div>
                ) : null}
            </Form>

            <ProjectContractsCard projectId={projectId} />
        </div>
    )
}

/** A label plus the marker for a setting nothing reads yet. */
function SettingLabel({
    label,
    inert,
}: {
    label: string
    inert: InertSettingId
}) {
    return (
        <span className="flex flex-wrap items-center gap-1.5">
            {label}
            <InertSettingBadge id={inert} />
        </span>
    )
}

function NumberField({
    id,
    label,
    unit,
    min,
    max,
    value,
    disabled,
    inert,
    error,
    onChange,
}: {
    id: string
    label: string
    unit: string
    min: number
    max: number
    value: number
    disabled: boolean
    inert?: InertSettingId
    error?: string
    onChange: (value: number) => void
}) {
    return (
        <FieldRow>
            <FormField
                id={id}
                label={
                    inert === undefined ? (
                        label
                    ) : (
                        <SettingLabel label={label} inert={inert} />
                    )
                }
                hint={`${String(min)} to ${String(max)} ${unit}.`}
                disabled={disabled}
                error={error}
            >
                <Input
                    id={id}
                    type="number"
                    inputMode="numeric"
                    min={min}
                    max={max}
                    value={Number.isFinite(value) ? String(value) : ''}
                    disabled={disabled}
                    onChange={(event) => {
                        onChange(event.target.valueAsNumber)
                    }}
                />
            </FormField>
        </FieldRow>
    )
}
