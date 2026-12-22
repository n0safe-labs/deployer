import type {
    RegistryMutationManifestSummary,
    RegistryMutationManifests,
    RegistryMutationOperation,
    RegistryMutationTag,
    RegistryMutationTagPolicy,
    RegistryMutationTags,
} from '@deployer/bff-contracts/modules/registry-mutations/registry-mutations'

/**
 * Pure management-view model for external registry tag/manifest mutations.
 *
 * Maps fleet's persisted tags/manifests/operations/policies and typed refusal
 * codes into renderable rows/copy. It never invents a successful outcome, never
 * exposes secret fields, and redacts any Bearer/Basic/password/token text that
 * might otherwise reach a rendered detail/error line.
 */

export type RegistryMutationTone = 'live' | 'motion' | 'fault' | 'idle'

export type RegistryMutationSectionState = {
    readonly kind: 'loading' | 'error' | 'ready' | 'empty' | 'unloaded'
    readonly title: string
    readonly detail: string | null
}

export type RegistryMutationRefusalView = {
    readonly code: string
    readonly title: string
    readonly detail: string
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly protected: boolean
    readonly immutable: boolean
    readonly hasReferrers: boolean
    readonly retryAfterSeconds: number | null
}

export type RegistryMutationOperationView = {
    readonly id: string
    readonly actionLabel: string
    readonly status: RegistryMutationOperation['status']
    readonly statusWord: string
    readonly tone: RegistryMutationTone
    readonly registryId: string
    readonly host: string
    readonly repository: string
    readonly sourceLabel: string
    readonly targetLabel: string | null
    readonly resolvedDigest: string | null
    readonly mediaType: string | null
    readonly schemaMediaType: string | null
    readonly refusal: RegistryMutationRefusalView | null
    readonly detail: string | null
    readonly error: string | null
    readonly protected: boolean
    readonly immutable: boolean
    readonly hasReferrers: boolean
    readonly referrersChecked: boolean
    readonly retryAfterSeconds: number | null
    readonly startedAt: string
    readonly finishedAt: string | null
    /** Failed/refused/partial may be retried with a NEW idempotency key; succeeded never re-runs. */
    readonly canRetryWithNewKey: boolean
}

export type RegistryMutationTagView = {
    readonly name: string
    readonly digest: string | null
    readonly digestLabel: string
    readonly mediaType: string | null
    readonly schemaMediaType: string | null
    readonly sizeLabel: string
    readonly updatedAt: string | null
    readonly resolved: boolean
    readonly manifestNote: string | null
    readonly protectedDelete: boolean
    readonly protectedOverwrite: boolean
    readonly deleteDisabledReason: string | null
    readonly overwriteDisabledReason: string | null
}

export type RegistryMutationManifestView = {
    readonly digest: string
    readonly digestLabel: string
    readonly mediaType: string | null
    readonly schemaMediaType: string | null
    readonly sizeLabel: string
    readonly updatedAt: string | null
    readonly tagsLabel: string
    readonly tags: readonly string[]
}

export type RegistryMutationPolicyView = {
    readonly id: string
    readonly registryId: string
    readonly repositoryPattern: string
    readonly protectedTags: readonly string[]
    readonly protectedTagsLabel: string
    readonly preventDelete: boolean
    readonly preventOverwrite: boolean
    readonly enabled: boolean
    readonly summary: string
    readonly createdBy: string
    readonly updatedBy: string
    readonly createdAt: string
    readonly updatedAt: string
}

export type RegistryMutationsView = {
    readonly state: RegistryMutationSectionState
    readonly tagState: RegistryMutationSectionState
    readonly manifestState: RegistryMutationSectionState
    readonly operationState: RegistryMutationSectionState
    readonly policyState: RegistryMutationSectionState
    readonly tags: readonly RegistryMutationTagView[]
    readonly manifests: readonly RegistryMutationManifestView[]
    readonly operations: readonly RegistryMutationOperationView[]
    readonly policies: readonly RegistryMutationPolicyView[]
    readonly repository: string | null
    readonly registryId: string | null
    readonly counts: {
        readonly tags: number
        readonly manifests: number
        readonly operations: number
        readonly policies: number
    }
}

export const REGISTRY_MUTATION_STATUS_COPY: Record<
    RegistryMutationOperation['status'],
    { readonly tone: RegistryMutationTone; readonly word: string }
