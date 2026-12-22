import type {
    RegistryMutationCopyInput,
    RegistryMutationDeleteManifestInput,
    RegistryMutationDeleteTagInput,
    RegistryMutationRetagInput,
    RegistryMutationTagPolicyCreate,
    RegistryMutationTagPolicyUpdate,
} from '@deployer/bff-contracts/modules/registry-mutations/registry-mutations'

/**
 * Pure form parsing, validation and payload builders for the registry mutations
 * sheet. The client checks only obvious shape/bounds errors with typed codes;
 * the server remains the authority on registry refusals and policy rules.
 */

export const MUTATION_LIMITS = {
    idempotencyKey: 200,
    repository: 1000,
    reference: 500,
    tag: 256,
    digest: 200,
    repositoryPattern: 1000,
    protectedTagsCount: 200,
    protectedTag: 256,
} as const

export type RegistryMutationFormErrorCode =
    | 'registry-required'
    | 'repository-required'
    | 'repository-too-long'
    | 'repository-invalid'
    | 'reference-required'
    | 'reference-too-long'
    | 'reference-invalid'
    | 'tag-required'
    | 'tag-too-long'
    | 'tag-invalid'
    | 'digest-required'
    | 'digest-too-long'
    | 'digest-invalid'
    | 'idempotency-key-invalid'
    | 'policy-id-required'
    | 'policy-repository-required'
    | 'policy-repository-too-long'
    | 'policy-protected-tags-required'
    | 'policy-protected-tags-too-many'
    | 'policy-protected-tag-too-long'

export type RegistryMutationFormResult<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: RegistryMutationFormErrorCode }

const DIGEST_PATTERN = /^[a-z0-9]+(?:[.+_-][a-z0-9]+)*:[a-zA-Z0-9=_-]{32,}$/
const WHITESPACE_PATTERN = /\s/

let fallbackKeyCounter = 0

/** A fresh idempotency key for one submission or retry; never reused across attempts. */
export function newIdempotencyKey(): string {
    if (
        typeof crypto !== 'undefined' &&
        typeof crypto.randomUUID === 'function'
    ) {
        const id = crypto.randomUUID()
        if (id.trim() !== '') {
            return id.slice(0, MUTATION_LIMITS.idempotencyKey)
        }
    }
    fallbackKeyCounter += 1
    const randomPart = Math.random().toString(36).slice(2)
    return `m-${Date.now().toString(36)}-${fallbackKeyCounter.toString(36)}-${randomPart}`.slice(
        0,
        MUTATION_LIMITS.idempotencyKey
    )
}

function ok<T>(value: T): RegistryMutationFormResult<T> {
    return { ok: true, value }
}

function fail<T>(
    error: RegistryMutationFormErrorCode
): RegistryMutationFormResult<T> {
    return { ok: false, error }
}

function requireNonEmpty(
    value: string,
    error: RegistryMutationFormErrorCode
): RegistryMutationFormResult<string> {
    const trimmed = value.trim()
    if (trimmed === '') return fail(error)
    return ok(trimmed)
}

function validateText(
    value: string,
    codes: {
        readonly required: RegistryMutationFormErrorCode
        readonly tooLong: RegistryMutationFormErrorCode
        readonly invalid: RegistryMutationFormErrorCode
    },
    max: number
): RegistryMutationFormResult<string> {
    const trimmed = value.trim()
    if (trimmed === '') return fail(codes.required)
    if (trimmed.length > max) return fail(codes.tooLong)
    if (WHITESPACE_PATTERN.test(trimmed)) return fail(codes.invalid)
    return ok(trimmed)
}

function validateRepository(value: string): RegistryMutationFormResult<string> {
    return validateText(
        value,
        {
            required: 'repository-required',
            tooLong: 'repository-too-long',
            invalid: 'repository-invalid',
        },
        MUTATION_LIMITS.repository
    )
}

function validateReference(value: string): RegistryMutationFormResult<string> {
    return validateText(
        value,
        {
            required: 'reference-required',
            tooLong: 'reference-too-long',
            invalid: 'reference-invalid',
        },
        MUTATION_LIMITS.reference
    )
}

function validateTag(value: string): RegistryMutationFormResult<string> {
    return validateText(
        value,
        {
            required: 'tag-required',
            tooLong: 'tag-too-long',
            invalid: 'tag-invalid',
        },
        MUTATION_LIMITS.tag
    )
}

function validateDigest(value: string): RegistryMutationFormResult<string> {
    const trimmed = value.trim()
    if (trimmed === '') return fail('digest-required')
    if (trimmed.length > MUTATION_LIMITS.digest) return fail('digest-too-long')
    if (!DIGEST_PATTERN.test(trimmed)) return fail('digest-invalid')
    return ok(trimmed)
}

function validateOptionalDigest(
    value: string | undefined
): RegistryMutationFormResult<string | undefined> {
    if (value === undefined) return ok(undefined)
    const trimmed = value.trim()
    if (trimmed === '') return ok(undefined)
    const validated = validateDigest(trimmed)
    if (!validated.ok) return validated
    return ok(validated.value)
}

