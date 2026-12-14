'use client'

import { useEffect } from 'react'

import {
    Button,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    rules,
    Select,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { useDryRunRelease, useTriggerRelease } from '@/domains/releases/hooks'
import { useServiceEnvironments } from '@/domains/services/hooks'
import { ReleasePlanList } from '@/domains/source/components/release-plan-list'
import { readComposeSnapshot } from '@/domains/topology/components/compose-review'
import {
    planServiceComposeReview,
    useServiceComposeReview,
} from '@/domains/topology/compose/compose-review-hooks'
import {
    composeGateBlocks,
    composeGateReason,
    composeGateStatusOf,
    composeSourceFromServer,
} from '@/domains/topology/compose/compose-review-server'
import { setServiceComposeSource } from '@/domains/topology/core/state'
import { useProjectTopology } from '@/domains/topology/core/store'
import {
    useProjectContext,
    useProjectGroups,
} from '@/domains/tree/hooks/use-project-groups'
import { AppLink } from '@/lib/nav/app-link'
import { ReleasesReleaseId, ServicesServiceId } from '@/routes'
import { usePush } from '@/routes/hooks'

/** Services that deploy a saved container image: they have no branch or commit to choose. */
const IMAGE_PROVIDERS = new Set(['container-registry', 'artifact-bundle'])

/**
 * "Start release": pick the service, the environment and, for a git service, optionally the
 * branch or commit. Everything else (repository, build, port) comes from the service's saved
 * settings, so a release always deploys what the service page shows.
 *
 * Pass `projectId` and `serviceId` to open with a service already chosen (the service page).
 */
export function NewReleaseSheet({
    open,
    onOpenChange,
    projectId,
    serviceId,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    projectId?: string
    serviceId?: string
}) {
    const pushRelease = usePush(ReleasesReleaseId)
    const projects = useProjectGroups()
    // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
    type Values = {
        projectId: string
        serviceId: string
        /** The chosen service's provider, so field visibility does not wait for a refetch. */
        serviceProvider: string
        environmentId: string
        branch: string
        commitSha: string
    }

    const initial: Values = {
        projectId: projectId ?? '',
        serviceId: serviceId ?? '',
        serviceProvider: '',
        environmentId: '',
        branch: '',
        commitSha: '',
    }

    const form = useFormState<Values>({
        initial,
        // Which fields exist: a service that deploys a saved image has no branch or commit.
        // Which are required: the project first, then a service; the environment is checked
        // against the project's own list below.
        spec: {
            initial,
            fields: [
                {
                    key: 'projectId',
                    required: true,
                    requiredMessage: 'Choose a group',
                },
                // A service and an environment belong to a project: they do not exist in the
                // form until one is chosen, so they are neither rendered nor validated before.
                {
                    key: 'serviceId',
                    visible: (values) => values.projectId !== '',
                    required: true,
                    requiredMessage: 'Choose a service',
                },
                {
                    key: 'environmentId',
                    visible: (values) => values.projectId !== '',
                    required: true,
                    requiredMessage: 'Choose an environment',
                },
                {
                    key: 'branch',
                    visible: (values) =>
                        !IMAGE_PROVIDERS.has(values.serviceProvider),
                },
                {
                    key: 'commitSha',
                    visible: (values) =>
                        !IMAGE_PROVIDERS.has(values.serviceProvider),
                    rules: [
                        rules.matches(
                            /^[0-9a-fA-F]{4,64}$/,
                            'Enter a commit sha, like 3f9c2ab'
                        ),
                    ],
                },
            ],
        },
    })

    const chosenProject = form.values.projectId
    const topology = useProjectTopology(
        chosenProject === '' ? '__none__' : chosenProject
    )
    const chosenCompose = topology.state.services.find(
        (entry) => entry.serviceId === form.values.serviceId
    )?.compose
    const composeReview = useServiceComposeReview(
        form.values.serviceId,
        chosenCompose !== undefined
    )
    const composeStatus = composeReview.isError
        ? 'unavailable'
        : composeGateStatusOf(composeReview.data)
    const blockedByCompose = composeGateBlocks(
        composeStatus,
        chosenCompose !== undefined
    )
    // A release is checked against the server's review, not just the last page that looked.
    useEffect(() => {
        if (chosenCompose === undefined) return
        if (
            chosenCompose.checkedAt !== null &&
            Date.now() - Date.parse(chosenCompose.checkedAt) < 60_000
        )
            return
        let cancelled = false
        void readComposeSnapshot(chosenCompose)
            .then((snapshot) =>
                planServiceComposeReview(
                    form.values.serviceId,
                    chosenCompose,
                    snapshot
                )
            )
            .then((view) => {
                if (cancelled) return
                const next = composeSourceFromServer(view, chosenCompose)
                if (next !== null) {
                    topology.apply((state) =>
                        setServiceComposeSource(
                            state,
                            form.values.serviceId,
                            next
                        )
                    )
                }
                void composeReview.refetch()
            })
            .catch(() => {
                // The stored state is the last known truth; the submit gate reads the server.
            })
        return () => {
            cancelled = true
        }
        // The selected service and its compose identity are the trigger.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        chosenCompose?.appId,
        chosenCompose?.path,
        chosenCompose?.branch,
        form.values.serviceId,
    ])
    const context = useProjectContext(chosenProject)
    // Environments are the SERVICE's project environments, not the tree's declarations: the
    // release API resolves this id against the project's environment rows, and a declaration id
    // is a different record.
    const envs = useServiceEnvironments(form.values.serviceId)
    const pending = chosenProject !== '' && (context.pending || envs.isPending)

    const services = chosenProject === '' ? [] : context.services
    // Every environment stays listed, paused ones included and disabled: a
    // paused environment is a fact to show, not a row to hide.
    const environments = envs.data?.environments ?? []
    const activeEnvironments = environments.filter(
        (environment) => environment.active
    )
    // One active environment is the only possible answer, so it is already
    // chosen — a paused one is never auto-selected.
    const onlyEnvironmentId =
        activeEnvironments.length === 1 ? (activeEnvironments[0]?.id ?? '') : ''
    useEffect(() => {
        if (onlyEnvironmentId !== '' && form.values.environmentId === '') {
            form.set('environmentId', onlyEnvironmentId)
        }
    }, [onlyEnvironmentId, form])

    const environmentId = form.values.environmentId || onlyEnvironmentId
    const selectedService = services.find(
        (service) => service.id === form.values.serviceId
    )
    const isImage =
        IMAGE_PROVIDERS.has(form.values.serviceProvider) ||
        (selectedService !== undefined &&
            IMAGE_PROVIDERS.has(selectedService.providerId))

    function close() {
        form.reset()
    }

    const trigger = useTriggerRelease({
        onStarted: (releaseId) => {
            close()
            onOpenChange(false)
            pushRelease({ releaseId })
        },
    })
    const preview = useDryRunRelease()

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
                onOpenChange(next)
            }}
            title="Start a deployment"
            description="Deploys the service from the source saved on it. Change that on the service page."
            submitLabel="Start deployment"
            pending={trigger.pending}
            submitDisabled={!projects.ready || blockedByCompose}
            onSubmit={form.submit((values) => {
                const text = (value: string) =>
                    value.trim() === '' ? undefined : value.trim()
                const chosenEnvironment = values.environmentId
                const branch = isImage ? undefined : text(values.branch)
                const commitSha = isImage ? undefined : text(values.commitSha)
                trigger.mutate({
                    serviceId: values.serviceId,
                    environmentId: chosenEnvironment,
                    ...(branch === undefined ? {} : { branch }),
                    ...(commitSha === undefined ? {} : { commitSha }),
                })
            })}
            error={trigger.error ? errorMessage(trigger.error) : undefined}
        >
            <div className="space-y-4">
                {blockedByCompose && chosenCompose !== undefined ? (
                    <InlineAlert
                        tone="warn"
                        title={
                            composeStatus === 'missing'
                                ? 'This compose service has no reviewed baseline yet'
                                : composeStatus === 'unavailable'
                                  ? 'The compose review could not be read'
                                  : 'The compose file changed since it was reviewed'
                        }
                    >
                        {composeGateReason(composeStatus)}{' '}
                        <AppLink
                            href={ServicesServiceId(
                                { serviceId: form.values.serviceId },
                                undefined,
                                'compose-source'
                            )}
                            className="underline"
                        >
                            Open the service’s compose source
                        </AppLink>
                        .
                    </InlineAlert>
                ) : null}
                <Field label="Group" error={form.error('projectId')} required>
                    <Select
                        value={chosenProject}
                        onValueChange={(next) => {
                            form.setValues({
                                projectId: next,
                                serviceId: '',
                                serviceProvider: '',
                                environmentId: '',
                                branch: '',
                                commitSha: '',
                            })
                        }}
                        options={projects.items
                            .filter((item) => !item.archived)
                            .map((item) => ({
                                value: item.id,
                                label: item.name,
                            }))}
                        placeholder={
                            !projects.ready
                                ? 'Loading projects…'
                                : 'Choose a group'
                        }
                    />
                </Field>

                {form.visible('serviceId') ? (
                    <Field
                        label="Service"
                        error={form.error('serviceId')}
                        hint={
                            chosenProject !== '' &&
                            !pending &&
                            services.length === 0
                                ? 'This group has no service yet. Add one from the group page.'
                                : undefined
                        }
                        required
                    >
                        <Select
                            value={form.values.serviceId}
                            onValueChange={(next) => {
                                form.setValues({
                                    serviceId: next,
                                    serviceProvider:
                                        services.find(
                                            (service) => service.id === next
                                        )?.providerId ?? '',
                                    branch: '',
                                    commitSha: '',
                                })
                            }}
                            disabled={
                                chosenProject === '' || services.length === 0
                            }
                            options={services.map((service) => ({
                                value: service.id,
                                label: service.name,
                            }))}
                            placeholder="Choose a service"
                        />
                    </Field>
                ) : (
                    <p className="text-muted-foreground text-sm">
                        Choose a project first: its services and environments
                        follow.
                    </p>
                )}

                {form.visible('environmentId') ? (
                    <Field
                        label="Environment"
                        error={form.error('environmentId')}
                        hint={
                            chosenProject !== '' &&
                            !pending &&
                            environments.length === 0
                                ? "This group has no active environment. Declare one in the group's environments."
                                : chosenProject !== '' &&
                                    !pending &&
                                    activeEnvironments.length === 0
                                  ? "All of this group's environments are paused. Resume one before a release can start."
                                  : undefined
                        }
                        required
                    >
                        <Select
                            value={environmentId}
                            onValueChange={(next) => {
                                form.set('environmentId', next)
                            }}
                            disabled={
                                chosenProject === '' ||
                                environments.length === 0
                            }
                            options={environments.map((environment) => ({
                                value: environment.id,
                                label: environment.active
                                    ? environment.name
                                    : `${environment.name} — Paused`,
                                disabled: !environment.active,
                                ...(environment.active
                                    ? environment.requireApproval
                                        ? {
                                              description:
                                                  'Needs approval before it goes live',
                                          }
                                        : {}
                                    : {
                                          description:
                                              'Paused: new deployments and replica scale changes are refused',
                                      }),
                            }))}
                            placeholder="Choose an environment"
                        />
                    </Field>
                ) : null}

                {selectedService !== undefined && !isImage ? (
                    <>
                        <Field
                            label="Branch"
                            hint="Leave empty to use the branch saved on the service."
                            error={form.error('branch')}
                            optional
                        >
                            <TextInput
                                {...form.bind('branch')}
                                mono
                                autoComplete="off"
                            />
                        </Field>
                        <Field
                            label="Commit"
                            hint="Leave empty to deploy the latest commit."
                            error={form.error('commitSha')}
                            optional
                        >
                            <TextInput
                                {...form.bind('commitSha')}
                                mono
                                autoComplete="off"
                            />
                        </Field>
                    </>
                ) : null}
                {selectedService !== undefined && chosenProject !== '' ? (
                    <>
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                type="button"
                                variant="secondary"
                                disabled={
                                    environmentId === '' || preview.isPending
                                }
                                onClick={() => {
                                    const text = (value: string) =>
                                        value.trim() === ''
                                            ? undefined
                                            : value.trim()
                                    const branch = isImage
                                        ? undefined
                                        : text(form.values.branch)
                                    const commitSha = isImage
                                        ? undefined
                                        : text(form.values.commitSha)
                                    preview.mutate({
                                        serviceId: form.values.serviceId,
                                        ...(environmentId === ''
                                            ? {}
                                            : {
                                                  environmentId,
                                              }),
                                        ...(branch === undefined
                                            ? {}
                                            : { branch }),
                                        ...(commitSha === undefined
                                            ? {}
                                            : { commitSha }),
                                    })
                                }}
                            >
                                {preview.isPending
                                    ? 'Resolving…'
                                    : 'Review what will run'}
                            </Button>
                            <span className="text-muted-foreground text-xs">
                                Read-only: nothing is built or deployed.
                            </span>
                        </div>
                        {preview.error ? (
                            <InlineAlert tone="warn" title="Could not resolve">
                                {errorMessage(preview.error)}
                            </InlineAlert>
                        ) : null}
                        {preview.data ? (
                            <div className="bg-muted/40 space-y-1 rounded-md border p-3 text-sm">
                                <div>
                                    <span className="font-medium">Source:</span>{' '}
                                    {preview.data.source.ref ??
                                        preview.data.source.sourceType}{' '}
                                    ({preview.data.source.refKind})
                                </div>
                                <div>
                                    <span className="font-medium">Image:</span>{' '}
                                    {preview.data.image.reference ??
                                        'built at deploy time'}
                                    {preview.data.image.digest
                                        ? ` @ ${preview.data.image.digest.slice(0, 20)}…`
                                        : ''}
                                </div>
                                <div>
                                    <span className="font-medium">Runner:</span>{' '}
                                    {preview.data.runner.runner ?? 'default'}
                                    {preview.data.runner.strategy
                                        ? ` · ${preview.data.runner.strategy}`
                                        : ''}
                                </div>
                                <div>
                                    <span className="font-medium">
                                        Approval:
                                    </span>{' '}
                                    {preview.data.verdicts.approval.required
                                        ? `${String(preview.data.verdicts.approval.approvers)} approver(s)${preview.data.verdicts.approval.satisfiable ? '' : ' — cannot be satisfied'}`
                                        : 'not required'}
                                    {' · '}
                                    <span className="font-medium">
                                        Freeze:
                                    </span>{' '}
                                    {preview.data.verdicts.freeze.decision}
                                    {preview.data.verdicts.freeze.source ===
                                    'maintenance'
                                        ? ' (maintenance)'
                                        : ''}
                                    {' · '}
                                    <span className="font-medium">
                                        Scan:
                                    </span>{' '}
                                    {preview.data.verdicts.scan.verdict}
                                    {preview.data.verdicts.scan.lastScan ===
                                        null ||
                                    preview.data.verdicts.scan.lastScan ===
                                        undefined
                                        ? ''
                                        : ` (last release: ${preview.data.verdicts.scan.lastScan.status})`}
                                </div>
                                {preview.data.diff.changes.length > 0 ? (
                                    <div>
                                        <span className="font-medium">
                                            Changes vs live:
                                        </span>{' '}
                                        {preview.data.diff.changes
                                            .slice(0, 6)
                                            .map((change) => change.key)
                                            .join(', ')}
                                        {preview.data.diff.changes.length > 6
                                            ? '…'
                                            : ''}
                                    </div>
                                ) : null}
                            </div>
                        ) : null}
                        <ReleasePlanList
                            projectId={chosenProject}
                            serviceId={selectedService.id}
                        />
                    </>
                ) : null}
                {selectedService !== undefined && isImage ? (
                    <p className="text-muted-foreground text-sm">
                        This service deploys the container image saved on it.
                    </p>
                ) : null}
            </div>
        </FormSheet>
    )
}