> = {
    pending: { tone: 'motion', word: 'Pending' },
    succeeded: { tone: 'live', word: 'Succeeded' },
    failed: { tone: 'fault', word: 'Failed' },
    refused: { tone: 'fault', word: 'Refused' },
    partial: { tone: 'fault', word: 'Partially applied' },
}

export const REGISTRY_MUTATION_ACTION_LABELS: Record<
    RegistryMutationOperation['action'],
    string
> = {
    delete_tag: 'Delete tag',
    delete_manifest: 'Delete manifest',
    retag: 'Retag in repository',
    copy: 'Copy to repository',
}

const REFUSAL_COPY: Record<
    string,
    { readonly title: string; readonly manualPath: string | null }
> = {
    protected_tag: {
        title: 'Protected tag — mutation blocked by policy',
        manualPath:
            'Remove or disable the protection policy in registry settings, or choose an unprotected tag.',
    },
    immutable: {
        title: 'Registry refused deletion (immutable / read-only)',
        manualPath:
            'Use the registry console if it permits deletion, or enable deletion on the registry.',
    },
    registry_forbidden: {
        title: 'Registry refused the credential (403)',
        manualPath:
            'Use a credential with write permission or change the registry policy in its console.',
    },
    registry_auth_refused: {
        title: 'Registry rejected the stored credential (401)',
        manualPath:
            'Update the credential in Settings → Registries, or use the registry console.',
    },
    registry_credential_disabled: {
        title: 'Registry credential is disabled',
        manualPath:
            'Enable or replace the credential in Settings → Registries.',
    },
    registry_credential_missing: {
        title: 'Registry credential has no password or token',
        manualPath: 'Set a credential in Settings → Registries.',
    },
    referrers_present: {
        title: 'OCI referrers point at this manifest',
        manualPath:
            'Remove the referrers, or explicitly acknowledge referrers after confirming they may be orphaned; referrers are never silently deleted.',
    },
    other_tags_share_digest: {
        title: 'Other tags share this manifest digest',
        manualPath:
            'Delete the manifest in the registry console, or explicitly acknowledge shared tags after confirming those tags may disappear.',
    },
    missing_blobs: {
        title: 'Target repository is missing required blobs',
        manualPath:
            'Push or copy the source image blobs to the target first, use server-side copy, or copy within the same repository.',
    },
    missing_manifests: {
        title: 'Target repository is missing child manifests',
        manualPath:
            'Copy each OCI index child manifest and its blobs to the target first, or copy within the same repository.',
    },
    digest_mismatch: {
        title: 'Digest verification failed — refusing to trust or mutate',
        manualPath:
            'Resolve the tag/digest again in the registry and confirm the registry is not serving altered bytes.',
    },
    post_write_digest_mismatch: {
        title: 'Write may have landed with a different digest (partial)',
        manualPath:
            'Inspect the target tag in the registry and verify its digest before retrying with a new idempotency key.',
    },
    post_write_verify_unavailable: {
        title: 'Write landed but digest verification could not complete (partial)',
        manualPath:
            'Inspect the target tag in the registry before retrying with a new idempotency key.',
    },
    rate_limited: {
        title: 'Registry rate limit reached (429)',
        manualPath:
            'Wait for the retry-after period, then retry with a new idempotency key.',
    },
    registry_timeout: {
        title: 'Registry timed out',
        manualPath:
            'Check registry host reachability/DNS/TLS, then retry with a new idempotency key.',
    },
    registry_unavailable: {
        title: 'Registry could not be reached or answered an upstream error',
        manualPath:
            'Check registry availability/reachability, then retry with a new idempotency key.',
    },
    tag_scan_incomplete: {
        title: 'Could not verify other tags/referrers for this digest',
        manualPath:
            'Check tags in the registry console before deleting the manifest/tag.',
    },
    not_found: {
        title: 'Tag or manifest was not found in the registry',
        manualPath: 'Refresh the tag/manifest list and confirm the reference.',
    },
    invalid_manifest: {
        title: 'Manifest document could not be validated',
        manualPath: 'Inspect the manifest in the registry console.',
    },
    manifest_too_large: {
        title: 'Manifest exceeds the safe read/write size bound',
        manualPath: 'Inspect or mutate it in the registry console.',
    },
    unexpected_error: {
        title: 'Unexpected mutation failure',
        manualPath: 'Check fleet logs and retry with a new idempotency key.',
    },
}

