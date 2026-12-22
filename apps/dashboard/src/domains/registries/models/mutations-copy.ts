import type { RegistryMutationFormErrorCode } from './mutations-form'

/**
 * Copy for the registry mutations sheet and its hooks.
 *
 * Kept in a `.ts` module so the sheet's JSX carries no inline English strings;
 * every visible label, hint, placeholder, confirm sentence, state line and toast
 * comes from here.
 */

const FORM_ERRORS: Record<RegistryMutationFormErrorCode, string> = {
    'registry-required': 'Choose a registry.',
    'repository-required': 'Enter a repository.',
    'repository-too-long': 'Repository must be at most 1000 characters.',
    'repository-invalid': 'Repository cannot contain whitespace.',
    'reference-required': 'Enter a source reference.',
    'reference-too-long': 'Source reference must be at most 500 characters.',
    'reference-invalid': 'Source reference cannot contain whitespace.',
    'tag-required': 'Enter a tag.',
    'tag-too-long': 'Tag must be at most 256 characters.',
    'tag-invalid': 'Tag cannot contain whitespace.',
    'digest-required': 'Enter a manifest digest.',
    'digest-too-long': 'Digest must be at most 200 characters.',
    'digest-invalid': 'Enter a digest like sha256:<hex>.',
    'idempotency-key-invalid':
        'Could not create a valid idempotency key. Try again.',
    'policy-id-required': 'The policy has no id.',
    'policy-repository-required': 'Enter a repository pattern.',
    'policy-repository-too-long':
        'Repository pattern must be at most 1000 characters.',
    'policy-protected-tags-required': 'Enter at least one protected tag.',
    'policy-protected-tags-too-many': 'Enter at most 200 protected tags.',
    'policy-protected-tag-too-long':
        'Each protected tag must be at most 256 characters.',
}

