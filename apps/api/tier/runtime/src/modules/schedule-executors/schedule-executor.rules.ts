import { createHash } from 'node:crypto'

import { parseCron } from '@deployer/capabilities'

import type {
    SchedulePlacement,
    ScheduleStepDefinition,
} from '@deployer/schema/global/runtime/schedule'

import {
    dependencyMissing,
    executorRefused,
    KUBERNETES_MANUAL_PATH,
    NOMAD_MANUAL_PATH,
    type ScheduleExecutorProvider,
    type ScheduleExecutorRefusalCode,
} from './schedule-executor.errors'

export type ExecutorSchedule = {
    readonly id: string
    readonly serviceId: string
    readonly name: string
    readonly enabled: boolean
    readonly kind: 'cron' | 'interval'
    readonly expression: string
    readonly timezone: string
    readonly overlap: 'skip' | 'allow' | 'replace'
    readonly command: string | null
    readonly steps: readonly ScheduleStepDefinition[] | null
    readonly placement: SchedulePlacement
    readonly retries: number
    readonly timeoutSeconds: number
    readonly ttlSeconds: number
    readonly rowVersion: number
}

export type ExecutorScope = {
    readonly scheduleId: string
    readonly serviceId: string
    readonly organizationId: string
    readonly projectId: string
}

export type ExecutorConfigInput = {
    readonly provider: ScheduleExecutorProvider
    readonly clusterId?: string | undefined
    readonly namespace?: string | undefined
    readonly datacenter?: string | undefined
    readonly jobName?: string | undefined
}

export type NormalizedPlacement = {
    readonly provider: ScheduleExecutorProvider
    readonly clusterId: string
    readonly namespace: string
    readonly datacenter: string
    readonly jobName: string
}

export type ResolvedExternalWorkload = {
    readonly image: string
    readonly command: string | null
    readonly env: Readonly<Record<string, string>>
}

export type ExecutorMappingStatus =
    | 'pending'
    | 'provisioned'
    | 'active'
    | 'suspended'
    | 'failed'
    | 'deleted'
    | 'unknown'

export type ExternalStatusParse = {
    readonly status: ExecutorMappingStatus
    readonly externalUid: string | null
    readonly externalName: string | null
    readonly lastError: string | null
    readonly detail: Record<string, unknown>
}

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
const NOMAD_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/
const PLACEMENT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const KUBERNETES_CRONJOB_MAX = 52
const KUBERNETES_JOB_MAX = 63
const MAX_DETAIL_STRING = 500

export function normalizeIdempotencyKey(value: string): string {
    const key = value.trim()
    if (key.length < 1 || key.length > 200) {
        throw executorRefused(
            'invalid_config',
            'idempotencyKey must be between 1 and 200 characters'
        )
    }
    return key
}

function assertCron(
    schedule: ExecutorSchedule,
    provider: ScheduleExecutorProvider
): void {
    const providerLabel =
        provider === 'kubernetes' ? 'Kubernetes CronJob' : 'Nomad periodic job'
    if (schedule.kind === 'interval') {
        throw executorRefused(
            'interval_unsupported',
            `${providerLabel} requires a 5-field cron expression; interval '${schedule.expression}' cannot be represented. Use kind 'cron' or place the schedule on Docker/Swarm.`,
            {
                dependency: null,
                manualPath:
                    'Create a cron expression for the external scheduler or keep this schedule on Docker/Swarm.',
            }
        )
    }
    const expression = schedule.expression.trim()
    const parts = expression.split(/\s+/).filter((part) => part.length > 0)
    if (expression.startsWith('@') || parts.length !== 5) {
        throw executorRefused(
            'cron_invalid',
            `${providerLabel} requires exactly five cron fields (minute hour day-of-month month day-of-week); got '${expression}'`,
            {
                manualPath: 'Write a standard five-field cron expression.',
            }
        )
    }
    const parsed = parseCron(expression)
    if (!parsed.ok) {
        throw executorRefused('cron_invalid', parsed.reason, {
            manualPath: 'Fix the cron expression and retry.',
        })
    }
}

function assertDnsLabel(value: string, field: string, maxLength: number): void {
    if (
        value.length === 0 ||
        value.length > maxLength ||
        !DNS_LABEL.test(value)
    ) {
        throw executorRefused(
            'name_invalid',
            `${field} must be a DNS-1123 label (lowercase letters, digits and '-', at most ${String(maxLength)} characters; got '${value}')`
        )
    }
}