/** Redact credential/token shaped text before it reaches the screen. */
export function redactDisplayText(
    input: string | null | undefined
): string | null {
    if (input === null || input === undefined) return null
    let value = input
        .replace(
            /(authorization\s*[:=]\s*)(?:basic|bearer)\s+[A-Za-z0-9._~+/=-]+/gi,
            '$1[redacted]'
        )
        .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
        .replace(/\bBasic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic [redacted]')
        .replace(
            /((?:password|passwd|token|access_token|refresh_token|secret|authorization)\s*["']?\s*[:=]\s*["']?)([^"',\s;}]+)/gi,
            '$1[redacted]'
        )
        .replace(
            /([?&](?:password|token|access_token|refresh_token|secret)=)[^&\s]+/gi,
            '$1[redacted]'
        )
    value = value.slice(0, 2048)
    return value
}

function globMatches(pattern: string, value: string): boolean {
    if (pattern.length > 1000 || value.length > 1000) return false
    let patternIndex = 0
    let valueIndex = 0
    let starIndex = -1
    let starValueIndex = 0
    while (valueIndex < value.length) {
        const patternChar = pattern[patternIndex]
        const valueChar = value[valueIndex]
        if (patternChar === '?' || patternChar === valueChar) {
            patternIndex += 1
            valueIndex += 1
        } else if (patternChar === '*') {
            starIndex = patternIndex
            starValueIndex = valueIndex
            patternIndex += 1
        } else if (starIndex !== -1) {
            patternIndex = starIndex + 1
            starValueIndex += 1
            valueIndex = starValueIndex
        } else {
            return false
        }
    }
    while (pattern[patternIndex] === '*') patternIndex += 1
    return patternIndex === pattern.length
}

function matchingPolicy(
    policies: readonly RegistryMutationTagPolicy[],
    registryId: string,
    repository: string,
    tag: string,
    kind: 'delete' | 'overwrite'
): RegistryMutationTagPolicy | null {
    for (const policy of policies) {
        if (!policy.enabled || policy.registryId !== registryId) continue
        if (!globMatches(policy.repositoryPattern, repository)) continue
        const blocks =
            kind === 'delete' ? policy.preventDelete : policy.preventOverwrite
        if (!blocks) continue
        if (policy.protectedTags.some((pattern) => globMatches(pattern, tag))) {
            return policy
        }
    }
    return null
}

function shortDigest(digest: string | null): string {
    if (digest === null) return '—'
    return digest.length <= 19 ? digest : `${digest.slice(0, 19)}…`
}

function sizeLabel(size: number | null): string {
    if (size === null) return '—'
    if (size < 1024) return `${String(size)} B`
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
    return `${(size / (1024 * 1024)).toFixed(2)} MB`
}

function sourceLabelOf(operation: RegistryMutationOperation): string {
    if (operation.tag !== null) {
        return `${operation.repository}:${operation.tag}`
    }
    if (operation.digest !== null) {
        return `${operation.repository}@${shortDigest(operation.digest)}`
    }
    if (operation.sourceReference !== null) {
        return `${operation.repository}:${operation.sourceReference}`
    }
    return operation.repository
}

function targetLabelOf(operation: RegistryMutationOperation): string | null {
    if (operation.targetRepository === null && operation.targetTag === null) {
        return null
    }
    const hostPrefix =
        operation.targetHost !== null && operation.targetHost !== operation.host
            ? `${operation.targetHost}/`
            : ''
    const repository = operation.targetRepository ?? operation.repository
    return operation.targetTag === null
        ? `${hostPrefix}${repository}`
        : `${hostPrefix}${repository}:${operation.targetTag}`
}

export function refusalView(
    operation: RegistryMutationOperation
): RegistryMutationRefusalView | null {
    if (operation.status === 'succeeded' || operation.status === 'pending') {
        return null
    }
    const code =
        operation.refusalCode ??
        (operation.status === 'failed'
            ? 'unexpected_error'
            : 'mutation_refused')
    const copy = REFUSAL_COPY[code] ?? {
        title: 'Registry mutation did not complete',
        manualPath:
            'Review the registry operation detail and retry with a new idempotency key after fixing the cause.',
    }
    const detail =
        redactDisplayText(operation.detail) ??
        redactDisplayText(operation.error) ??
        copy.title
    const dependency = operation.dependency
    return {
        code,
        title: copy.title,
        detail,
        dependency,
        manualPath: copy.manualPath,
        protected: operation.protected || code === 'protected_tag',
        immutable: operation.immutable || code === 'immutable',
        hasReferrers: operation.hasReferrers || code === 'referrers_present',
        retryAfterSeconds: operation.retryAfterSeconds,
    }
}