function validateIdempotencyKey(
    value: string
): RegistryMutationFormResult<string> {
    const trimmed = value.trim()
    if (trimmed === '' || trimmed.length > MUTATION_LIMITS.idempotencyKey) {
        return fail('idempotency-key-invalid')
    }
    return ok(trimmed)
}

export interface DeleteTagFormInput {
    readonly registryId: string
    readonly repository: string
    readonly tag: string
    readonly expectedDigest?: string | undefined
    readonly acknowledgeSharedTags?: boolean | undefined
    readonly acknowledgeReferrers?: boolean | undefined
    readonly idempotencyKey: string
}

export function buildDeleteTagPayload(
    input: DeleteTagFormInput
): RegistryMutationFormResult<RegistryMutationDeleteTagInput> {
    const registryId = requireNonEmpty(input.registryId, 'registry-required')
    if (!registryId.ok) return registryId
    const repository = validateRepository(input.repository)
    if (!repository.ok) return repository
    const tag = validateTag(input.tag)
    if (!tag.ok) return tag
    const expectedDigest = validateOptionalDigest(input.expectedDigest)
    if (!expectedDigest.ok) return expectedDigest
    const idempotencyKey = validateIdempotencyKey(input.idempotencyKey)
    if (!idempotencyKey.ok) return idempotencyKey
    return ok({
        registryId: registryId.value,
        repository: repository.value,
        tag: tag.value,
        ...(expectedDigest.value === undefined
            ? {}
            : { expectedDigest: expectedDigest.value }),
        acknowledgeSharedTags: input.acknowledgeSharedTags === true,
        acknowledgeReferrers: input.acknowledgeReferrers === true,
        idempotencyKey: idempotencyKey.value,
    })
}

export interface DeleteManifestFormInput {
    readonly registryId: string
    readonly repository: string
    readonly digest: string
    readonly acknowledgeSharedTags?: boolean | undefined
    readonly acknowledgeReferrers?: boolean | undefined
    readonly idempotencyKey: string
}

export function buildDeleteManifestPayload(
    input: DeleteManifestFormInput
): RegistryMutationFormResult<RegistryMutationDeleteManifestInput> {
    const registryId = requireNonEmpty(input.registryId, 'registry-required')
    if (!registryId.ok) return registryId
    const repository = validateRepository(input.repository)
    if (!repository.ok) return repository
    const digest = validateDigest(input.digest)
    if (!digest.ok) return digest
    const idempotencyKey = validateIdempotencyKey(input.idempotencyKey)
    if (!idempotencyKey.ok) return idempotencyKey
    return ok({
        registryId: registryId.value,
        repository: repository.value,
        digest: digest.value,
        acknowledgeSharedTags: input.acknowledgeSharedTags === true,
        acknowledgeReferrers: input.acknowledgeReferrers === true,
        idempotencyKey: idempotencyKey.value,
    })
}

export interface RetagFormInput {
    readonly registryId: string
    readonly repository: string
    readonly sourceReference: string
    readonly targetTag: string
    readonly idempotencyKey: string
}

export function buildRetagPayload(
    input: RetagFormInput
): RegistryMutationFormResult<RegistryMutationRetagInput> {
    const registryId = requireNonEmpty(input.registryId, 'registry-required')
    if (!registryId.ok) return registryId
    const repository = validateRepository(input.repository)
    if (!repository.ok) return repository
    const sourceReference = validateReference(input.sourceReference)
    if (!sourceReference.ok) return sourceReference
    const targetTag = validateTag(input.targetTag)
    if (!targetTag.ok) return targetTag
    const idempotencyKey = validateIdempotencyKey(input.idempotencyKey)
    if (!idempotencyKey.ok) return idempotencyKey
    return ok({
        registryId: registryId.value,
        repository: repository.value,
        sourceReference: sourceReference.value,
        targetTag: targetTag.value,
        idempotencyKey: idempotencyKey.value,
    })
}

export interface CopyFormInput {
    readonly sourceRegistryId: string
    readonly sourceRepository: string
    readonly sourceReference: string
    readonly targetRegistryId: string
    readonly targetRepository: string
    readonly targetTag: string
    readonly idempotencyKey: string
}

export function buildCopyPayload(
    input: CopyFormInput
): RegistryMutationFormResult<RegistryMutationCopyInput> {
    const sourceRegistryId = requireNonEmpty(
        input.sourceRegistryId,
        'registry-required'
    )
    if (!sourceRegistryId.ok) return sourceRegistryId
    const sourceRepository = validateRepository(input.sourceRepository)
    if (!sourceRepository.ok) return sourceRepository
    const sourceReference = validateReference(input.sourceReference)
    if (!sourceReference.ok) return sourceReference
    const targetRegistryId = requireNonEmpty(
        input.targetRegistryId,
        'registry-required'
    )
    if (!targetRegistryId.ok) return targetRegistryId
    const targetRepository = validateRepository(input.targetRepository)
    if (!targetRepository.ok) return targetRepository
    const targetTag = validateTag(input.targetTag)
    if (!targetTag.ok) return targetTag
    const idempotencyKey = validateIdempotencyKey(input.idempotencyKey)
    if (!idempotencyKey.ok) return idempotencyKey
    return ok({
        sourceRegistryId: sourceRegistryId.value,
        sourceRepository: sourceRepository.value,
        sourceReference: sourceReference.value,
        targetRegistryId: targetRegistryId.value,
        targetRepository: targetRepository.value,
        targetTag: targetTag.value,
        idempotencyKey: idempotencyKey.value,
    })
}