function assertNamespaceLabel(value: string, maxLength: number): void {
    if (
        value.length === 0 ||
        value.length > maxLength ||
        !DNS_LABEL.test(value)
    ) {
        throw executorRefused(
            'namespace_invalid',
            `namespace must be a DNS-1123 label (lowercase letters, digits and '-', at most ${String(maxLength)} characters; got '${value}')`
        )
    }
}

function assertNomadName(value: string, field: string): void {
    if (value.length === 0 || value.length > 128 || !NOMAD_NAME.test(value)) {
        throw executorRefused(
            'name_invalid',
            `${field} must use letters, digits, '_' or '-' and start with a letter or digit (got '${value}')`
        )
    }
}

function derivedJobName(schedule: ExecutorSchedule): string {
    const service = schedule.serviceId.replace(/[^A-Za-z0-9]/g, '').slice(0, 8)
    const id = schedule.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 8)
    return `deployer-sched-${service}-${id}`.toLowerCase()
}

/**
 * Pure placement/config validation. Missing external dependencies are typed
 * refusals naming the dependency and manual path; invalid cron/names/config
 * are typed refusals naming the field. Caller-supplied labels/tenant ids are not
 * part of this type and strict contract schemas reject them.
 */
export function validatePlacementConfig(input: {
    readonly schedule: ExecutorSchedule
    readonly config: ExecutorConfigInput
}): NormalizedPlacement {
    const { schedule, config } = input
    const provider = config.provider
    const scheduleProvider = schedule.placement.provider
    if (scheduleProvider !== 'docker' && scheduleProvider !== provider) {
        throw executorRefused(
            'placement_mismatch',
            `Schedule placement is '${scheduleProvider}', but the external executor config names '${provider}'`,
            {
                manualPath: `Change the schedule placement to '${provider}' or configure the '${scheduleProvider}' executor.`,
            }
        )
    }
    assertCron(schedule, provider)
    const rawSteps = schedule.steps ?? []
    if (rawSteps.length > 1) {
        throw executorRefused(
            'multi_step_unsupported',
            `External ${provider === 'kubernetes' ? 'CronJob' : 'Nomad periodic job'} execution supports one command or one step; this schedule defines ${String(rawSteps.length)} ordered steps`,
            {
                manualPath:
                    'Use one single command for external placement or keep the multi-step schedule on Docker/Swarm.',
            }
        )
    }

    if (provider === 'kubernetes') {
        const clusterId = config.clusterId?.trim() ?? ''
        if (clusterId === '') {
            throw dependencyMissing({
                dependency: 'kubernetes-cluster-id',
                manualPath: KUBERNETES_MANUAL_PATH,
                reason: 'Kubernetes placement requires clusterId before the CronJob can be provisioned',
            })
        }
        if (clusterId.length > 128 || !PLACEMENT_ID.test(clusterId)) {
            throw executorRefused(
                'name_invalid',
                `clusterId '${clusterId}' is not a valid placement identifier`
            )
        }
        const namespace = config.namespace?.trim() ?? ''
        if (namespace === '') {
            throw dependencyMissing({
                dependency: 'kubernetes-namespace',
                manualPath: KUBERNETES_MANUAL_PATH,
                reason: 'Kubernetes placement requires namespace before the CronJob can be provisioned',
            })
        }
        assertNamespaceLabel(namespace, 63)
        const jobName = (
            config.jobName?.trim() || derivedJobName(schedule)
        ).toLowerCase()
        assertDnsLabel(jobName, 'jobName', KUBERNETES_CRONJOB_MAX)
        return {
            provider,
            clusterId,
            namespace,
            datacenter: '',
            jobName,
        }
    }

    const nomadClusterId = config.clusterId?.trim() ?? ''
    if (nomadClusterId !== '') {
        throw dependencyMissing({
            dependency: 'nomad-cluster-registry',
            manualPath: NOMAD_MANUAL_PATH,
            reason: `Nomad has no cluster registry: clusterId '${nomadClusterId}' cannot be resolved; configure the single Nomad environment (NOMAD_ADDR) or remove clusterId`,
        })
    }
    const namespace = config.namespace?.trim() ?? ''
    if (namespace !== '' && !NOMAD_NAME.test(namespace)) {
        throw executorRefused(
            'namespace_invalid',
            `Nomad namespace '${namespace}' is not valid`
        )
    }
    const datacenter = config.datacenter?.trim() ?? ''
    if (datacenter === '') {
        throw dependencyMissing({
            dependency: 'nomad-datacenter',
            manualPath: NOMAD_MANUAL_PATH,
            reason: 'Nomad placement requires datacenter before the periodic job can be provisioned',
        })
    }
    if (!NOMAD_NAME.test(datacenter)) {
        throw executorRefused(
            'name_invalid',
            `Nomad datacenter '${datacenter}' is not valid`
        )
    }
    const jobName = config.jobName?.trim() || derivedJobName(schedule)
    assertNomadName(jobName, 'jobName')
    return {
        provider,
        clusterId: '',
        namespace,
        datacenter,
        jobName,
    }
}