export function operationView(
    operation: RegistryMutationOperation
): RegistryMutationOperationView {
    const status = REGISTRY_MUTATION_STATUS_COPY[operation.status]
    return {
        id: operation.id,
        actionLabel:
            REGISTRY_MUTATION_ACTION_LABELS[operation.action] ??
            operation.action,
        status: operation.status,
        statusWord: status.word,
        tone: status.tone,
        registryId: operation.registryId,
        host: operation.host,
        repository: operation.repository,
        sourceLabel: sourceLabelOf(operation),
        targetLabel: targetLabelOf(operation),
        resolvedDigest: operation.resolvedDigest,
        mediaType: operation.mediaType,
        schemaMediaType: operation.schemaMediaType,
        refusal: refusalView(operation),
        detail: redactDisplayText(operation.detail),
        error: redactDisplayText(operation.error),
        protected: operation.protected,
        immutable: operation.immutable,
        hasReferrers: operation.hasReferrers,
        referrersChecked: operation.referrersChecked,
        retryAfterSeconds: operation.retryAfterSeconds,
        startedAt: operation.startedAt,
        finishedAt: operation.finishedAt,
        canRetryWithNewKey: operation.status !== 'succeeded',
    }
}

export function tagViews(input: {
    readonly tags: RegistryMutationTags
    readonly policies: readonly RegistryMutationTagPolicy[]
}): RegistryMutationTagView[] {
    return input.tags.tags.map((tag: RegistryMutationTag) => {
        const deletePolicy = matchingPolicy(
            input.policies,
            input.tags.registryId,
            input.tags.repository,
            tag.name,
            'delete'
        )
        const overwritePolicy = matchingPolicy(
            input.policies,
            input.tags.registryId,
            input.tags.repository,
            tag.name,
            'overwrite'
        )
        return {
            name: tag.name,
            digest: tag.digest,
            digestLabel: shortDigest(tag.digest),
            mediaType: tag.mediaType,
            schemaMediaType: tag.schemaMediaType,
            sizeLabel: sizeLabel(tag.sizeBytes),
            updatedAt: tag.updatedAt,
            resolved: tag.resolved,
            manifestNote: tag.resolved
                ? null
                : 'The registry did not report this tag’s manifest.',
            protectedDelete: deletePolicy !== null,
            protectedOverwrite: overwritePolicy !== null,
            deleteDisabledReason:
                deletePolicy === null
                    ? null
                    : `Protected by policy ${deletePolicy.id} (${deletePolicy.repositoryPattern}); delete is blocked.`,
            overwriteDisabledReason:
                overwritePolicy === null
                    ? null
                    : `Protected by policy ${overwritePolicy.id} (${overwritePolicy.repositoryPattern}); overwrite is blocked.`,
        }
    })
}

export function manifestViews(
    manifests: RegistryMutationManifests
): RegistryMutationManifestView[] {
    return manifests.manifests.map(
        (manifest: RegistryMutationManifestSummary) => ({
            digest: manifest.digest,
            digestLabel: shortDigest(manifest.digest),
            mediaType: manifest.mediaType,
            schemaMediaType: manifest.schemaMediaType,
            sizeLabel: sizeLabel(manifest.sizeBytes),
            updatedAt: manifest.updatedAt,
            tagsLabel: manifest.tags.join(', '),
            tags: manifest.tags,
        })
    )
}

export function policyViews(
    policies: readonly RegistryMutationTagPolicy[]
): RegistryMutationPolicyView[] {
    return policies.map((policy) => ({
        id: policy.id,
        registryId: policy.registryId,
        repositoryPattern: policy.repositoryPattern,
        protectedTags: policy.protectedTags,
        protectedTagsLabel: policy.protectedTags.join(', '),
        preventDelete: policy.preventDelete,
        preventOverwrite: policy.preventOverwrite,
        enabled: policy.enabled,
        summary: !policy.enabled
            ? 'Disabled — no mutation is blocked.'
            : [
                  policy.preventDelete ? 'blocks delete' : null,
                  policy.preventOverwrite ? 'blocks overwrite' : null,
              ]
                  .filter((part): part is string => part !== null)
                  .join(' and ') || 'No blocking rule enabled.',
        createdBy: policy.createdBy,
        updatedBy: policy.updatedBy,
        createdAt: policy.createdAt,
        updatedAt: policy.updatedAt,
    }))
}

