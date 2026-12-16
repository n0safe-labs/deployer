import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { SecretsProviderKind } from '@deployer/runtime-contracts/modules/secrets-providers'

import {
    externalSecretReferenceText,
    parseExternalSecretReference,
} from '../secrets-providers/external-secret-reference'

export const envRef = (key: string): string => `env:${key}`

export const secretNameRef = (name: string): string => `secret:${name}`

export const platformSecretRef = (key: string): string =>
    `platform-secret:${key}`

export type PlatformSecretValueClassification = {
    readonly kind: 'platform_secret'
    readonly key: string
    readonly ref: string
}

export type ExternalSecretValueClassification = {
    readonly kind: 'external_provider'
    readonly provider: SecretsProviderKind
    readonly reference: NonNullable<
        ReturnType<typeof parseExternalSecretReference>
    >
    readonly ref: string
}

export type SecretValueClassification =
    PlatformSecretValueClassification | ExternalSecretValueClassification | null

const PLATFORM_SECRET_PREFIXES = ['platform-secret:', 'platform://'] as const

/** Parse a platform secret binding value or ref into its key. */
export function parsePlatformSecretRef(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    for (const prefix of PLATFORM_SECRET_PREFIXES) {
        if (!trimmed.startsWith(prefix)) continue
        const key = trimmed.slice(prefix.length)
        if (key.length === 0 || /\s/.test(key)) return null
        return key
    }
    return null
}

/**
 * Classify an environment value/ref that points at a managed secret store.
 * Plain literals and `${{secrets.NAME}}` bindings are handled elsewhere.
 */
export function classifySecretValue(value: unknown): SecretValueClassification {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    if (trimmed === '') return null

    const platformKey = parsePlatformSecretRef(trimmed)
    if (platformKey !== null) {
        return {
            kind: 'platform_secret',
            key: platformKey,
            ref: platformSecretRef(platformKey),
        }
    }

    const reference = parseExternalSecretReference(trimmed)
    if (reference !== null) {
        return {
            kind: 'external_provider',
            provider: reference.provider,
            reference,
            ref: externalSecretReferenceText(reference),
        }
    }

    return null
}

export type RuntimeSecretGrantRuleRow = {
    readonly organizationId: string
    readonly projectId?: string | null
    readonly environmentId?: string | null
    readonly serviceId?: string | null
    readonly secretRef: string
    readonly allowRead: boolean
    readonly allowRotate: boolean
    readonly stepUpRequired: boolean
}

export type RuntimeSecretGrantRuleClaims = Pick<
    WorkloadAssertionClaims,
    'organizationId' | 'projectId' | 'environmentId' | 'serviceId'
>

export type RuntimeSecretGrantDecision = {
    readonly allowRead: boolean
    readonly allowRotate: boolean
    readonly stepUpRequired: boolean
}

function scopeSpecificity(
    grant: Pick<
        RuntimeSecretGrantRuleRow,
        'projectId' | 'environmentId' | 'serviceId'
    >
): number {
    return (
        (grant.serviceId !== null && grant.serviceId !== undefined ? 8 : 0) +
        (grant.environmentId !== null && grant.environmentId !== undefined
            ? 4
            : 0) +
        (grant.projectId !== null && grant.projectId !== undefined ? 2 : 0)
    )
}

/**
 * Pick the effective grant for one secret ref. Only grants whose non-null
 * scope columns match the workload claims apply; the most specific scope wins
 * (service > environment > project > organization). No grant means allow.
 */
export function resolveSecretGrant(
    grants: readonly RuntimeSecretGrantRuleRow[],
    claims: RuntimeSecretGrantRuleClaims,
    ref: string
): RuntimeSecretGrantDecision {
    let best: RuntimeSecretGrantRuleRow | null = null
    let bestSpecificity = -1
    for (const grant of grants) {
        if (grant.organizationId !== claims.organizationId) continue
        if (grant.secretRef !== ref) continue
        if (
            grant.projectId !== null &&
            grant.projectId !== undefined &&
            grant.projectId !== claims.projectId
        ) {
            continue
        }
        if (
            grant.environmentId !== null &&
            grant.environmentId !== undefined &&
            grant.environmentId !== claims.environmentId
        ) {
            continue
        }
        if (
            grant.serviceId !== null &&
            grant.serviceId !== undefined &&
            grant.serviceId !== claims.serviceId
        ) {
            continue
        }
        const specificity = scopeSpecificity(grant)
        if (specificity > bestSpecificity) {
            best = grant
            bestSpecificity = specificity
        }
    }
    if (best === null) {
        return { allowRead: true, allowRotate: true, stepUpRequired: false }
    }
    return {
        allowRead: best.allowRead,
        allowRotate: best.allowRotate,
        stepUpRequired: best.stepUpRequired,
    }
}

const sensitiveText = (payload: unknown): string => {
    if (typeof payload === 'string') return payload
    if (payload === undefined) return ''
    try {
        return JSON.stringify(payload) ?? ''
    } catch {
        return String(payload)
    }
}

/** Throw when a serialized payload contains any supplied secret value. */
export function assertNoSecretValue(
    payload: unknown,
    secretValues: readonly string[]
): void {
    const text = sensitiveText(payload)
    for (const value of secretValues) {
        if (value.length === 0) continue
        if (text.includes(value)) {
            throw new Error('Payload contains a secret value')
        }
    }
}

/** Replace every supplied secret value inside a string with a marker. */
export function redactSecretValue(
    payload: string,
    secretValues: readonly string[]
): string {
    let output = payload
    for (const value of [...secretValues]
        .filter((candidate) => candidate.length > 0)
        .sort((left, right) => right.length - left.length)) {
        output = output.split(value).join('[REDACTED]')
    }
    return output
}