export function boundKubernetesNamespace(
    allowedNamespace: string,
    requestedNamespace: string
): string {
    const allowed = allowedNamespace.trim()
    const requested = requestedNamespace.trim()
    if (allowed === '') {
        throw dependencyMissing({
            dependency: 'kubernetes-namespace',
            manualPath: KUBERNETES_MANUAL_PATH,
            reason: 'The resolved Kubernetes cluster has no configured namespace',
        })
    }
    if (requested !== allowed) {
        throw executorRefused(
            'namespace_not_allowed',
            `namespace '${requested}' is outside the resolved Kubernetes cluster namespace '${allowed}'`,
            {
                dependency: null,
                manualPath: `Use namespace '${allowed}' or update the cluster namespace in the cluster registry.`,
            }
        )
    }
    return allowed
}

export function boundNomadNamespace(
    allowedNamespace: string | null,
    requestedNamespace: string
): string {
    const allowed = (allowedNamespace?.trim() || 'default').trim()
    const requested = requestedNamespace.trim()
    if (requested !== '' && requested !== allowed) {
        throw executorRefused(
            'namespace_not_allowed',
            `namespace '${requested}' is outside the resolved Nomad namespace '${allowed}'`,
            {
                dependency: null,
                manualPath: `Use namespace '${allowed}' or set NOMAD_NAMESPACE to the intended namespace.`,
            }
        )
    }
    return allowed
}

function sanitizeLabelValue(value: string): string {
    const normalized = value
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^[^A-Za-z0-9]+/, '')
        .replace(/[^A-Za-z0-9]+$/, '')
        .slice(0, 63)
    return normalized === '' ? 'unknown' : normalized
}

/** Server-derived ownership labels; caller input cannot set or override them. */
export function ownershipLabels(scope: ExecutorScope): Record<string, string> {
    return {
        'deployer.managed': 'true',
        'deployer.managed_by': 'schedule_executor',
        'deployer.organization_id': sanitizeLabelValue(scope.organizationId),
        'deployer.project_id': sanitizeLabelValue(scope.projectId),
        'deployer.service_id': sanitizeLabelValue(scope.serviceId),
        'deployer.schedule_id': sanitizeLabelValue(scope.scheduleId),
    }
}

function envEntries(env: Readonly<Record<string, string>>): {
    name: string
    value: string
}[] {
    return Object.entries(env)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([name, value]) => ({ name, value }))
}

function concurrencyPolicyOf(
    overlap: ExecutorSchedule['overlap']
): 'Allow' | 'Forbid' | 'Replace' {
    return overlap === 'skip'
        ? 'Forbid'
        : overlap === 'replace'
          ? 'Replace'
          : 'Allow'
}

