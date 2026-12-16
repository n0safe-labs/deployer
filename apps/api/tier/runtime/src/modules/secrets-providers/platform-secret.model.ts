import z from 'zod/v4'

import type {
    PlatformSecretKind,
    PlatformSecretVersionView,
    PlatformSecretView,
} from '@deployer/runtime-contracts/modules/secrets-providers'
import {
    PLATFORM_SECRET_MAX_VALUE_BYTES,
    platformSecretCreateSchema,
    platformSecretKeySchema,
    platformSecretRotateSchema,
    platformSecretUpdateSchema,
} from '@deployer/runtime-contracts/modules/secrets-providers'

/** Create/update/rotate value bounds in bytes; the DB CHECK mirrors the hard cap. */
export function platformSecretValueProblem(
    kind: PlatformSecretKind,
    value: string
): string | null {
    const limit = PLATFORM_SECRET_MAX_VALUE_BYTES[kind]
    const bytes = new TextEncoder().encode(value).length
    if (bytes > limit) {
        return `A ${kind} secret is at most ${String(limit)} bytes; this value is ${String(bytes)} bytes`
    }
    if ((kind === 'secret' || kind === 'file') && bytes === 0) {
        return `A ${kind} secret cannot be empty`
    }
    return null
}

export function platformSecretScopeProblem(input: {
    readonly projectId: string | null
    readonly environmentId: string | null
}): string | null {
    if (input.environmentId !== null && input.projectId === null) {
        return 'environmentId requires projectId; an environment scope cannot be organization-wide'
    }
    return null
}

export function platformSecretProblem(error: unknown): string {
    if (error instanceof z.ZodError) {
        return error.issues
            .map((issue) =>
                issue.path.length > 0
                    ? `${issue.path.join('.')}: ${issue.message}`
                    : issue.message
            )
            .join('; ')
    }
    if (error instanceof Error) return error.message
    return String(error)
}

export function parsePlatformSecretCreate(input: unknown) {
    return platformSecretCreateSchema.parse(input)
}

export function parsePlatformSecretUpdate(input: unknown) {
    return platformSecretUpdateSchema.parse(input)
}

export function parsePlatformSecretRotate(input: unknown) {
    return platformSecretRotateSchema.parse(input)
}

export { platformSecretKeySchema }

export type PlatformSecretRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly key: string
    readonly kind: PlatformSecretKind
    readonly description: string | null
    readonly currentVersion: number
    readonly metadata: Record<string, unknown>
    readonly createdBy: string | null
    readonly updatedBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
    readonly rowVersion: number
}

export type PlatformSecretVersionRecord = {
    readonly id: string
    readonly secretId: string
    readonly version: number
    readonly kind: PlatformSecretKind
    readonly sizeBytes: number
    readonly origin: 'create' | 'update' | 'rotate'
    readonly metadata: Record<string, unknown>
    readonly createdBy: string | null
    readonly createdAt: Date
}

const iso = (value: Date): string => value.toISOString()

export function platformSecretView(
    record: PlatformSecretRecord
): PlatformSecretView {
    // Deliberately explicit: no value/ciphertext field exists on the record.
    return {
        id: record.id,
        organizationId: record.organizationId,
        projectId: record.projectId,
        environmentId: record.environmentId,
        key: record.key,
        kind: record.kind,
        description: record.description,
        currentVersion: record.currentVersion,
        metadata: record.metadata,
        createdBy: record.createdBy,
        updatedBy: record.updatedBy,
        createdAt: iso(record.createdAt),
        updatedAt: iso(record.updatedAt),
        rowVersion: record.rowVersion,
    }
}

export function platformSecretVersionView(
    record: PlatformSecretVersionRecord
): PlatformSecretVersionView {
    return {
        id: record.id,
        secretId: record.secretId,
        version: record.version,
        kind: record.kind,
        sizeBytes: record.sizeBytes,
        origin: record.origin,
        metadata: record.metadata,
        createdBy: record.createdBy,
        createdAt: iso(record.createdAt),
    }
}
