/**
 * Secret rotation: the pure parts of the screen.
 *
 * Status words, tones, form validation, targetRef field mapping and the safe
 * summarizers live here so they can be tested without React. Nothing here
 * invents a healthy scheduler state, claims an unsupported target rotates, or
 * formats credential material from a run detail.
 */

import type {
    SecretLease,
    SecretLeaseStatus,
    SecretRotationHealth,
    SecretRotationPolicy,
    SecretRotationPolicyCreate,
    SecretRotationPolicyStatus,
    SecretRotationPolicyUpdate,
    SecretRotationRun,
    SecretRotationRunStatus,
    SecretRotationTargetKind,
} from '@deployer/bff-contracts/modules/secret-rotation/secret-rotation'
import type { Tone } from '@deployer/ui/dashboard'

import { copy } from './copy'

export const TARGET_KINDS: readonly SecretRotationTargetKind[] = [
    'environment_variable',
    'api_key',
    'managed_database_user',
    'provider_credential',
]

export const TARGET_KIND_LABELS: Record<SecretRotationTargetKind, string> = {
    environment_variable: copy.targetKinds.environment_variable,
    api_key: copy.targetKinds.api_key,
    managed_database_user: copy.targetKinds.managed_database_user,
    provider_credential: copy.targetKinds.provider_credential,
}

export interface StatusWord {
    readonly tone: Tone
    readonly word: string
}

export const POLICY_STATUS: Record<SecretRotationPolicyStatus, StatusWord> = {
    active: { tone: 'live', word: copy.status.policy.active },
    paused: { tone: 'idle', word: copy.status.policy.paused },
    unsupported: { tone: 'fault', word: copy.status.policy.unsupported },
}

export const LEASE_STATUS: Record<SecretLeaseStatus, StatusWord> = {
    active: { tone: 'live', word: copy.status.lease.active },
    expired: { tone: 'idle', word: copy.status.lease.expired },
    revoked: { tone: 'idle', word: copy.status.lease.revoked },
    rotation_failed: {
        tone: 'fault',
        word: copy.status.lease.rotation_failed,
    },
}

export const RUN_STATUS: Record<SecretRotationRunStatus, StatusWord> = {
    running: { tone: 'motion', word: copy.status.run.running },
    succeeded: { tone: 'live', word: copy.status.run.succeeded },
    failed: { tone: 'fault', word: copy.status.run.failed },
    unsupported: { tone: 'fault', word: copy.status.run.unsupported },
    skipped: { tone: 'idle', word: copy.status.run.skipped },
}

export const HEALTH_STATUS: Record<SecretRotationHealth['status'], StatusWord> =
    {
        healthy: { tone: 'live', word: copy.status.health.healthy },
        stale: { tone: 'fault', word: copy.status.health.stale },
        never_ran: { tone: 'idle', word: copy.status.health.never_ran },
    }

export interface TargetRefField {
    readonly key: string
    readonly label: string
    readonly placeholder: string
}

/**
 * The ids each target kind requires. The runtime validates the same shapes and
 * refuses a missing or free-form field; this table only drives the form.
 */
export const TARGET_REF_FIELDS: Record<
    SecretRotationTargetKind,
    readonly TargetRefField[]
> = {
    environment_variable: [
        {
            key: 'projectId',
            ...copy.targetRef.projectId,
        },
        {
            key: 'environmentId',
            ...copy.targetRef.environmentId,
        },
        {
            key: 'variableId',
            ...copy.targetRef.variableId,
        },
    ],
    api_key: [{ key: 'apiKeyId', ...copy.targetRef.apiKeyId }],
    managed_database_user: [
        { key: 'databaseId', ...copy.targetRef.databaseId },
    ],
    provider_credential: [
        { key: 'provider', ...copy.targetRef.provider },
        { key: 'credentialRef', ...copy.targetRef.credentialRef },
    ],
}

export function targetRefFieldKeys(
    kind: SecretRotationTargetKind
): readonly string[] {
    return TARGET_REF_FIELDS[kind].map((field) => field.key)
}

export function emptyTargetRef(
    kind: SecretRotationTargetKind
): Record<string, string> {
    return Object.fromEntries(targetRefFieldKeys(kind).map((key) => [key, '']))
}

export interface PolicyForm {
    readonly name: string
    readonly targetKind: SecretRotationTargetKind
    readonly targetRef: Record<string, string>
    readonly intervalSeconds: string
    readonly leaseTtlSeconds: string
    readonly enabled: boolean
}

export interface PolicyFormErrors {
    readonly name?: string
    readonly intervalSeconds?: string
    readonly leaseTtlSeconds?: string
    readonly targetRef?: Readonly<Record<string, string>>
}