/** Real batch/v1 CronJob manifest with server-derived ownership labels. */
export function buildKubernetesCronJobManifest(input: {
    readonly scope: ExecutorScope
    readonly schedule: ExecutorSchedule
    readonly placement: NormalizedPlacement
    readonly workload: ResolvedExternalWorkload
}): Record<string, unknown> {
    const { scope, schedule, placement, workload } = input
    if (placement.provider !== 'kubernetes') {
        throw executorRefused(
            'placement_mismatch',
            'Expected Kubernetes placement when building a CronJob manifest'
        )
    }
    assertCron(schedule, 'kubernetes')
    assertNamespaceLabel(placement.namespace, 63)
    assertDnsLabel(placement.jobName, 'jobName', KUBERNETES_CRONJOB_MAX)
    const labels = ownershipLabels(scope)
    const container = {
        name: 'job',
        image: workload.image,
        ...(workload.command === null || workload.command.trim() === ''
            ? {}
            : { command: ['/bin/sh', '-lc', workload.command] }),
        env: envEntries(workload.env),
    }
    const jobSpec = {
        backoffLimit: Math.max(0, Math.trunc(schedule.retries)),
        activeDeadlineSeconds: Math.max(1, Math.trunc(schedule.timeoutSeconds)),
        ttlSecondsAfterFinished: Math.max(
            1,
            Math.min(86_400, Math.trunc(schedule.ttlSeconds))
        ),
        template: {
            metadata: { labels },
            spec: {
                restartPolicy: 'Never',
                containers: [container],
            },
        },
    }
    return {
        apiVersion: 'batch/v1',
        kind: 'CronJob',
        metadata: {
            name: placement.jobName,
            namespace: placement.namespace,
            labels,
        },
        spec: {
            schedule: schedule.expression.trim(),
            ...(schedule.timezone.trim() !== '' &&
            schedule.timezone.trim() !== 'UTC'
                ? { timeZone: schedule.timezone.trim() }
                : {}),
            suspend: false,
            concurrencyPolicy: concurrencyPolicyOf(schedule.overlap),
            successfulJobsHistoryLimit: 3,
            failedJobsHistoryLimit: 1,
            jobTemplate: {
                metadata: { labels },
                spec: jobSpec,
            },
        },
    }
}

/** Real Nomad periodic batch job manifest with server-derived ownership meta. */
export function buildNomadPeriodicJobManifest(input: {
    readonly scope: ExecutorScope
    readonly schedule: ExecutorSchedule
    readonly placement: NormalizedPlacement
    readonly workload: ResolvedExternalWorkload
}): Record<string, unknown> {
    const { scope, schedule, placement, workload } = input
    if (placement.provider !== 'nomad') {
        throw executorRefused(
            'placement_mismatch',
            'Expected Nomad placement when building a periodic job manifest'
        )
    }
    assertCron(schedule, 'nomad')
    assertNomadName(placement.jobName, 'jobName')
    assertNomadName(placement.namespace, 'namespace')
    assertNomadName(placement.datacenter, 'datacenter')
    const labels = ownershipLabels(scope)
    const command = workload.command?.trim() ?? ''
    return {
        ID: placement.jobName,
        Name: placement.jobName,
        Namespace: placement.namespace,
        Datacenters: [placement.datacenter],
        Type: 'batch',
        Priority: 50,
        Stop: false,
        Periodic: {
            Enabled: true,
            Specs: [schedule.expression.trim()],
            ProhibitOverlap: schedule.overlap === 'skip',
            TimeZone: schedule.timezone.trim() || 'UTC',
        },
        Meta: labels,
        TaskGroups: [
            {
                Name: 'schedule',
                Count: 1,
                RestartPolicy: {
                    Attempts: Math.max(0, Math.trunc(schedule.retries)),
                    Interval: 1_800_000_000_000,
                    Delay: 0,
                    Mode: 'fail',
                },
                Tasks: [
                    {
                        Name: 'job',
                        Driver: 'docker',
                        Config: {
                            image: workload.image,
                            force_pull: false,
                            ...(command === ''
                                ? {}
                                : {
                                      command: '/bin/sh',
                                      args: ['-lc', command],
                                  }),
                        },
                        Env: Object.fromEntries(
                            Object.entries(workload.env).sort(([a], [b]) =>
                                a.localeCompare(b)
                            )
                        ),
                    },
                ],
            },
        ],
    }
}

export function kubernetesTriggerJobName(input: {
    readonly cronJobName: string
    readonly scheduleId: string
    readonly idempotencyKey: string
}): string {
    const suffix = createHash('sha256')
        .update(`${input.scheduleId}|${input.idempotencyKey}`)
        .digest('hex')
        .slice(0, 8)
    const base = input.cronJobName
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, KUBERNETES_CRONJOB_MAX)
        .replace(/-+$/g, '')
    return `${base === '' ? 'schedule' : base}-t-${suffix}`
}

