import type {
    BffScheduleExecutorMapping,
    BffScheduleExecutorOperation,
    BffScheduleExecutorState,
} from '@deployer/bff-contracts/modules/schedule-executors/schedule-executors'
import type {
    ServiceScheduleKind,
    ServiceSchedulePlacement,
    ServiceSchedulePlacementProvider,
} from '@deployer/bff-contracts'

export type ScheduleExecutorTone =
    'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'unknown'

export type ScheduleExecutorRefusalModel = {
    readonly code: string
    readonly label: string
    readonly detail: string
    readonly dependency: string | null
    readonly manualPath: string | null
}

export type ScheduleExecutorMappingModel = {
    readonly id: string
    readonly provider: BffScheduleExecutorMapping['provider']
    readonly providerLabel: string
    readonly status: BffScheduleExecutorMapping['status']
    readonly statusLabel: string
    readonly tone: ScheduleExecutorTone
    /** True only when the runtime actually observed active work. */
    readonly healthy: boolean
    readonly jobName: string
    readonly clusterId: string
    readonly namespace: string
    readonly datacenter: string
    readonly externalName: string | null
    readonly externalUid: string | null
    readonly specHash: string
    readonly rowVersion: number
    readonly lastSyncedAt: string | null
    readonly lastError: string | null
    readonly refusal: ScheduleExecutorRefusalModel | null
    readonly actions: {
        readonly canUpdate: boolean
        readonly canSuspend: boolean
        readonly canResume: boolean
        readonly canTrigger: boolean
        readonly canSync: boolean
        readonly canDelete: boolean
    }
}

export type ScheduleExecutorOperationModel = {
    readonly id: string
    readonly operation: BffScheduleExecutorOperation['operation']
    readonly operationLabel: string
    readonly status: BffScheduleExecutorOperation['status']
    readonly statusLabel: string
    readonly tone: ScheduleExecutorTone
    readonly idempotencyKey: string
    readonly actorId: string
    readonly startedAt: string
    readonly finishedAt: string | null
    readonly externalName: string | null
    readonly error: string | null
    readonly refusal: ScheduleExecutorRefusalModel | null
}

export type ScheduleExecutorNotice = {
    readonly tone: ScheduleExecutorTone
    readonly title: string
    readonly detail: string
}

export type ScheduleExecutorModel = {
    readonly provider: ServiceSchedulePlacementProvider
    readonly providerLabel: string
    readonly placementLabel: string
    readonly externalSupported: boolean
    readonly limitation: string | null
    readonly placementGaps: readonly string[]
    readonly configured: boolean
    readonly mapping: ScheduleExecutorMappingModel | null
    readonly operations: readonly ScheduleExecutorOperationModel[]
    readonly notice: ScheduleExecutorNotice | null
    readonly refusal: ScheduleExecutorRefusalModel | null
    readonly canConfigure: boolean
    readonly canCreateMapping: boolean
    readonly generatedAt: string | null
}

export type ScheduleExecutorConfigDraft = {
    readonly provider: 'kubernetes' | 'nomad'
    readonly clusterId: string
    readonly namespace: string
    readonly datacenter: string
    readonly jobName: string
}

export function scheduleExecutorProviderLabel(
    provider: ServiceSchedulePlacementProvider
): string {
    return provider === 'kubernetes'
        ? 'Kubernetes CronJob'
        : provider === 'nomad'
          ? 'Nomad periodic job'
          : 'Docker / Swarm'
}

const MAPPING_STATUS: Record<
    BffScheduleExecutorMapping['status'],
    { readonly label: string; readonly tone: ScheduleExecutorTone }
> = {
    pending: { label: 'Pending — not provisioned yet', tone: 'neutral' },
    provisioned: {
        label: 'Provisioned — resource exists; no active jobs observed',
        tone: 'info',
    },
    active: { label: 'Active — active jobs observed', tone: 'success' },
    suspended: { label: 'Suspended', tone: 'warning' },
    failed: { label: 'Failed', tone: 'danger' },
    deleted: { label: 'Deleted from provider', tone: 'neutral' },
    unknown: { label: 'Unknown — status not verified', tone: 'unknown' },
}