export function emptyPolicyForm(
    kind: SecretRotationTargetKind = 'environment_variable'
): PolicyForm {
    return {
        name: '',
        targetKind: kind,
        targetRef: emptyTargetRef(kind),
        intervalSeconds: '3600',
        leaseTtlSeconds: '0',
        enabled: true,
    }
}

export function policyFormFromPolicy(policy: SecretRotationPolicy): PolicyForm {
    return {
        name: policy.name,
        targetKind: policy.targetKind,
        targetRef: Object.fromEntries(
            targetRefFieldKeys(policy.targetKind).map((key) => [
                key,
                policy.targetRef[key] ?? '',
            ])
        ),
        intervalSeconds: String(policy.intervalSeconds),
        leaseTtlSeconds: String(policy.leaseTtlSeconds),
        enabled: policy.enabled,
    }
}

function wholeInt(value: string): number | null {
    const trimmed = value.trim()
    if (!/^\d+$/.test(trimmed)) return null
    const parsed = Number(trimmed)
    return Number.isSafeInteger(parsed) ? parsed : null
}

const MAX_INTERVAL = 31_536_000

export function policyFormErrors(form: PolicyForm): PolicyFormErrors {
    const name = form.name.trim()
    const interval = wholeInt(form.intervalSeconds)
    const leaseTtl = wholeInt(form.leaseTtlSeconds)
    const targetRefErrors: Record<string, string> = {}
    for (const field of TARGET_REF_FIELDS[form.targetKind]) {
        const value = (form.targetRef[field.key] ?? '').trim()
        if (value === '') {
            targetRefErrors[field.key] = copy.form.validation.targetRefRequired(
                field.label
            )
        } else if (value.length > 256) {
            targetRefErrors[field.key] = copy.form.validation.targetRefTooLong(
                field.label
            )
        }
    }
    return {
        ...(name === ''
            ? { name: copy.form.validation.nameRequired }
            : name.length > 80
              ? { name: copy.form.validation.nameTooLong }
              : {}),
        ...(interval === null || interval < 60 || interval > MAX_INTERVAL
            ? { intervalSeconds: copy.form.validation.intervalInvalid }
            : {}),
        ...(leaseTtl === null || leaseTtl < 0 || leaseTtl > MAX_INTERVAL
            ? { leaseTtlSeconds: copy.form.validation.leaseTtlInvalid }
            : {}),
        ...(Object.keys(targetRefErrors).length === 0
            ? {}
            : { targetRef: targetRefErrors }),
    }
}

export function formHasErrors(errors: PolicyFormErrors): boolean {
    return (
        errors.name !== undefined ||
        errors.intervalSeconds !== undefined ||
        errors.leaseTtlSeconds !== undefined ||
        (errors.targetRef !== undefined &&
            Object.keys(errors.targetRef).length > 0)
    )
}

export function targetRefFromForm(form: PolicyForm): Record<string, string> {
    return Object.fromEntries(
        TARGET_REF_FIELDS[form.targetKind].map((field) => [
            field.key,
            (form.targetRef[field.key] ?? '').trim(),
        ])
    )
}

export function policyCreateInput(
    form: PolicyForm
): SecretRotationPolicyCreate {
    return {
        name: form.name.trim(),
        targetKind: form.targetKind,
        targetRef: targetRefFromForm(form),
        intervalSeconds: wholeInt(form.intervalSeconds) ?? 0,
        leaseTtlSeconds: wholeInt(form.leaseTtlSeconds) ?? 0,
        enabled: form.enabled,
    }
}

export function policyUpdateInput(
    form: PolicyForm,
    rowVersion: number
): SecretRotationPolicyUpdate {
    return {
        name: form.name.trim(),
        intervalSeconds: wholeInt(form.intervalSeconds) ?? 0,
        leaseTtlSeconds: wholeInt(form.leaseTtlSeconds) ?? 0,
        enabled: form.enabled,
        rowVersion,
    }
}

/**
 * A provider credential is dispatched to the saved Vault/Infisical provider.
 * The form only warns about that dependency; unsupported is a runtime outcome,
 * not a blanket property of the target kind.
 */
export function unsupportedTargetKindNote(
    kind: SecretRotationTargetKind
): string | null {
    return kind === 'provider_credential' ? copy.form.unsupportedKindNote : null
}

export function isUnsupportedPolicy(
    policy: Pick<SecretRotationPolicy, 'status'>
): boolean {
    return policy.status === 'unsupported'
}

export interface HealthModel extends StatusWord {
    readonly reason: string
}

/**
 * The scheduler panel's answer. A null read is null: the screen never renders a
 * default `healthy` state without a server status.
 */
export function healthModel(
    health: SecretRotationHealth | null
): HealthModel | null {
    if (health === null) return null
    const status = HEALTH_STATUS[health.status]
    return {
        ...status,
        reason: health.reason ?? copy.health.reasonFallback[health.status],
    }
}

export type LeaseRevealAvailability = 'available' | 'revealed' | 'none'