export function nomadTriggerJobName(input: {
    readonly jobName: string
    readonly scheduleId: string
    readonly idempotencyKey: string
}): string {
    const suffix = createHash('sha256')
        .update(`${input.scheduleId}|${input.idempotencyKey}`)
        .digest('hex')
        .slice(0, 8)
    const base = input.jobName
        .replace(/[^A-Za-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 110)
        .replace(/-+$/g, '')
    return `${base === '' ? 'schedule' : base}-t-${suffix}`
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function stringField(
    record: Record<string, unknown> | null,
    key: string
): string | null {
    const value = record?.[key]
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** Build a batch/v1 Job from the CronJob's jobTemplate with owner ref + labels. */
export function buildKubernetesTriggerJob(input: {
    readonly cronJob: Record<string, unknown>
    readonly name: string
    readonly namespace: string
    readonly labels: Readonly<Record<string, string>>
}): Record<string, unknown> {
    const metadata = asRecord(input.cronJob.metadata)
    const spec = asRecord(input.cronJob.spec)
    const jobTemplate = asRecord(spec?.jobTemplate)
    const jobTemplateMetadata = asRecord(jobTemplate?.metadata)
    const jobTemplateSpec = asRecord(jobTemplate?.spec)
    if (jobTemplateSpec === null) {
        throw executorRefused(
            'source_unavailable',
            'The Kubernetes CronJob has no spec.jobTemplate.spec to trigger',
            { manualPath: KUBERNETES_MANUAL_PATH }
        )
    }
    const uid = stringField(metadata, 'uid')
    const cronJobName = stringField(metadata, 'name') ?? input.name
    const cronJobNamespace =
        stringField(metadata, 'namespace') ?? input.namespace
    if (cronJobNamespace !== input.namespace) {
        throw executorRefused(
            'namespace_not_allowed',
            `CronJob namespace '${cronJobNamespace}' does not match the resolved namespace '${input.namespace}'`,
            { manualPath: KUBERNETES_MANUAL_PATH }
        )
    }
    const templateLabels = asRecord(jobTemplateMetadata?.labels) ?? {}
    const mergedTemplateLabels = Object.fromEntries(
        Object.entries(templateLabels).filter(
            ([, value]) => typeof value === 'string'
        )
    )
    const labels = {
        ...mergedTemplateLabels,
        ...ownershipLabels({
            scheduleId: input.labels['deployer.schedule_id'] ?? '',
            serviceId: input.labels['deployer.service_id'] ?? '',
            organizationId: input.labels['deployer.organization_id'] ?? '',
            projectId: input.labels['deployer.project_id'] ?? '',
        }),
        ...input.labels,
    }
    return {
        apiVersion: 'batch/v1',
        kind: 'Job',
        metadata: {
            name: input.name,
            namespace: input.namespace,
            labels,
            annotations: { 'cronjob.kubernetes.io/instantiate': 'manual' },
            ...(uid === null
                ? {}
                : {
                      ownerReferences: [
                          {
                              apiVersion: 'batch/v1',
                              kind: 'CronJob',
                              name: cronJobName,
                              uid,
                              controller: true,
                              blockOwnerDeletion: true,
                          },
                      ],
                  }),
        },
        spec: structuredClone(jobTemplateSpec),
    }
}

/** Build a one-shot Nomad batch job from a read periodic job. */
export function buildNomadTriggerJob(input: {
    readonly periodicJob: Record<string, unknown>
    readonly name: string
    readonly labels: Readonly<Record<string, string>>
}): Record<string, unknown> {
    if (!Array.isArray(input.periodicJob.TaskGroups)) {
        throw executorRefused(
            'source_unavailable',
            'The Nomad periodic job has no TaskGroups to trigger',
            { manualPath: NOMAD_MANUAL_PATH }
        )
    }
    const clone = structuredClone(input.periodicJob)
    const existingMeta = asRecord(clone.Meta) ?? {}
    clone.ID = input.name
    clone.Name = input.name
    clone.Type = 'batch'
    clone.Stop = false
    delete clone.Periodic
    delete clone.ParameterizedJob
    clone.Meta = { ...existingMeta, ...input.labels }
    return clone
}

/** Parse Kubernetes CronJob status + latest Job conditions without inventing facts. */
export function parseKubernetesCronJobStatus(
    cronJob: Record<string, unknown> | null,
    jobs: readonly Record<string, unknown>[]
): ExternalStatusParse {
    if (cronJob === null) {
        return {
            status: 'deleted',
            externalUid: null,
            externalName: null,
            lastError: null,
            detail: { observed: false, status: 'deleted' },
        }
    }
    const metadata = asRecord(cronJob.metadata)
    const spec = asRecord(cronJob.spec)
    const status = asRecord(cronJob.status)
    const externalName = stringField(metadata, 'name')
    const externalUid = stringField(metadata, 'uid')
    const suspended = spec?.suspend === true
    const activeRaw = status?.active
    const activeKnown =
        typeof activeRaw === 'number' || Array.isArray(activeRaw)
    const activeCount =
        typeof activeRaw === 'number'
            ? activeRaw
            : Array.isArray(activeRaw)
              ? activeRaw.length
              : null
    const lastScheduleTime = stringField(status, 'lastScheduleTime')
    const lastSuccessfulTime = stringField(status, 'lastSuccessfulTime')

    const jobRows = jobs
        .map((job) => {
            const jobMeta = asRecord(job.metadata)
            const jobStatus = asRecord(job.status)
            const conditions = Array.isArray(jobStatus?.conditions)
                ? jobStatus.conditions
                      .map((entry) => asRecord(entry))
                      .filter(
                          (entry): entry is Record<string, unknown> =>
                              entry !== null
                      )
                      .map((entry) => ({
                          type: stringField(entry, 'type'),
                          status: stringField(entry, 'status'),
                          reason: stringField(entry, 'reason'),
                          message: stringField(entry, 'message'),
                      }))
                : []
            const complete = conditions.some(
                (condition) =>
                    condition.type === 'Complete' && condition.status === 'True'
            )
            const failedCondition = conditions.find(
                (condition) =>
                    condition.type === 'Failed' && condition.status === 'True'
            )
            const running =
                typeof jobStatus?.active === 'number' && jobStatus.active > 0
            const jobState = complete
                ? 'succeeded'
                : failedCondition !== undefined
                  ? 'failed'
                  : running
                    ? 'running'
                    : 'unknown'
            return {
                name: stringField(jobMeta, 'name'),
                createdAt: stringField(jobMeta, 'creationTimestamp') ?? '',
                state: jobState,
                conditions,
                error:
                    failedCondition !== undefined
                        ? (failedCondition.message ??
                          failedCondition.reason ??
                          'Job failed')
                        : null,
            }
        })
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    const latestJob = jobRows[0] ?? null
    const latestFailed =
        latestJob !== null && latestJob.state === 'failed' ? latestJob : null
    const mappingStatus: ExecutorMappingStatus = suspended
        ? 'suspended'
        : latestFailed !== null
          ? 'failed'
          : (activeKnown && (activeCount ?? 0) > 0) ||
              (latestJob !== null && latestJob.state === 'running')
            ? 'active'
            : 'provisioned'
    return {
        status: mappingStatus,
        externalUid,
        externalName,
        lastError: latestFailed?.error ?? null,
        detail: {
            suspended,
            active: activeCount,
            lastScheduleTime,
            lastSuccessfulTime,
            latestJob,
            jobCount: jobRows.length,
        },
    }
}

/** Parse Nomad job + allocations + deployment without fabricating active/success. */
export function parseNomadJobStatus(input: {
    readonly job: Record<string, unknown> | null
    readonly allocations: readonly Record<string, unknown>[]
    readonly deployment: Record<string, unknown> | null
}): ExternalStatusParse {
    if (input.job === null) {
        return {
            status: 'deleted',
            externalUid: null,
            externalName: null,
            lastError: null,
            detail: { observed: false, status: 'deleted' },
        }
    }
    const jobId = stringField(input.job, 'ID') ?? stringField(input.job, 'Name')
    const stopRequested = input.job.Stop === true
    const jobStatus = stringField(input.job, 'Status')
    const allocationRows = input.allocations.map((allocation) => {
        const taskStates = asRecord(allocation.TaskStates)
        const firstTask =
            taskStates === null ? null : asRecord(Object.values(taskStates)[0])
        return {
            id: stringField(allocation, 'ID'),
            clientStatus: stringField(allocation, 'ClientStatus'),
            desiredStatus: stringField(allocation, 'DesiredStatus'),
            modifyTime:
                typeof allocation.ModifyTime === 'number'
                    ? allocation.ModifyTime
                    : 0,
            error:
                stringField(firstTask, 'Failed') === null
                    ? null
                    : (() => {
                          const events = Array.isArray(firstTask?.Events)
                              ? firstTask.Events
                              : []
                          const last = asRecord(events[events.length - 1])
                          return stringField(last, 'DisplayMessage')
                      })(),
        }
    })
    const latestAllocation =
        [...allocationRows].sort(
            (left, right) => right.modifyTime - left.modifyTime
        )[0] ?? null
    const counts = {
        running: allocationRows.filter(
            (entry) => entry.clientStatus === 'running'
        ).length,
        failed: allocationRows.filter(
            (entry) =>
                entry.clientStatus === 'failed' || entry.clientStatus === 'lost'
        ).length,
        complete: allocationRows.filter(
            (entry) => entry.clientStatus === 'complete'
        ).length,
        total: allocationRows.length,
    }
    const deploymentStatus = stringField(input.deployment, 'Status')
    const deploymentDescription = stringField(
        input.deployment,
        'StatusDescription'
    )
    const latestFailed =
        latestAllocation !== null &&
        (latestAllocation.clientStatus === 'failed' ||
            latestAllocation.clientStatus === 'lost')
    const deploymentFailed = deploymentStatus === 'failed'
    const mappingStatus: ExecutorMappingStatus = stopRequested
        ? 'suspended'
        : deploymentFailed || latestFailed
          ? 'failed'
          : counts.running > 0
            ? 'active'
            : jobStatus === 'dead' && !stopRequested
              ? 'failed'
              : 'provisioned'
    const lastError = deploymentFailed
        ? (deploymentDescription ?? 'Nomad deployment failed')
        : latestFailed
          ? (latestAllocation?.error ?? 'Nomad allocation failed')
          : jobStatus === 'dead' && !stopRequested
            ? 'Nomad job status is dead'
            : null
    return {
        status: mappingStatus,
        externalUid: null,
        externalName: jobId,
        lastError,
        detail: {
            jobStatus,
            stop: stopRequested,
            allocations: counts,
            latestAllocation,
            deploymentStatus,
            deploymentDescription,
        },
    }
}

export function canonicalJson(value: unknown): string {
    const normalize = (entry: unknown): unknown => {
        if (Array.isArray(entry)) return entry.map(normalize)
        if (entry !== null && typeof entry === 'object') {
            return Object.fromEntries(
                Object.entries(entry as Record<string, unknown>)
                    .filter(([, item]) => item !== undefined)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([key, item]) => [key, normalize(item)])
            )
        }
        return entry
    }
    return JSON.stringify(normalize(value))
}

export function sha256Hex(value: string): string {
    return createHash('sha256').update(value).digest('hex')
}

export function specHashOf(manifest: Record<string, unknown>): string {
    return sha256Hex(canonicalJson(manifest))
}

export function requestHashOf(input: {
    readonly operation: string
    readonly scheduleId: string
    readonly provider: ScheduleExecutorProvider
    readonly payload: unknown
}): string {
    return sha256Hex(
        canonicalJson({
            operation: input.operation,
            scheduleId: input.scheduleId,
            provider: input.provider,
            payload: input.payload,
        })
    )
}

const SENSITIVE_KEY =
    /token|secret|password|credential|kubeconfig|authorization|^env$|environment/i

/** Bounded redaction for operation detail metadata; secrets never persist. */
export function redactDetail(
    detail: Record<string, unknown> | null | undefined,
    depth = 0
): Record<string, unknown> | null {
    if (detail === null || detail === undefined) return null
    if (depth > 4) return { truncated: true }
    const output: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(detail)) {
        if (SENSITIVE_KEY.test(key)) continue
        if (typeof value === 'string') {
            output[key] = value.slice(0, MAX_DETAIL_STRING)
        } else if (
            typeof value === 'number' ||
            typeof value === 'boolean' ||
            value === null
        ) {
            output[key] = value
        } else if (Array.isArray(value)) {
            output[key] = value
                .slice(0, 50)
                .map((item) =>
                    typeof item === 'object' && item !== null
                        ? redactDetail(
                              item as Record<string, unknown>,
                              depth + 1
                          )
                        : typeof item === 'string'
                          ? item.slice(0, MAX_DETAIL_STRING)
                          : item
                )
        } else if (typeof value === 'object') {
            output[key] = redactDetail(
                value as Record<string, unknown>,
                depth + 1
            )
        }
    }
    return output
}