/** Parse comma- or newline-separated protected tags into trimmed, deduped entries. */
export function parseProtectedTags(text: string): string[] {
    const seen = new Set<string>()
    const tags: string[] = []
    for (const part of text.split(/[\n,]+/)) {
        const trimmed = part.trim()
        if (trimmed === '' || seen.has(trimmed)) continue
        seen.add(trimmed)
        tags.push(trimmed)
    }
    return tags
}

export function validateProtectedTags(
    tags: readonly string[]
): RegistryMutationFormErrorCode | null {
    if (tags.length === 0 || tags.some((tag) => tag.trim() === '')) {
        return 'policy-protected-tags-required'
    }
    if (tags.length > MUTATION_LIMITS.protectedTagsCount) {
        return 'policy-protected-tags-too-many'
    }
    if (tags.some((tag) => tag.trim().length > MUTATION_LIMITS.protectedTag)) {
        return 'policy-protected-tag-too-long'
    }
    return null
}

function validateRepositoryPattern(
    value: string
): RegistryMutationFormResult<string> {
    const trimmed = value.trim()
    if (trimmed === '') return fail('policy-repository-required')
    if (trimmed.length > MUTATION_LIMITS.repositoryPattern) {
        return fail('policy-repository-too-long')
    }
    return ok(trimmed)
}

/** Parse a form/string boolean, falling back when the value is absent or unrecognized. */
export function parseBoolean(
    value: boolean | string | number | null | undefined,
    fallback = false
): boolean {
    if (typeof value === 'boolean') return value
    if (typeof value === 'number') return value !== 0
    if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase()
        if (normalized === '') return fallback
        if (['true', '1', 'yes', 'on'].includes(normalized)) return true
        if (['false', '0', 'no', 'off'].includes(normalized)) return false
    }
    return fallback
}

export interface PolicyFormInput {
    readonly repositoryPattern: string
    readonly protectedTagsText: string
    readonly preventDelete?: boolean | string | undefined
    readonly preventOverwrite?: boolean | string | undefined
    readonly enabled?: boolean | string | undefined
}

function parsePolicyBooleans(input: PolicyFormInput): {
    readonly preventDelete: boolean
    readonly preventOverwrite: boolean
    readonly enabled: boolean
} {
    return {
        preventDelete: parseBoolean(input.preventDelete, true),
        preventOverwrite: parseBoolean(input.preventOverwrite, true),
        enabled: parseBoolean(input.enabled, true),
    }
}

function parsePolicyFields(input: PolicyFormInput): RegistryMutationFormResult<{
    readonly repositoryPattern: string
    readonly protectedTags: readonly string[]
    readonly preventDelete: boolean
    readonly preventOverwrite: boolean
    readonly enabled: boolean
}> {
    const repositoryPattern = validateRepositoryPattern(input.repositoryPattern)
    if (!repositoryPattern.ok) return repositoryPattern
    const protectedTags = parseProtectedTags(input.protectedTagsText)
    const protectedTagsError = validateProtectedTags(protectedTags)
    if (protectedTagsError !== null) return fail(protectedTagsError)
    return ok({
        repositoryPattern: repositoryPattern.value,
        protectedTags,
        ...parsePolicyBooleans(input),
    })
}

export function buildCreatePolicyPayload(
    input: PolicyFormInput & { readonly registryId: string }
): RegistryMutationFormResult<RegistryMutationTagPolicyCreate> {
    const registryId = requireNonEmpty(input.registryId, 'registry-required')
    if (!registryId.ok) return registryId
    const fields = parsePolicyFields(input)
    if (!fields.ok) return fields
    return ok({
        registryId: registryId.value,
        repositoryPattern: fields.value.repositoryPattern,
        protectedTags: [...fields.value.protectedTags],
        preventDelete: fields.value.preventDelete,
        preventOverwrite: fields.value.preventOverwrite,
        enabled: fields.value.enabled,
    })
}

export interface RegistryMutationUpdatePolicyVariables {
    params: { id: string }
    body: RegistryMutationTagPolicyUpdate
}

export function buildUpdatePolicyPayload(
    input: PolicyFormInput & { readonly policyId: string }
): RegistryMutationFormResult<RegistryMutationUpdatePolicyVariables> {
    const policyId = requireNonEmpty(input.policyId, 'policy-id-required')
    if (!policyId.ok) return policyId
    const fields = parsePolicyFields(input)
    if (!fields.ok) return fields
    return ok({
        params: { id: policyId.value },
        body: {
            repositoryPattern: fields.value.repositoryPattern,
            protectedTags: [...fields.value.protectedTags],
            preventDelete: fields.value.preventDelete,
            preventOverwrite: fields.value.preventOverwrite,
            enabled: fields.value.enabled,
        },
    })
}