const OPERATION_STATUS: Record<
    BffScheduleExecutorOperation['status'],
    { readonly label: string; readonly tone: ScheduleExecutorTone }
> = {
    running: { label: 'Running', tone: 'info' },
    succeeded: { label: 'Succeeded', tone: 'success' },
    failed: { label: 'Failed', tone: 'danger' },
    refused: { label: 'Refused', tone: 'warning' },
}

const OPERATION_LABEL: Record<
    BffScheduleExecutorOperation['operation'],
    string
> = {
    create: 'Configure executor',
    update: 'Update executor',
    suspend: 'Suspend schedule',
    resume: 'Resume schedule',
    trigger: 'Trigger now',
    sync: 'Sync status',
    delete: 'Delete executor',
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function stringOrNull(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

export function refusalLabelOf(code: string): string {
    switch (code) {
        case 'dependency_missing':
            return 'External dependency missing'
        case 'cron_invalid':
            return 'Invalid cron expression'
        case 'interval_unsupported':
            return 'Interval schedule is not supported externally'
        case 'name_invalid':
            return 'Invalid resource name'
        case 'namespace_invalid':
            return 'Invalid namespace'
        case 'namespace_not_allowed':
            return 'Namespace is outside the allowed cluster namespace'
        case 'placement_mismatch':
            return 'Schedule placement does not match the executor provider'
        case 'multi_step_unsupported':
            return 'Multi-step schedule is not supported externally'
        case 'mapping_missing':
            return 'Executor mapping is not configured'
        case 'mapping_scope_mismatch':
            return 'Executor mapping is outside the schedule tenant scope'
        case 'ownership_conflict':
            return 'External resource name is owned by another schedule'
        case 'source_unavailable':
            return 'Workload or external resource is unavailable'
        case 'workload_unavailable':
            return 'Deployed workload could not be resolved'
        case 'upstream_failed':
            return 'External provider request failed'
        case 'idempotency_conflict':
            return 'Idempotency key was reused with a different request'
        case 'external_resource_failed':
            return 'External resource reported failed status'
        default:
            return code
    }
}

/** Extract a typed refusal from an ORPC/domain error without hiding the dependency/manual path. */
export function clientRefusalOf(
    error: unknown
): ScheduleExecutorRefusalModel | null {
    if (error === null || error === undefined) return null
    const record = asRecord(error)
    if (record === null) {
        const text = error instanceof Error ? error.message : String(error)
        return {
            code: 'request_failed',
            label: 'Request failed',
            detail: text,
            dependency: null,
            manualPath: null,
        }
    }
    const data = asRecord(record.data)
    const cause = asRecord(record.cause)
    const source = data ?? cause ?? record
    const code =
        stringOrNull(source.code) ??
        stringOrNull(record.code) ??
        stringOrNull(record._tag)
    const detail =
        stringOrNull(source.reason) ??
        stringOrNull(source.message) ??
        stringOrNull(record.reason) ??
        stringOrNull(record.message) ??
        'The schedule executor request failed.'
    if (code === null) {
        const tag = stringOrNull(record._tag)
        if (tag === null) {
            return {
                code: 'request_failed',
                label: 'Request failed',
                detail,
                dependency:
                    stringOrNull(source.dependency) ??
                    stringOrNull(record.dependency),
                manualPath:
                    stringOrNull(source.manualPath) ??
                    stringOrNull(record.manualPath),
            }
        }
    }
    const resolvedCode = code ?? 'request_failed'
    return {
        code: resolvedCode,
        label: refusalLabelOf(resolvedCode),
        detail,
        dependency:
            stringOrNull(source.dependency) ?? stringOrNull(record.dependency),
        manualPath:
            stringOrNull(source.manualPath) ?? stringOrNull(record.manualPath),
    }
}

function mappingRefusalOf(
    mapping: BffScheduleExecutorMapping
): ScheduleExecutorRefusalModel | null {
    if (
        mapping.refusalCode === null &&
        mapping.lastError === null &&
        mapping.dependency === null
    ) {
        return null
    }
    const code = mapping.refusalCode ?? 'external_error'
    return {
        code,
        label: refusalLabelOf(code),
        detail: mapping.lastError ?? 'The provider reported a refusal/error.',
        dependency: mapping.dependency,
        manualPath: null,
    }
}

function operationRefusalOf(
    operation: BffScheduleExecutorOperation
): ScheduleExecutorRefusalModel | null {
    if (
        operation.refusalCode === null &&
        operation.error === null &&
        operation.dependency === null &&
        operation.manualPath === null
    ) {
        return null
    }
    const code = operation.refusalCode ?? 'operation_failed'
    return {
        code,
        label: refusalLabelOf(code),
        detail: operation.error ?? 'The operation failed.',
        dependency: operation.dependency,
        manualPath: operation.manualPath,
    }
}

function mappingModelOf(
    mapping: BffScheduleExecutorMapping,
    supported: boolean
): ScheduleExecutorMappingModel {
    const descriptor = MAPPING_STATUS[mapping.status] ?? MAPPING_STATUS.unknown
    const status = mapping.status
    return {
        id: mapping.id,
        provider: mapping.provider,
        providerLabel: scheduleExecutorProviderLabel(mapping.provider),
        status,
        statusLabel: descriptor.label,
        tone: descriptor.tone,
        healthy: status === 'active',
        jobName: mapping.jobName,
        clusterId: mapping.clusterId,
        namespace: mapping.namespace,
        datacenter: mapping.datacenter,
        externalName: mapping.externalName,
        externalUid: mapping.externalUid,
        specHash: mapping.specHash,
        rowVersion: mapping.rowVersion,
        lastSyncedAt: mapping.lastSyncedAt,
        lastError: mapping.lastError,
        refusal: mappingRefusalOf(mapping),
        actions: {
            canUpdate: supported && status !== 'deleted',
            canSuspend:
                supported && status !== 'suspended' && status !== 'deleted',
            canResume: supported && status === 'suspended',
            canTrigger: supported && status !== 'deleted',
            canSync: supported && status !== 'deleted',
            canDelete: supported && status !== 'deleted',
        },
    }
}

function operationModelOf(
    operation: BffScheduleExecutorOperation
): ScheduleExecutorOperationModel {
    const descriptor = OPERATION_STATUS[operation.status] ?? {
        label: operation.status,
        tone: 'unknown' as const,
    }
    return {
        id: operation.id,
        operation: operation.operation,
        operationLabel:
            OPERATION_LABEL[operation.operation] ?? operation.operation,
        status: operation.status,
        statusLabel: descriptor.label,
        tone: descriptor.tone,
        idempotencyKey: operation.idempotencyKey,
        actorId: operation.actorId,
        startedAt: operation.startedAt,
        finishedAt: operation.finishedAt,
        externalName: operation.externalName,
        error: operation.error,
        refusal: operationRefusalOf(operation),
    }
}

function placementGapsOf(
    provider: ServiceSchedulePlacementProvider,
    placement: ServiceSchedulePlacement | undefined
): string[] {
    if (provider === 'docker') return []
    if (placement === undefined || placement.provider !== provider) {
        return provider === 'kubernetes'
            ? ['clusterId', 'namespace']
            : ['namespace', 'datacenter']
    }
    const gaps: string[] = []
    if (placement.provider === 'kubernetes') {
        if (placement.clusterId === undefined) gaps.push('clusterId')
        if (placement.namespace === undefined) gaps.push('namespace')
        return gaps
    }
    if (placement.namespace === undefined) gaps.push('namespace')
    if (placement.datacenter === undefined) gaps.push('datacenter')
    return gaps
}

function limitationOf(
    provider: ServiceSchedulePlacementProvider,
    kind: ServiceScheduleKind
): string | null {
    if (provider === 'docker') return null
    if (kind === 'interval') {
        return `${scheduleExecutorProviderLabel(provider)} requires a 5-field cron expression; interval schedules cannot be represented externally.`
    }
    return null
}

export type BuildScheduleExecutorModelInput = {
    readonly schedule: {
        readonly placement?: ServiceSchedulePlacement | undefined
        readonly kind: ServiceScheduleKind
        readonly expression: string
    }
    readonly state: BffScheduleExecutorState | null
    readonly error?: unknown
}

/**
 * Pure render model for the schedule's external executor section.
 *
 * Honesty rules: only `active` is healthy, `provisioned` says the resource
 * exists without claiming active jobs, `unknown` stays unverified, failed/
 * refused operations and mappings surface their refusal/dependency/manual path.
 */
export function buildScheduleExecutorModel(
    input: BuildScheduleExecutorModelInput
): ScheduleExecutorModel {
    const placement = input.schedule.placement
    const provider = placement?.provider ?? 'docker'
    const providerLabel = scheduleExecutorProviderLabel(provider)
    const externalSupported = provider !== 'docker'
    const limitation = limitationOf(provider, input.schedule.kind)
    const placementGaps = placementGapsOf(provider, placement)
    const validForExternal =
        externalSupported && limitation === null && placementGaps.length === 0
    const refusal = clientRefusalOf(input.error)
    const mappings = input.state?.mappings ?? []
    const matching =
        mappings.find((mapping) => mapping.provider === provider) ??
        (provider === 'docker' ? mappings[0] : undefined) ??
        null
    const mapping =
        matching === null ? null : mappingModelOf(matching, validForExternal)
    const operations = (input.state?.operations ?? []).map(operationModelOf)
    const configured = mapping !== null

    let notice: ScheduleExecutorNotice | null = null
    if (refusal !== null) {
        notice = {
            tone: 'danger',
            title: refusal.label,
            detail: [
                refusal.detail,
                refusal.dependency === null
                    ? null
                    : `Dependency: ${refusal.dependency}`,
                refusal.manualPath === null
                    ? null
                    : `Manual path: ${refusal.manualPath}`,
            ]
                .filter((entry): entry is string => entry !== null)
                .join(' '),
        }
    } else if (provider === 'docker') {
        notice = {
            tone: 'neutral',
            title: 'Docker / Swarm placement',
            detail: 'This schedule runs through the local/Swarm schedule runner; no external Kubernetes or Nomad executor mapping is needed.',
        }
    } else if (limitation !== null) {
        notice = {
            tone: 'warning',
            title: refusalLabelOf(
                input.schedule.kind === 'interval'
                    ? 'interval_unsupported'
                    : 'cron_invalid'
            ),
            detail: limitation,
        }
    } else if (placementGaps.length > 0) {
        notice = {
            tone: 'warning',
            title: 'Placement is incomplete',
            detail: `Choose ${placementGaps.join(', ')} in the schedule placement before configuring ${providerLabel}.`,
        }
    } else if (mapping === null) {
        notice = {
            tone: 'info',
            title: 'No external executor configured',
            detail: `Configure a ${providerLabel} mapping to provision the external scheduled resource.`,
        }
    } else if (mapping.status === 'failed' || mapping.status === 'unknown') {
        const dependency = mapping.refusal?.dependency ?? null
        notice = {
            tone: mapping.status === 'failed' ? 'danger' : 'warning',
            title: mapping.statusLabel,
            detail: [
                mapping.lastError ?? 'No provider detail was recorded.',
                dependency === null ? null : `Dependency: ${dependency}`,
            ]
                .filter((entry): entry is string => entry !== null)
                .join(' '),
        }
    } else if (mapping.status === 'suspended') {
        notice = {
            tone: 'warning',
            title: 'External schedule is suspended',
            detail: 'Resume the mapping to let the provider schedule occurrences again.',
        }
    } else if (mapping.status === 'deleted') {
        notice = {
            tone: 'neutral',
            title: 'External resource deleted',
            detail: 'Update or configure the mapping to provision it again.',
        }
    }

    return {
        provider,
        providerLabel,
        placementLabel:
            placement === undefined || placement.provider === 'docker'
                ? 'Docker / Swarm'
                : placement.provider === 'kubernetes'
                  ? `Kubernetes ${placement.clusterId ?? '—'} / ${placement.namespace ?? '—'}`
                  : `Nomad ${placement.clusterId ?? 'env'} / ${placement.namespace ?? 'default'} / ${placement.datacenter ?? '—'}`,
        externalSupported,
        limitation,
        placementGaps,
        configured,
        mapping,
        operations,
        notice,
        refusal,
        canConfigure: validForExternal && mapping === null,
        canCreateMapping: validForExternal && mapping === null,
        generatedAt: input.state?.generatedAt ?? null,
    }
}

/** Config draft derived from the schedule placement; null for Docker. */
export function scheduleExecutorConfigDraftOf(
    schedule: Pick<BuildScheduleExecutorModelInput['schedule'], 'placement'>
): ScheduleExecutorConfigDraft | null {
    const placement = schedule.placement
    if (placement === undefined || placement.provider === 'docker') return null
    if (placement.provider === 'kubernetes') {
        return {
            provider: 'kubernetes',
            clusterId: placement.clusterId ?? '',
            namespace: placement.namespace ?? '',
            datacenter: '',
            jobName: placement.jobName ?? '',
        }
    }
    return {
        provider: 'nomad',
        clusterId: placement.clusterId ?? '',
        namespace: placement.namespace ?? '',
        datacenter: placement.datacenter ?? '',
        jobName: placement.jobName ?? '',
    }
}

export type ScheduleExecutorConfigureBody = {
    provider: ScheduleExecutorConfigDraft['provider']
    clusterId?: string
    namespace?: string
    datacenter?: string
    jobName?: string
    idempotencyKey: string
}

export type ScheduleExecutorUpdateBody = ScheduleExecutorConfigureBody & {
    expectedRowVersion: number
}

export type ScheduleExecutorActionBody = {
    provider: BffScheduleExecutorMapping['provider']
    expectedRowVersion: number
    idempotencyKey: string
}

export type ScheduleExecutorDeleteQuery = ScheduleExecutorActionBody

function configFieldsOf(draft: ScheduleExecutorConfigDraft): {
    provider: ScheduleExecutorConfigDraft['provider']
    clusterId?: string
    namespace?: string
    datacenter?: string
    jobName?: string
} {
    const clusterId = draft.clusterId.trim()
    const namespace = draft.namespace.trim()
    const datacenter = draft.datacenter.trim()
    const jobName = draft.jobName.trim()
    return {
        provider: draft.provider,
        ...(clusterId === '' ? {} : { clusterId }),
        ...(namespace === '' ? {} : { namespace }),
        ...(datacenter === '' ? {} : { datacenter }),
        ...(jobName === '' ? {} : { jobName }),
    }
}

/** Configure body: optional config fields are omitted when blank; provider follows the placement draft. */
export function scheduleExecutorConfigureBody(
    draft: ScheduleExecutorConfigDraft,
    idempotencyKey: string
): ScheduleExecutorConfigureBody {
    return { ...configFieldsOf(draft), idempotencyKey }
}

/** Update body: provider/rowVersion always come from the executor mapping. */
export function scheduleExecutorUpdateBody(
    draft: ScheduleExecutorConfigDraft,
    mapping: Pick<BffScheduleExecutorMapping, 'provider' | 'rowVersion'>,
    idempotencyKey: string
): ScheduleExecutorUpdateBody {
    return {
        ...configFieldsOf(draft),
        provider: mapping.provider,
        expectedRowVersion: mapping.rowVersion,
        idempotencyKey,
    }
}

/** Action body: provider/rowVersion come from the executor mapping. */
export function scheduleExecutorActionBody(
    mapping: Pick<BffScheduleExecutorMapping, 'provider' | 'rowVersion'>,
    idempotencyKey: string
): ScheduleExecutorActionBody {
    return {
        provider: mapping.provider,
        expectedRowVersion: mapping.rowVersion,
        idempotencyKey,
    }
}

/** Delete query: provider/rowVersion come from the executor mapping. */
export function scheduleExecutorDeleteQuery(
    mapping: Pick<BffScheduleExecutorMapping, 'provider' | 'rowVersion'>,
    idempotencyKey: string
): ScheduleExecutorDeleteQuery {
    return scheduleExecutorActionBody(mapping, idempotencyKey)
}