export const mutationsCopy = {
    manageActionLabel: 'Manage tags & policies',
    common: {
        notReported: 'Not reported',
        tryAgain: 'Try again',
        localErrorTitle: 'Check the form',
    },
    sheet: {
        title: (name: string) => `Manage ${name}`,
        description: (host: string) =>
            `Delete, retag, copy and protect tags in ${host}. Every mutation is recorded in the operations ledger.`,
        close: 'Close',
    },
    refusal: {
        title: 'Read-only for your role',
        detail: 'Managing registry tags, policies and the operations ledger needs platform operator access. You can still browse the registry read-only.',
    },
    tabs: {
        ariaLabel: 'Registry mutation sections',
        tags: 'Tags & manifests',
        policies: 'Tag policies',
        operations: 'Operations ledger',
    },
    repository: {
        label: 'Repository',
        hint: 'Type namespace/repository, then load its tags and manifests.',
        placeholder: 'acme/api',
        loadButton: 'Load',
        emptyTitle: 'Choose a repository',
        emptyHint:
            'Type namespace/repository above and load it to manage tags and manifests.',
    },
    tags: {
        heading: 'Tags',
        caption: (repository: string) => `Tags of ${repository}`,
        columns: {
            tag: 'Tag',
            digest: 'Digest',
            size: 'Size',
            updated: 'Updated',
            protection: 'Protection',
        },
        deleteProtected: 'Delete protected',
        overwriteProtected: 'Overwrite protected',
        deleteAction: 'Delete tag',
        retagAction: 'Retag',
        copyAction: 'Copy',
        rowActionsLabel: (tag: string) => `Actions for ${tag}`,
        policyUnavailableTitle: 'Tag protection state may be incomplete',
        policyUnavailableDetail:
            'The registry policies could not be read, so protection reasons may be missing from the tag rows.',
    },
    manifests: {
        heading: 'Manifests',
        caption: (repository: string) => `Manifests of ${repository}`,
        columns: {
            digest: 'Digest',
            tags: 'Tags',
            size: 'Size',
            mediaType: 'Media type',
        },
        deleteAction: 'Delete manifest',
        copyAction: 'Copy',
        rowActionsLabel: (digest: string) => `Actions for ${digest}`,
    },
    acknowledgements: {
        sharedLabel: 'Acknowledge other tags sharing this digest',
        sharedDescription:
            'DELETE by digest can remove every tag that points at the same manifest.',
        referrersLabel: 'Acknowledge OCI referrers',
        referrersDescription:
            'OCI referrers point at this manifest. They are never deleted silently.',
    },
    confirmDeleteTag: {
        fallbackTitle: 'Delete tag?',
        title: (tag: string, repository: string) =>
            `Delete tag ${repository}:${tag}?`,
        consequence:
            'The registry deletes the manifest behind this tag by digest. Other tags sharing the digest or OCI referrers are only removed when you explicitly acknowledge them below.',
        confirmLabel: 'Delete tag',
    },
    confirmDeleteManifest: {
        fallbackTitle: 'Delete manifest?',
        title: (digest: string) => `Delete manifest ${digest}?`,
        consequence:
            'The registry deletes this manifest by digest. Other tags sharing the digest and OCI referrers require explicit acknowledgement; referrers are never silently deleted.',
        confirmLabel: 'Delete manifest',
    },
    result: {
        heading: 'Latest operation result',
        sourceAndTarget: (source: string, target: string | null) =>
            target === null ? source : `${source} → ${target}`,
        resolvedDigest: (digest: string) => `Resolved digest: ${digest}`,
        startedLabel: 'Started',
        errorLine: (error: string) => `Error: ${error}`,
        dependencyLine: (dependency: string) => `Dependency: ${dependency}`,
        manualPathLine: (manualPath: string) => `Manual path: ${manualPath}`,
        retryAfterLine: (seconds: number) =>
            `Retry after ${String(seconds)} seconds.`,
        retryButton: 'Retry with new key',
        retryHint:
            'This outcome can be retried with a new idempotency key after fixing the cause.',
    },
    forms: {
        actionsHeading: 'Actions',
        retagHeading: 'Retag in this repository',
        copyHeading: 'Copy to another repository',
        sourceReferenceLabel: 'Source reference',
        sourceReferenceHint: 'A tag or digest in the current repository.',
        sourceReferencePlaceholder: 'v1 or sha256:…',
        targetTagLabel: 'Target tag',
        targetTagPlaceholder: 'latest',
        targetRegistryLabel: 'Target registry',
        targetRegistryPlaceholder: 'Select a registry',
        targetRepositoryLabel: 'Target repository',
        targetRepositoryPlaceholder: 'acme/api',
        submitRetag: 'Retag tag',
        submitCopy: 'Copy tag',
        registryOptionLabel: (name: string, host: string) =>
            `${name} (${host})`,
    },
    policies: {
        heading: 'Tag policies',
        description:
            'Protect tags in this registry from deletion or overwrite. Registry-side permissions still apply.',
        createHeading: 'New protection policy',
        editHeading: 'Edit policy',
        repositoryPatternLabel: 'Repository pattern',
        repositoryPatternHint:
            'Glob matched against repository names; for example acme/*.',
        repositoryPatternPlaceholder: 'acme/*',
        protectedTagsLabel: 'Protected tags',
        protectedTagsHint:
            'Comma- or newline-separated tag globs. For example prod-*, latest.',
        protectedTagsPlaceholder: 'prod-*, latest',
        preventDeleteLabel: 'Prevent delete',
        preventDeleteDescription:
            'Refuse deletion of tags matched by this policy.',
        preventOverwriteLabel: 'Prevent overwrite',
        preventOverwriteDescription:
            'Refuse retagging or copying over tags matched by this policy.',
        enabledLabel: 'Enabled',
        enabledDescription:
            'Disable to keep the rule without blocking any mutation.',
        createButton: 'Create policy',
        saveButton: 'Save policy',
        editButton: 'Edit',
        cancelEditButton: 'Cancel',
        deleteButton: 'Delete policy',
        protectedTagsLine: (label: string) => `Protected tags: ${label}`,
        formatProtectedTags: (tags: readonly string[]) => tags.join('\n'),
        formErrorTitle: 'Policy not saved',
    },
    confirmDeletePolicy: {
        fallbackTitle: 'Delete policy?',
        title: (pattern: string) => `Delete policy for ${pattern}?`,
        consequence:
            'The protection rule is removed. Tags it blocked become mutable according to the registry credential’s own permissions.',
        confirmLabel: 'Delete policy',
    },
    operations: {
        heading: 'Operations ledger',
        description:
            'Recent registry mutation operations for this registry, newest first.',
        refresh: 'Refresh',
        route: (source: string, target: string | null) =>
            target === null ? source : `${source} → ${target}`,
        resolvedDigest: (digest: string) => `Resolved digest: ${digest}`,
        detailLine: (detail: string) => `Detail: ${detail}`,
        errorLine: (error: string) => `Error: ${error}`,
        dependencyLine: (dependency: string) => `Dependency: ${dependency}`,
        manualPathLine: (manualPath: string) => `Manual path: ${manualPath}`,
        retryAfterLine: (seconds: number) =>
            `Retry after ${String(seconds)} seconds.`,
        retryIndicator: 'Can retry with a new idempotency key.',
    },
    toasts: {
        deleteTagLabel: 'Delete tag',
        deleteManifestLabel: 'Delete manifest',
        retagLabel: 'Retag tag',
        copyLabel: 'Copy tag',
        createPolicyLabel: 'Create policy',
        updatePolicyLabel: 'Save policy',
        deletePolicyLabel: 'Delete policy',
        operationSucceeded: (actionLabel: string) => `${actionLabel} succeeded`,
        operationRefused: 'The registry did not apply the operation.',
        policyCreated: 'Policy created',
        policySaved: 'Policy saved',
        policyDeleted: 'Policy deleted',
    },
} as const

export function registryMutationFormErrorText(
    code: RegistryMutationFormErrorCode
): string {
    return FORM_ERRORS[code]
}