function sectionState(input: {
    readonly loading: boolean
    readonly error: string | null
    readonly unloaded: boolean
    readonly emptyTitle: string
    readonly emptyDetail: string
}): RegistryMutationSectionState {
    if (input.loading) {
        return {
            kind: 'loading',
            title: 'Loading registry mutations…',
            detail: null,
        }
    }
    if (input.error !== null) {
        return {
            kind: 'error',
            title: 'Registry mutation data unavailable',
            detail: redactDisplayText(input.error),
        }
    }
    if (input.unloaded) {
        return {
            kind: 'unloaded',
            title: 'Not loaded',
            detail: null,
        }
    }
    return {
        kind: 'ready',
        title: '',
        detail: null,
    }
}

function nonEmptyOrEmpty(
    state: RegistryMutationSectionState,
    count: number,
    emptyTitle: string,
    emptyDetail: string
): RegistryMutationSectionState {
    if (state.kind !== 'ready' || count > 0) return state
    return { kind: 'empty', title: emptyTitle, detail: emptyDetail }
}

export function buildRegistryMutationsView(input: {
    readonly registryId?: string | null
    readonly repository?: string | null
    readonly tags?: RegistryMutationTags | null
    readonly manifests?: RegistryMutationManifests | null
    readonly operations?: readonly RegistryMutationOperation[] | null
    readonly policies?: readonly RegistryMutationTagPolicy[] | null
    readonly loading?: boolean
    readonly error?: string | null
}): RegistryMutationsView {
    const loading = input.loading === true
    const error =
        input.error === undefined || input.error === null
            ? null
            : (redactDisplayText(input.error) ?? input.error)
    const policies = input.policies ?? []
    const operations = input.operations ?? []
    const tagRows =
        input.tags === null || input.tags === undefined
            ? []
            : tagViews({ tags: input.tags, policies })
    const manifestRows =
        input.manifests === null || input.manifests === undefined
            ? []
            : manifestViews(input.manifests)
    const operationRows = operations.map(operationView)
    const policyRows = policyViews(policies)

    const base = sectionState({
        loading,
        error,
        unloaded: false,
        emptyTitle: '',
        emptyDetail: '',
    })
    const tagState = nonEmptyOrEmpty(
        sectionState({
            loading,
            error,
            unloaded: input.tags === null || input.tags === undefined,
            emptyTitle: '',
            emptyDetail: '',
        }),
        tagRows.length,
        'No tags returned',
        'The registry returned no tags for this repository.'
    )
    const manifestState = nonEmptyOrEmpty(
        sectionState({
            loading,
            error,
            unloaded: input.manifests === null || input.manifests === undefined,
            emptyTitle: '',
            emptyDetail: '',
        }),
        manifestRows.length,
        'No manifests returned',
        'No readable manifests were reported for this repository page.'
    )
    const operationState = nonEmptyOrEmpty(
        sectionState({
            loading,
            error,
            unloaded:
                input.operations === null || input.operations === undefined,
            emptyTitle: '',
            emptyDetail: '',
        }),
        operationRows.length,
        'No mutation operations recorded',
        'No registry mutation operations exist for this scope yet.'
    )
    const policyState = nonEmptyOrEmpty(
        sectionState({
            loading,
            error,
            unloaded: input.policies === null || input.policies === undefined,
            emptyTitle: '',
            emptyDetail: '',
        }),
        policyRows.length,
        'No protected-tag policies',
        'No tag protection policies are configured; registry-side permissions still apply.'
    )

    const state: RegistryMutationSectionState = loading
        ? {
              kind: 'loading',
              title: 'Loading registry mutations…',
              detail: null,
          }
        : error !== null
          ? {
                kind: 'error',
                title: 'Registry mutation data unavailable',
                detail: error,
            }
          : { kind: 'ready', title: '', detail: null }

    return {
        state:
            state.kind === 'ready'
                ? base.kind === 'ready'
                    ? state
                    : base
                : state,
        tagState,
        manifestState,
        operationState,
        policyState,
        tags: tagRows,
        manifests: manifestRows,
        operations: operationRows,
        policies: policyRows,
        repository:
            input.repository ??
            input.tags?.repository ??
            input.manifests?.repository ??
            null,
        registryId:
            input.registryId ??
            input.tags?.registryId ??
            input.manifests?.registryId ??
            null,
        counts: {
            tags: tagRows.length,
            manifests: manifestRows.length,
            operations: operationRows.length,
            policies: policyRows.length,
        },
    }
}