/**
 * Reveal is offered only while a one-time credential exists and was never
 * revealed. A second reveal is the server's refusal too, but the screen does
 * not offer the button at all.
 */
export function leaseRevealAvailability(
    lease: Pick<SecretLease, 'hasCredential' | 'revealedAt'>
): LeaseRevealAvailability {
    if (lease.revealedAt !== null) return 'revealed'
    if (lease.hasCredential) return 'available'
    return 'none'
}

/**
 * A safe one-line summary of a run's detail. Only an allowlist of operational
 * fields is read; credential/secret/token/password/targetRef values are never
 * inspected or formatted, even if a server ever put one in `detail`.
 */
export function runDetailSummary(
    detail: Readonly<Record<string, unknown>>
): string | null {
    const safeKeys = [
        'trigger',
        'adapter',
        'retryAt',
        'retry',
        'notified',
        'event',
    ] as const
    const parts: string[] = []
    for (const key of safeKeys) {
        const value = detail[key]
        if (typeof value === 'string') {
            const trimmed = value.trim()
            if (trimmed !== '') parts.push(`${key}: ${trimmed.slice(0, 120)}`)
        } else if (typeof value === 'number' || typeof value === 'boolean') {
            parts.push(`${key}: ${String(value)}`)
        }
    }
    return parts.length === 0 ? null : parts.join(' · ')
}

/** The target reference as key=value pairs in the kind's field order. */
export function targetRefSummary(
    kind: SecretRotationTargetKind,
    targetRef: Readonly<Record<string, string>>
): string | null {
    const parts = targetRefFieldKeys(kind)
        .map((key) => {
            const value = targetRef[key]?.trim()
            return value === undefined || value === ''
                ? null
                : `${key}=${value}`
        })
        .filter((part): part is string => part !== null)
    return parts.length === 0 ? null : parts.join(', ')
}

export type RevealErrorKind =
    | 'step_up_required'
    | 'step_up_unavailable'
    | 'forbidden'
    | 'conflict'
    | 'other'

function errorFields(error: unknown): {
    code: string | null
    status: number | null
    dataCode: string | null
    dataStatus: number | null
    message: string
} {
    if (typeof error !== 'object' || error === null) {
        return {
            code: null,
            status: null,
            dataCode: null,
            dataStatus: null,
            message: typeof error === 'string' ? error : '',
        }
    }
    const record = error as {
        code?: unknown
        status?: unknown
        message?: unknown
        data?: { code?: unknown; status?: unknown; message?: unknown } | null
    }
    return {
        code: typeof record.code === 'string' ? record.code : null,
        status: typeof record.status === 'number' ? record.status : null,
        dataCode:
            typeof record.data?.code === 'string' ? record.data.code : null,
        dataStatus:
            typeof record.data?.status === 'number' ? record.data.status : null,
        message:
            typeof record.message === 'string'
                ? record.message
                : typeof record.data?.message === 'string'
                  ? record.data.message
                  : '',
    }
}

export function revealErrorKind(error: unknown): RevealErrorKind {
    const fields = errorFields(error)
    const codes = new Set([fields.code, fields.dataCode, fields.message])
    if (
        fields.code === 'FAILED_DEPENDENCY' ||
        fields.dataCode === 'FAILED_DEPENDENCY' ||
        fields.status === 424 ||
        fields.dataStatus === 424 ||
        fields.code === 'dependency_missing'
    ) {
        return 'step_up_unavailable'
    }
    if (
        fields.code === 'FORBIDDEN' ||
        fields.dataCode === 'FORBIDDEN' ||
        fields.status === 403 ||
        fields.dataStatus === 403 ||
        fields.code === 'forbidden'
    ) {
        if (/step[- ]?up|passkey/i.test(fields.message)) {
            return 'step_up_required'
        }
        return 'forbidden'
    }
    if (
        fields.code === 'CONFLICT' ||
        fields.dataCode === 'CONFLICT' ||
        fields.status === 409 ||
        fields.dataStatus === 409 ||
        fields.code === 'conflict' ||
        [...codes].some(
            (value) =>
                typeof value === 'string' &&
                /already revealed|second reveal/i.test(value)
        )
    ) {
        return 'conflict'
    }
    return 'other'
}

export function isConflictError(error: unknown): boolean {
    const fields = errorFields(error)
    return (
        fields.code === 'CONFLICT' ||
        fields.dataCode === 'CONFLICT' ||
        fields.status === 409 ||
        fields.dataStatus === 409 ||
        fields.code === 'conflict'
    )
}

export function runHasSucceeded(run: SecretRotationRun): boolean {
    return run.status === 'succeeded'
}

export function policyIsPausable(
    policy: Pick<SecretRotationPolicy, 'status'>
): boolean {
    return policy.status === 'active' || policy.status === 'paused'
}
