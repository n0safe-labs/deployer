import { Cause, Context, Effect } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'

import type {
    RegistryMutationAction,
    RegistryMutationCopyInput,
    RegistryMutationDeleteManifestInput,
    RegistryMutationDeleteTagInput,
    RegistryMutationManifestDocument,
    RegistryMutationManifests,
    RegistryMutationOperation,
    RegistryMutationRetagInput,
    RegistryMutationTagPolicy,
    RegistryMutationTags,
} from '@deployer/fleet-contracts/modules/registry-mutations/index'
import type {
    RegistryMutationOperationRow,
    RegistryMutationOperationInsert,
    RegistryTagPolicyRow,
} from '@deployer/schema/global/fleet/registry-mutations'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import { describeFailure } from '@deployer/shared/core/utils/effects'

import { FleetDb } from '@/core/database/fleet-db'
import {
    FleetConflict,
    FleetInvalid,
    FleetNotFound,
    FleetUnauthorized,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'

import {
    RegistryMutationOciClient,
    RegistryOciClientError,
} from '../registry-mutation-client'
import {
    RegistryMutationConflict,
    RegistryMutationForbidden,
    RegistryMutationLedgerUnavailable,
} from '../registry-mutations.errors'
import {
    RegistryMutationCredentialsPort,
    type RegistryMutationCredentialRequirements,
    type RegistryMutationRegistryRow,
} from '../registry-mutations.ports'
import {
    MAX_LIST_MANIFESTS,
    REGISTRY_MUTATION_OPERATOR_ROLES,
    extractManifestReferences,
    findPolicyRefusal,
    hashRegistryMutationRequest,
    isDigestReference,
    redactRegistrySecrets,
    validateDigest,
    validateProtectedTags,
    validateReference,
    validateRepository,
    validateRepositoryPattern,
    validateTag,
} from '../registry-mutations.rules'
import { RegistryMutationStore } from '../repositories/registry-mutations.repository'

type Principal = {
    readonly organizationId: string
    readonly actorId: string
    readonly role: string
}

export type MutationOutcome = {
    readonly status: 'succeeded' | 'failed' | 'refused' | 'partial'
    readonly resolvedDigest?: string | null
    readonly mediaType?: string | null
    readonly schemaMediaType?: string | null
    readonly dependency?: string | null
    readonly refusalCode?: string | null
    readonly detail?: string | null
    readonly error?: string | null
    readonly retryAfterSeconds?: number | null
    readonly referrersChecked?: boolean
    readonly hasReferrers?: boolean
    readonly immutable?: boolean
    readonly protected?: boolean
}

type OperationSeed = {
    readonly registryId: string
    readonly host: string
    readonly repository: string
    readonly sourceReference: string | null
    readonly tag: string | null
    readonly digest: string | null
    readonly action: RegistryMutationAction
    readonly targetHost: string | null
    readonly targetRegistryId: string | null
    readonly targetRepository: string | null
    readonly targetTag: string | null
    readonly targetReference: string | null
    readonly idempotencyKey: string
    readonly requestHash: string
}

type RegistryMutationRequirements =
    | RegistryMutationStore
    | RegistryMutationCredentialRequirements
    | RegistryMutationCredentialsPort
    | CurrentActor
    | FleetDb
    | DatabasePort

function iso(value: Date): string {
    return value.toISOString()
}

function causeText(cause: unknown): string {
    try {
        if (cause instanceof Error) return cause.message
        if (Cause.isCause(cause)) {
            return Cause.pretty(cause)
        }
        return String(cause)
    } catch {
        return 'unknown failure'
    }
}

function clampLimit(
    value: number | undefined,
    fallback: number,
    max: number
): number {
    if (value === undefined || !Number.isInteger(value)) return fallback
    return Math.min(max, Math.max(1, value))
}

const toOperationView = (
    row: RegistryMutationOperationRow
): RegistryMutationOperation => ({
    id: row.id,
    organizationId: row.organizationId,
    registryId: row.registryId,
    host: row.host,
    repository: row.repository,
    sourceReference: row.sourceReference,
    tag: row.tag,
    digest: row.digest,
    resolvedDigest: row.resolvedDigest,
    mediaType: row.mediaType,
    schemaMediaType: row.schemaMediaType,
    action: row.action,
    targetHost: row.targetHost,
    targetRegistryId: row.targetRegistryId,
    targetRepository: row.targetRepository,
    targetTag: row.targetTag,
    targetReference: row.targetReference,
    status: row.status,
    idempotencyKey: row.idempotencyKey,
    requestHash: row.requestHash,
    actorId: row.actorId,
    dependency: row.dependency,
    refusalCode: row.refusalCode,
    detail: row.detail === null ? null : redactRegistrySecrets(row.detail),
    error: row.error === null ? null : redactRegistrySecrets(row.error),
    retryAfterSeconds: row.retryAfterSeconds,
    referrersChecked: row.referrersChecked,
    hasReferrers: row.hasReferrers,
    immutable: row.immutable,
    protected: row.protected,
    startedAt: iso(row.startedAt),
    finishedAt: row.finishedAt === null ? null : iso(row.finishedAt),
    createdAt: iso(row.createdAt),
})

const toPolicyView = (
    row: RegistryTagPolicyRow
): RegistryMutationTagPolicy => ({
    id: row.id,
    organizationId: row.organizationId,
    registryId: row.registryId,
    repositoryPattern: row.repositoryPattern,
    protectedTags: Array.isArray(row.protectedTags)
        ? row.protectedTags.filter(
              (entry): entry is string => typeof entry === 'string'
          )
        : [],
    preventDelete: row.preventDelete,
    preventOverwrite: row.preventOverwrite,
    enabled: row.enabled,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
})

function credentialProblem(
    row: RegistryMutationRegistryRow
): MutationOutcome | null {
    if (!row.isActive) {
        return {
            status: 'refused',
            refusalCode: 'registry_credential_disabled',
            dependency: 'registry-auth',
            detail: `The registry credential for '${row.host}' is disabled. Manual path: enable it or replace it in Settings → Registries.`,
        }
    }
    if (row.password.length === 0) {
        return {
            status: 'refused',
            refusalCode: 'registry_credential_missing',
            dependency: 'registry-auth',
            detail: `The registry credential for '${row.host}' has no password or token. Manual path: set a credential in Settings → Registries.`,
        }
    }
    return null
}

export type RegistryMutationsServiceShape = {
    readonly listTags: (input: {
        readonly id: string
        readonly repository: string
        readonly cursor?: string | undefined
        readonly limit?: number | undefined
    }) => Effect.Effect<
        RegistryMutationTags,
        unknown,
        RegistryMutationRequirements
    >
    readonly listManifests: (input: {
        readonly id: string
        readonly repository: string
        readonly cursor?: string | undefined
        readonly limit?: number | undefined
    }) => Effect.Effect<
        RegistryMutationManifests,
        unknown,
        RegistryMutationRequirements
    >
    readonly getManifest: (input: {
        readonly id: string
        readonly repository: string
        readonly reference: string
    }) => Effect.Effect<
        RegistryMutationManifestDocument,
        unknown,
        RegistryMutationRequirements
    >
    readonly deleteTag: (
        input: RegistryMutationDeleteTagInput
    ) => Effect.Effect<
        RegistryMutationOperation,
        unknown,
        RegistryMutationRequirements
    >
    readonly deleteManifest: (
        input: RegistryMutationDeleteManifestInput
    ) => Effect.Effect<
        RegistryMutationOperation,
        unknown,
        RegistryMutationRequirements
    >
    readonly retag: (
        input: RegistryMutationRetagInput
    ) => Effect.Effect<
        RegistryMutationOperation,
        unknown,
        RegistryMutationRequirements
    >
    readonly copy: (
        input: RegistryMutationCopyInput
    ) => Effect.Effect<
        RegistryMutationOperation,
        unknown,
        RegistryMutationRequirements
    >
    readonly listOperations: (input: {
        readonly registryId?: string | undefined
        readonly repository?: string | undefined
        readonly status?:
            | 'pending'
            | 'succeeded'
            | 'failed'
            | 'refused'
            | 'partial'
            | undefined
        readonly action?:
            'delete_tag' | 'delete_manifest' | 'retag' | 'copy' | undefined
        readonly limit?: number | undefined
    }) => Effect.Effect<
        {
            readonly operations: RegistryMutationOperation[]
            readonly limit: number
        },
        unknown,
        RegistryMutationRequirements
    >
    readonly getOperation: (
        id: string
    ) => Effect.Effect<
        RegistryMutationOperation,
        unknown,
        RegistryMutationRequirements
    >
    readonly listPolicies: (input: {
        readonly registryId?: string | undefined
    }) => Effect.Effect<
        { readonly policies: RegistryMutationTagPolicy[] },
        unknown,
        RegistryMutationRequirements
    >
    readonly createPolicy: (input: {
        readonly registryId: string
        readonly repositoryPattern: string
        readonly protectedTags: readonly string[]
        readonly preventDelete?: boolean | undefined
        readonly preventOverwrite?: boolean | undefined
        readonly enabled?: boolean | undefined
    }) => Effect.Effect<
        RegistryMutationTagPolicy,
        unknown,
        RegistryMutationRequirements
    >
    readonly updatePolicy: (
        id: string,
        input: {
            readonly repositoryPattern?: string | undefined
            readonly protectedTags?: readonly string[] | undefined
            readonly preventDelete?: boolean | undefined
            readonly preventOverwrite?: boolean | undefined
            readonly enabled?: boolean | undefined
        }
    ) => Effect.Effect<
        RegistryMutationTagPolicy,
        unknown,
        RegistryMutationRequirements
    >
    readonly deletePolicy: (
        id: string
    ) => Effect.Effect<
        { readonly success: boolean },
        unknown,
        RegistryMutationRequirements
    >
}

export class RegistryMutationsService extends Context.Service<
    RegistryMutationsService,
    RegistryMutationsServiceShape
>()('fleet/RegistryMutationsService') {
    static readonly live = class RegistryMutationsServiceImpl implements RegistryMutationsServiceShape {
        constructor(
            private readonly fetchImpl: typeof fetch = globalThis.fetch
        ) {}

        private principal(): Effect.Effect<
            Principal,
            RegistryMutationForbidden,
            CurrentActor
        > {
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                if (
                    actor.kind !== 'user' ||
                    !(
                        REGISTRY_MUTATION_OPERATOR_ROLES as readonly string[]
                    ).includes(actor.role)
                ) {
                    return yield* Effect.fail(
                        new RegistryMutationForbidden({
                            reason: `Registry mutations require a platform operator role (${REGISTRY_MUTATION_OPERATOR_ROLES.join(', ')}).`,
                        })
                    )
                }
                return {
                    organizationId: currentOrganizationId(),
                    actorId: actor.id,
                    role: actor.role,
                }
            })
        }

        private registryRow(
            id: string
        ): Effect.Effect<
            RegistryMutationRegistryRow,
            unknown,
            | RegistryMutationCredentialsPort
            | RegistryMutationCredentialRequirements
        > {
            return Effect.gen(function* () {
                const credentials = yield* RegistryMutationCredentialsPort
                const row = yield* credentials.findById(id)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: `No registry ${id}`,
                        })
                    )
                }
                return row
            })
        }

        private clientFor(row: RegistryMutationRegistryRow) {
            return new RegistryMutationOciClient({
                host: row.host,
                credential:
                    row.password.length === 0
                        ? null
                        : {
                              username: row.username,
                              password: row.password,
                          },
                fetchImpl: this.fetchImpl,
            })
        }

        private readCredentialFailure(
            row: RegistryMutationRegistryRow
        ): FleetInvalid | null {
            const problem = credentialProblem(row)
            if (problem === null) return null
            return new FleetInvalid({
                reason:
                    problem.detail ??
                    `The registry credential for '${row.host}' cannot be used.`,
            })
        }

        private readFailure(
            cause: unknown,
            row: RegistryMutationRegistryRow
        ):
            | FleetUnauthorized
            | FleetNotFound
            | FleetInvalid
            | FleetUpstreamFailed {
            const secrets = [row.password, row.username]
            if (cause instanceof RegistryOciClientError) {
                const message = redactRegistrySecrets(cause.message, secrets)
                switch (cause.kind) {
                    case 'unauthorized':
                    case 'forbidden':
                        return new FleetUnauthorized({
                            reason: `${message} [dependency: ${cause.dependency}]. Manual path: update the credential in Settings → Registries or use the registry console.`,
                        })
                    case 'not_found':
                        return new FleetNotFound({ reason: message })
                    case 'invalid':
                    case 'too_large':
                    case 'digest_mismatch':
                    case 'method_not_allowed':
                        return new FleetInvalid({
                            reason: `${message} [dependency: ${cause.dependency}]`,
                        })
                    case 'rate_limited':
                    case 'timeout':
                    case 'unavailable':
                        return new FleetUpstreamFailed({
                            reason: `${message} [dependency: ${cause.dependency}]${
                                cause.retryAfterSeconds === null
                                    ? ''
                                    : `; retry after ${String(cause.retryAfterSeconds)} second(s)`
                            }. Manual path: check registry availability/reachability and retry.`,
                        })
                }
            }
            return new FleetUpstreamFailed({
                reason: redactRegistrySecrets(causeText(cause), secrets),
            })
        }

        private clientErrorOutcome(
            cause: unknown,
            secrets: readonly string[]
        ): MutationOutcome {
            if (cause instanceof RegistryOciClientError) {
                const message = redactRegistrySecrets(cause.message, secrets)
                switch (cause.kind) {
                    case 'unauthorized':
                        return {
                            status: 'refused',
                            refusalCode: 'registry_auth_refused',
                            dependency: cause.dependency,
                            detail: `${message} Manual path: update the stored credential in Settings → Registries or use the registry console.`,
                        }
                    case 'forbidden':
                        return {
                            status: 'refused',
                            refusalCode: 'registry_forbidden',
                            dependency: cause.dependency,
                            detail: `${message} Manual path: use a credential with write permission or change the registry policy in its console.`,
                        }
                    case 'method_not_allowed':
                        return {
                            status: 'refused',
                            refusalCode: cause.code,
                            dependency: cause.dependency,
                            immutable: true,
                            detail: `${message} Manual path: delete it in the registry console if the registry allows, or enable deletion on the registry.`,
                        }
                    case 'digest_mismatch':
                        if (cause.stage === 'after_put') {
                            return {
                                status: 'partial',
                                refusalCode: cause.code,
                                dependency: cause.dependency,
                                detail: `${message} Manual path: inspect the target tag in the registry and verify its digest before retrying with a new idempotencyKey.`,
                            }
                        }
                        return {
                            status: 'refused',
                            refusalCode: 'digest_mismatch',
                            dependency: cause.dependency,
                            detail: `${message} Manual path: resolve the tag/digest again and confirm the registry is not serving altered bytes.`,
                        }
                    case 'rate_limited':
                        return {
                            status: 'failed',
                            refusalCode: cause.code,
                            dependency: cause.dependency,
                            error: message,
                            retryAfterSeconds: cause.retryAfterSeconds,
                        }
                    case 'timeout':
                    case 'unavailable':
                        return {
                            status: 'failed',
                            refusalCode: cause.code,
                            dependency: cause.dependency,
                            error: `${message} Manual path: check registry host reachability/DNS/TLS and retry.`,
                        }
                    case 'not_found':
                    case 'invalid':
                    case 'too_large':
                        return {
                            status: 'failed',
                            refusalCode:
                                cause.kind === 'too_large'
                                    ? 'manifest_too_large'
                                    : cause.code,
                            dependency: cause.dependency,
                            error: message,
                        }
                }
            }
            return {
                status: 'failed',
                refusalCode: 'unexpected_error',
                dependency: null,
                error: redactRegistrySecrets(causeText(cause), secrets),
            }
        }

        private outcomeFlags(
            outcome: MutationOutcome,
            flags: {
                readonly referrersChecked?: boolean
                readonly hasReferrers?: boolean
                readonly immutable?: boolean
                readonly protected?: boolean
            }
        ): MutationOutcome {
            return {
                ...outcome,
                ...(flags.referrersChecked === undefined
                    ? {}
                    : { referrersChecked: flags.referrersChecked }),
                ...(flags.hasReferrers === undefined
                    ? {}
                    : { hasReferrers: flags.hasReferrers }),
                ...(flags.immutable === undefined
                    ? {}
                    : { immutable: flags.immutable }),
                ...(flags.protected === undefined
                    ? {}
                    : { protected: flags.protected }),
            }
        }

        private protectedPolicyOutcome(
            organizationId: string,
            registryId: string,
            repository: string,
            tags: readonly string[],
            operation: 'delete' | 'overwrite'
        ): Effect.Effect<
            MutationOutcome | null,
            unknown,
            RegistryMutationStore | FleetDb | DatabasePort
        > {
            return Effect.gen(function* () {
                if (tags.length === 0) return null
                const store = yield* RegistryMutationStore
                const policies = yield* store.listPolicies(
                    organizationId,
                    registryId
                )
                const refusal = findPolicyRefusal({
                    policies,
                    registryId,
                    repository,
                    tags,
                    operation,
                })
                if (refusal === null) return null
                const policy = refusal.policy
                const actionWord =
                    operation === 'delete' ? 'delete' : 'overwrite'
                return {
                    status: 'refused',
                    refusalCode: 'protected_tag',
                    dependency: 'registry-tag-policy',
                    protected: true,
                    detail: `Refusing to ${actionWord} tag '${refusal.tag}' in repository '${repository}': protected by policy '${policy.id}' (repository pattern '${policy.repositoryPattern}', protected tags: ${policy.protectedTags.join(', ')}). Manual path: remove or disable the policy in registry protection settings, or choose an unprotected tag.`,
                } satisfies MutationOutcome
            })
        }

        private ledgerUnavailable(
            what: string,
            cause: unknown,
            secrets: readonly string[]
        ): RegistryMutationLedgerUnavailable {
            return new RegistryMutationLedgerUnavailable({
                reason: `Registry mutation ledger ${what} failed: ${redactRegistrySecrets(
                    causeText(cause),
                    secrets
                )}. No success is reported; retry after the database is available.`,
            })
        }

        private beginOperation(
            seed: OperationSeed,
            secrets: readonly string[],
            run: (
                operation: RegistryMutationOperationRow
            ) => Effect.Effect<
                MutationOutcome,
                unknown,
                RegistryMutationStore | FleetDb | DatabasePort
            >
        ): Effect.Effect<
            RegistryMutationOperation,
            unknown,
            RegistryMutationStore | FleetDb | DatabasePort | CurrentActor
        > {
            return Effect.gen({ self: this }, function* () {
                const principal = yield* this.principal()
                const store = yield* RegistryMutationStore
                const existing = yield* store
                    .findOperationByIdempotency(
                        principal.organizationId,
                        seed.registryId,
                        seed.action,
                        seed.idempotencyKey
                    )
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.fail(
                                this.ledgerUnavailable('lookup', cause, secrets)
                            )
                        )
                    )
                if (existing !== null) {
                    if (existing.requestHash !== seed.requestHash) {
                        return yield* Effect.fail(
                            new RegistryMutationConflict({
                                reason: `Idempotency key '${seed.idempotencyKey}' was already used for ${seed.action} with a different request payload in this registry. Use a new idempotencyKey for a different mutation.`,
                            })
                        )
                    }
                    return toOperationView(existing)
                }
                const now = new Date()
                const insertValues: RegistryMutationOperationInsert = {
                    organizationId: principal.organizationId,
                    registryId: seed.registryId,
                    host: seed.host,
                    repository: seed.repository,
                    sourceReference: seed.sourceReference,
                    tag: seed.tag,
                    digest: seed.digest,
                    action: seed.action,
                    targetHost: seed.targetHost,
                    targetRegistryId: seed.targetRegistryId,
                    targetRepository: seed.targetRepository,
                    targetTag: seed.targetTag,
                    targetReference: seed.targetReference,
                    status: 'pending',
                    idempotencyKey: seed.idempotencyKey,
                    requestHash: seed.requestHash,
                    actorId: principal.actorId,
                    startedAt: now,
                    finishedAt: null,
                }
                const pending = yield* store.insertOperation(insertValues).pipe(
                    Effect.catch((cause) =>
                        Effect.gen({ self: this }, function* () {
                            const raced = yield* store
                                .findOperationByIdempotency(
                                    principal.organizationId,
                                    seed.registryId,
                                    seed.action,
                                    seed.idempotencyKey
                                )
                                .pipe(
                                    Effect.catch((lookupCause) =>
                                        Effect.fail(
                                            this.ledgerUnavailable(
                                                'lookup after insert failure',
                                                lookupCause,
                                                secrets
                                            )
                                        )
                                    )
                                )
                            if (raced !== null) {
                                if (raced.requestHash !== seed.requestHash) {
                                    return yield* Effect.fail(
                                        new RegistryMutationConflict({
                                            reason: `Idempotency key '${seed.idempotencyKey}' was already used with a different request payload.`,
                                        })
                                    )
                                }
                                return raced
                            }
                            return yield* Effect.fail(
                                this.ledgerUnavailable('insert', cause, secrets)
                            )
                        })
                    )
                )
                const outcome = yield* run(pending).pipe(
                    Effect.catchCause((cause) =>
                        Effect.succeed<MutationOutcome>({
                            status: 'failed',
                            refusalCode: 'unexpected_error',
                            dependency: null,
                            error: redactRegistrySecrets(
                                causeText(cause),
                                secrets
                            ),
                        })
                    )
                )
                const updated = yield* store
                    .updateOperation(principal.organizationId, pending.id, {
                        status: outcome.status,
                        resolvedDigest: outcome.resolvedDigest ?? null,
                        mediaType: outcome.mediaType ?? null,
                        schemaMediaType: outcome.schemaMediaType ?? null,
                        dependency: outcome.dependency ?? null,
                        refusalCode: outcome.refusalCode ?? null,
                        detail:
                            outcome.detail === undefined ||
                            outcome.detail === null
                                ? null
                                : redactRegistrySecrets(
                                      outcome.detail,
                                      secrets
                                  ),
                        error:
                            outcome.error === undefined ||
                            outcome.error === null
                                ? null
                                : redactRegistrySecrets(outcome.error, secrets),
                        retryAfterSeconds: outcome.retryAfterSeconds ?? null,
                        referrersChecked: outcome.referrersChecked ?? false,
                        hasReferrers: outcome.hasReferrers ?? false,
                        immutable: outcome.immutable ?? false,
                        protected: outcome.protected ?? false,
                        finishedAt: new Date(),
                    })
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.fail(
                                this.ledgerUnavailable('finish', cause, secrets)
                            )
                        )
                    )
                if (updated === null) {
                    return yield* Effect.fail(
                        this.ledgerUnavailable(
                            'finish',
                            new Error(
                                `operation '${pending.id}' is no longer visible in this organization`
                            ),
                            secrets
                        )
                    )
                }
                return toOperationView(updated)
            })
        }

        listTags(input: {
            readonly id: string
            readonly repository: string
            readonly cursor?: string | undefined
            readonly limit?: number | undefined
        }): ReturnType<RegistryMutationsServiceShape['listTags']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.principal()
                const row = yield* this.registryRow(input.id)
                const repository = validateRepository(
                    row.host,
                    input.repository
                )
                if (!repository.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: repository.reason })
                    )
                }
                const credentialFailure = this.readCredentialFailure(row)
                if (credentialFailure !== null) {
                    return yield* Effect.fail(credentialFailure)
                }
                const client = this.clientFor(row)
                const limit = clampLimit(input.limit, 50, 50)
                return yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const page = await client.listTags({
                            repository: repository.value,
                            cursor: input.cursor,
                            limit,
                        })
                        const tags: (
                            | {
                                  name: string
                                  digest: string | null
                                  mediaType: string | null
                                  schemaMediaType: string | null
                                  sizeBytes: number | null
                                  updatedAt: string | null
                                  resolved: boolean
                              }
                            | undefined
                        )[] = []
                        tags.length = page.tags.length
                        let nextIndex = 0
                        const worker = async (): Promise<void> => {
                            for (;;) {
                                const index = nextIndex
                                nextIndex += 1
                                const name = page.tags[index]
                                if (name === undefined) return
                                try {
                                    const manifest =
                                        await client.resolveManifest(
                                            repository.value,
                                            name
                                        )
                                    tags[index] = {
                                        name,
                                        digest: manifest.digest,
                                        mediaType: manifest.mediaType,
                                        schemaMediaType:
                                            manifest.schemaMediaType,
                                        sizeBytes: manifest.sizeBytes,
                                        updatedAt: manifest.updatedAt,
                                        resolved: true,
                                    }
                                } catch (cause) {
                                    if (
                                        cause instanceof
                                            RegistryOciClientError &&
                                        (cause.kind === 'unauthorized' ||
                                            cause.kind === 'forbidden')
                                    ) {
                                        throw cause
                                    }
                                    tags[index] = {
                                        name,
                                        digest: null,
                                        mediaType: null,
                                        schemaMediaType: null,
                                        sizeBytes: null,
                                        updatedAt: null,
                                        resolved: false,
                                    }
                                }
                            }
                        }
                        await Promise.all(
                            Array.from(
                                {
                                    length: Math.min(5, page.tags.length),
                                },
                                () => worker()
                            )
                        )
                        return {
                            registryId: row.id,
                            host: row.host,
                            repository: repository.value,
                            tags: tags.map(
                                (entry, index) =>
                                    entry ?? {
                                        name: page.tags[index] ?? '',
                                        digest: null,
                                        mediaType: null,
                                        schemaMediaType: null,
                                        sizeBytes: null,
                                        updatedAt: null,
                                        resolved: false,
                                    }
                            ),
                            nextCursor: page.nextCursor,
                        }
                    },
                    catch: (cause) => this.readFailure(cause, row),
                })
            })
        }

        listManifests(input: {
            readonly id: string
            readonly repository: string
            readonly cursor?: string | undefined
            readonly limit?: number | undefined
        }): ReturnType<RegistryMutationsServiceShape['listManifests']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.principal()
                const row = yield* this.registryRow(input.id)
                const repository = validateRepository(
                    row.host,
                    input.repository
                )
                if (!repository.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: repository.reason })
                    )
                }
                const credentialFailure = this.readCredentialFailure(row)
                if (credentialFailure !== null) {
                    return yield* Effect.fail(credentialFailure)
                }
                const client = this.clientFor(row)
                return yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const page = await client.listManifests({
                            repository: repository.value,
                            cursor: input.cursor,
                            limit: clampLimit(
                                input.limit,
                                50,
                                MAX_LIST_MANIFESTS
                            ),
                        })
                        return {
                            registryId: row.id,
                            host: row.host,
                            repository: repository.value,
                            manifests: page.manifests.map((manifest) => ({
                                digest: manifest.digest,
                                mediaType: manifest.mediaType,
                                schemaMediaType: manifest.schemaMediaType,
                                sizeBytes: manifest.sizeBytes,
                                updatedAt: manifest.updatedAt,
                                tags: manifest.tags,
                            })),
                            nextCursor: page.nextCursor,
                        }
                    },
                    catch: (cause) => this.readFailure(cause, row),
                })
            })
        }

        getManifest(input: {
            readonly id: string
            readonly repository: string
            readonly reference: string
        }): ReturnType<RegistryMutationsServiceShape['getManifest']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.principal()
                const row = yield* this.registryRow(input.id)
                const repository = validateRepository(
                    row.host,
                    input.repository
                )
                if (!repository.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: repository.reason })
                    )
                }
                const reference = validateReference(input.reference)
                if (!reference.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: reference.reason })
                    )
                }
                const credentialFailure = this.readCredentialFailure(row)
                if (credentialFailure !== null) {
                    return yield* Effect.fail(credentialFailure)
                }
                const client = this.clientFor(row)
                return yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const manifest = await client.getManifest(
                            repository.value,
                            reference.value
                        )
                        return {
                            registryId: row.id,
                            host: row.host,
                            repository: repository.value,
                            reference: reference.value,
                            digest: manifest.digest,
                            contentType: manifest.contentType,
                            mediaType: manifest.mediaType,
                            schemaMediaType: manifest.schemaMediaType,
                            sizeBytes: manifest.sizeBytes,
                            updatedAt: manifest.updatedAt,
                            rawBase64: Buffer.from(manifest.bytes).toString(
                                'base64'
                            ),
                            document: manifest.document,
                        }
                    },
                    catch: (cause) => this.readFailure(cause, row),
                })
            })
        }

        deleteTag(
            input: RegistryMutationDeleteTagInput
        ): ReturnType<RegistryMutationsServiceShape['deleteTag']> {
            return Effect.gen({ self: this }, function* () {
                const principal = yield* this.principal()
                const tag = validateTag(input.tag)
                if (!tag.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: tag.reason })
                    )
                }
                const expectedDigest =
                    input.expectedDigest === undefined
                        ? null
                        : validateDigest(input.expectedDigest)
                if (expectedDigest !== null && !expectedDigest.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: expectedDigest.reason })
                    )
                }
                const row = yield* this.registryRow(input.registryId)
                const repository = validateRepository(
                    row.host,
                    input.repository
                )
                if (!repository.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: repository.reason })
                    )
                }
                const requestHash = hashRegistryMutationRequest({
                    action: 'delete_tag',
                    registryId: row.id,
                    repository: repository.value,
                    tag: tag.value,
                    expectedDigest:
                        expectedDigest?.ok === true
                            ? expectedDigest.value
                            : null,
                    acknowledgeSharedTags: input.acknowledgeSharedTags ?? false,
                    acknowledgeReferrers: input.acknowledgeReferrers ?? false,
                })
                const seed: OperationSeed = {
                    registryId: row.id,
                    host: row.host,
                    repository: repository.value,
                    sourceReference: tag.value,
                    tag: tag.value,
                    digest: null,
                    action: 'delete_tag',
                    targetHost: null,
                    targetRegistryId: null,
                    targetRepository: null,
                    targetTag: null,
                    targetReference: null,
                    idempotencyKey: input.idempotencyKey,
                    requestHash,
                }
                return yield* this.beginOperation(
                    seed,
                    [row.password, row.username],
                    (_operation) =>
                        Effect.gen({ self: this }, function* () {
                            const policy = yield* this.protectedPolicyOutcome(
                                principal.organizationId,
                                row.id,
                                repository.value,
                                [tag.value],
                                'delete'
                            )
                            if (policy !== null) return policy
                            const credential = credentialProblem(row)
                            if (credential !== null) return credential
                            const client = this.clientFor(row)
                            const phaseOne = yield* Effect.promise(
                                async (): Promise<
                                    | {
                                          readonly kind: 'outcome'
                                          readonly outcome: MutationOutcome
                                      }
                                    | {
                                          readonly kind: 'ready'
                                          readonly digest: string
                                          readonly mediaType: string | null
                                          readonly schemaMediaType:
                                              string | null
                                          readonly shared: {
                                              readonly checked: boolean
                                              readonly tags: string[]
                                              readonly scanned: number
                                          }
                                          readonly referrers: {
                                              readonly supported: boolean
                                              readonly referrers: readonly {
                                                  readonly digest: string
                                              }[]
                                          }
                                      }
                                > => {
                                    try {
                                        const manifest =
                                            await client.getManifest(
                                                repository.value,
                                                tag.value
                                            )
                                        if (
                                            expectedDigest?.ok === true &&
                                            expectedDigest.value !==
                                                manifest.digest
                                        ) {
                                            return {
                                                kind: 'outcome',
                                                outcome: {
                                                    status: 'refused',
                                                    refusalCode:
                                                        'digest_mismatch',
                                                    dependency:
                                                        'registry-digest',
                                                    resolvedDigest:
                                                        manifest.digest,
                                                    mediaType:
                                                        manifest.mediaType,
                                                    schemaMediaType:
                                                        manifest.schemaMediaType,
                                                    detail: `Tag '${repository.value}:${tag.value}' resolves to ${manifest.digest}, expected ${expectedDigest.value}; refusing to delete. Manual path: resolve the tag again and confirm the digest.`,
                                                },
                                            }
                                        }
                                        const shared =
                                            await client.findTagsSharingDigest(
                                                repository.value,
                                                manifest.digest,
                                                tag.value
                                            )
                                        const referrers =
                                            await client.getReferrers(
                                                repository.value,
                                                manifest.digest
                                            )
                                        return {
                                            kind: 'ready',
                                            digest: manifest.digest,
                                            mediaType: manifest.mediaType,
                                            schemaMediaType:
                                                manifest.schemaMediaType,
                                            shared,
                                            referrers,
                                        }
                                    } catch (cause) {
                                        return {
                                            kind: 'outcome',
                                            outcome: this.clientErrorOutcome(
                                                cause,
                                                [row.password, row.username]
                                            ),
                                        }
                                    }
                                }
                            )
                            if (phaseOne.kind === 'outcome') {
                                return phaseOne.outcome
                            }
                            const base = {
                                resolvedDigest: phaseOne.digest,
                                mediaType: phaseOne.mediaType,
                                schemaMediaType: phaseOne.schemaMediaType,
                                referrersChecked: phaseOne.referrers.supported,
                                hasReferrers:
                                    phaseOne.referrers.referrers.length > 0,
                            } satisfies Partial<MutationOutcome>
                            if (!phaseOne.shared.checked) {
                                return {
                                    ...base,
                                    status: 'refused',
                                    refusalCode: 'tag_scan_incomplete',
                                    dependency: 'registry-upstream',
                                    detail: `Could not verify whether other tags share digest ${phaseOne.digest} after scanning ${String(phaseOne.shared.scanned)} tags. Manual path: check tags in the registry console or delete by digest there after confirming.`,
                                }
                            }
                            if (phaseOne.shared.tags.length > 0) {
                                const sharedPolicy =
                                    yield* this.protectedPolicyOutcome(
                                        principal.organizationId,
                                        row.id,
                                        repository.value,
                                        phaseOne.shared.tags,
                                        'delete'
                                    )
                                if (sharedPolicy !== null) {
                                    return { ...base, ...sharedPolicy }
                                }
                                if (input.acknowledgeSharedTags !== true) {
                                    return {
                                        ...base,
                                        status: 'refused',
                                        refusalCode: 'other_tags_share_digest',
                                        dependency: 'registry-tag-semantics',
                                        detail: `Deleting tag '${tag.value}' in '${repository.value}' deletes manifest ${phaseOne.digest}, which other tags also reference: ${phaseOne.shared.tags.join(', ')}. Manual path: delete the manifest in the registry console or pass acknowledgeSharedTags after confirming those tags may disappear.`,
                                    }
                                }
                            }
                            if (
                                base.hasReferrers &&
                                input.acknowledgeReferrers !== true
                            ) {
                                return {
                                    ...base,
                                    status: 'refused',
                                    refusalCode: 'referrers_present',
                                    dependency: 'oci-referrers',
                                    detail: `OCI referrers (${phaseOne.referrers.referrers
                                        .slice(0, 5)
                                        .map((entry) => entry.digest)
                                        .join(
                                            ', '
                                        )}) reference ${repository.value}@${phaseOne.digest}; refusing to delete tag '${tag.value}'. Manual path: remove the referrers or pass acknowledgeReferrers after confirming they may be orphaned; referrers are never silently deleted.`,
                                }
                            }
                            const deleteOutcome = yield* Effect.promise(
                                async (): Promise<MutationOutcome> => {
                                    try {
                                        await client.deleteManifestByDigest(
                                            repository.value,
                                            phaseOne.digest
                                        )
                                        const notes: string[] = []
                                        if (phaseOne.shared.tags.length > 0) {
                                            notes.push(
                                                `Acknowledged shared tags: ${phaseOne.shared.tags.join(', ')}.`
                                            )
                                        }
                                        if (base.hasReferrers) {
                                            notes.push(
                                                'Acknowledged OCI referrers; referrers themselves were not deleted.'
                                            )
                                        }
                                        if (!phaseOne.referrers.supported) {
                                            notes.push(
                                                'The registry does not expose the OCI referrers API; referrers were not checked.'
                                            )
                                        }
                                        return {
                                            ...base,
                                            status: 'succeeded',
                                            detail:
                                                notes.length === 0
                                                    ? null
                                                    : notes.join(' '),
                                        }
                                    } catch (cause) {
                                        return this.outcomeFlags(
                                            this.clientErrorOutcome(cause, [
                                                row.password,
                                                row.username,
                                            ]),
                                            {
                                                referrersChecked:
                                                    base.referrersChecked,
                                                hasReferrers: base.hasReferrers,
                                            }
                                        )
                                    }
                                }
                            )
                            return {
                                ...deleteOutcome,
                                resolvedDigest:
                                    deleteOutcome.resolvedDigest ??
                                    phaseOne.digest,
                                mediaType:
                                    deleteOutcome.mediaType ??
                                    phaseOne.mediaType,
                                schemaMediaType:
                                    deleteOutcome.schemaMediaType ??
                                    phaseOne.schemaMediaType,
                            }
                        })
                )
            })
        }

        deleteManifest(
            input: RegistryMutationDeleteManifestInput
        ): ReturnType<RegistryMutationsServiceShape['deleteManifest']> {
            return Effect.gen({ self: this }, function* () {
                const principal = yield* this.principal()
                const digest = validateDigest(input.digest)
                if (!digest.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: digest.reason })
                    )
                }
                const row = yield* this.registryRow(input.registryId)
                const repository = validateRepository(
                    row.host,
                    input.repository
                )
                if (!repository.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: repository.reason })
                    )
                }
                const requestHash = hashRegistryMutationRequest({
                    action: 'delete_manifest',
                    registryId: row.id,
                    repository: repository.value,
                    digest: digest.value,
                    acknowledgeSharedTags: input.acknowledgeSharedTags ?? false,
                    acknowledgeReferrers: input.acknowledgeReferrers ?? false,
                })
                const seed: OperationSeed = {
                    registryId: row.id,
                    host: row.host,
                    repository: repository.value,
                    sourceReference: digest.value,
                    tag: null,
                    digest: digest.value,
                    action: 'delete_manifest',
                    targetHost: null,
                    targetRegistryId: null,
                    targetRepository: null,
                    targetTag: null,
                    targetReference: null,
                    idempotencyKey: input.idempotencyKey,
                    requestHash,
                }
                return yield* this.beginOperation(
                    seed,
                    [row.password, row.username],
                    (_operation) =>
                        Effect.gen({ self: this }, function* () {
                            const credential = credentialProblem(row)
                            if (credential !== null) return credential
                            const client = this.clientFor(row)
                            const phaseOne = yield* Effect.promise(
                                async (): Promise<
                                    | {
                                          readonly kind: 'outcome'
                                          readonly outcome: MutationOutcome
                                      }
                                    | {
                                          readonly kind: 'ready'
                                          readonly digest: string
                                          readonly mediaType: string | null
                                          readonly schemaMediaType:
                                              string | null
                                          readonly shared: {
                                              readonly checked: boolean
                                              readonly tags: string[]
                                              readonly scanned: number
                                          }
                                          readonly referrers: {
                                              readonly supported: boolean
                                              readonly referrers: readonly {
                                                  readonly digest: string
                                              }[]
                                          }
                                      }
                                > => {
                                    try {
                                        const manifest =
                                            await client.getManifest(
                                                repository.value,
                                                digest.value
                                            )
                                        const shared =
                                            await client.findTagsSharingDigest(
                                                repository.value,
                                                manifest.digest,
                                                null
                                            )
                                        const referrers =
                                            await client.getReferrers(
                                                repository.value,
                                                manifest.digest
                                            )
                                        return {
                                            kind: 'ready',
                                            digest: manifest.digest,
                                            mediaType: manifest.mediaType,
                                            schemaMediaType:
                                                manifest.schemaMediaType,
                                            shared,
                                            referrers,
                                        }
                                    } catch (cause) {
                                        return {
                                            kind: 'outcome',
                                            outcome: this.clientErrorOutcome(
                                                cause,
                                                [row.password, row.username]
                                            ),
                                        }
                                    }
                                }
                            )
                            if (phaseOne.kind === 'outcome') {
                                return phaseOne.outcome
                            }
                            const base = {
                                resolvedDigest: phaseOne.digest,
                                mediaType: phaseOne.mediaType,
                                schemaMediaType: phaseOne.schemaMediaType,
                                referrersChecked: phaseOne.referrers.supported,
                                hasReferrers:
                                    phaseOne.referrers.referrers.length > 0,
                            } satisfies Partial<MutationOutcome>
                            if (!phaseOne.shared.checked) {
                                return {
                                    ...base,
                                    status: 'refused',
                                    refusalCode: 'tag_scan_incomplete',
                                    dependency: 'registry-upstream',
                                    detail: `Could not verify which tags reference digest ${phaseOne.digest} after scanning ${String(phaseOne.shared.scanned)} tags. Manual path: check tags in the registry console before deleting the manifest.`,
                                }
                            }
                            if (phaseOne.shared.tags.length > 0) {
                                const policy =
                                    yield* this.protectedPolicyOutcome(
                                        principal.organizationId,
                                        row.id,
                                        repository.value,
                                        phaseOne.shared.tags,
                                        'delete'
                                    )
                                if (policy !== null) {
                                    return { ...base, ...policy }
                                }
                                if (input.acknowledgeSharedTags !== true) {
                                    return {
                                        ...base,
                                        status: 'refused',
                                        refusalCode: 'other_tags_share_digest',
                                        dependency: 'registry-tag-semantics',
                                        detail: `Digest ${phaseOne.digest} in '${repository.value}' is referenced by tags: ${phaseOne.shared.tags.join(', ')}. Manual path: pass acknowledgeSharedTags after confirming those tags may disappear, or remove them explicitly in the registry console.`,
                                    }
                                }
                            }
                            if (
                                base.hasReferrers &&
                                input.acknowledgeReferrers !== true
                            ) {
                                return {
                                    ...base,
                                    status: 'refused',
                                    refusalCode: 'referrers_present',
                                    dependency: 'oci-referrers',
                                    detail: `OCI referrers (${phaseOne.referrers.referrers
                                        .slice(0, 5)
                                        .map((entry) => entry.digest)
                                        .join(
                                            ', '
                                        )}) reference ${repository.value}@${phaseOne.digest}; refusing to delete the manifest. Manual path: remove the referrers or pass acknowledgeReferrers after confirming they may be orphaned; referrers are never silently deleted.`,
                                }
                            }
                            const deleteOutcome = yield* Effect.promise(
                                async (): Promise<MutationOutcome> => {
                                    try {
                                        await client.deleteManifestByDigest(
                                            repository.value,
                                            phaseOne.digest
                                        )
                                        const notes: string[] = []
                                        if (phaseOne.shared.tags.length > 0) {
                                            notes.push(
                                                `Acknowledged shared tags: ${phaseOne.shared.tags.join(', ')}.`
                                            )
                                        }
                                        if (base.hasReferrers) {
                                            notes.push(
                                                'Acknowledged OCI referrers; referrers themselves were not deleted.'
                                            )
                                        }
                                        if (!phaseOne.referrers.supported) {
                                            notes.push(
                                                'The registry does not expose the OCI referrers API; referrers were not checked.'
                                            )
                                        }
                                        return {
                                            ...base,
                                            status: 'succeeded',
                                            detail:
                                                notes.length === 0
                                                    ? null
                                                    : notes.join(' '),
                                        }
                                    } catch (cause) {
                                        return this.outcomeFlags(
                                            this.clientErrorOutcome(cause, [
                                                row.password,
                                                row.username,
                                            ]),
                                            {
                                                referrersChecked:
                                                    base.referrersChecked,
                                                hasReferrers: base.hasReferrers,
                                            }
                                        )
                                    }
                                }
                            )
                            return {
                                ...deleteOutcome,
                                resolvedDigest:
                                    deleteOutcome.resolvedDigest ??
                                    phaseOne.digest,
                                mediaType:
                                    deleteOutcome.mediaType ??
                                    phaseOne.mediaType,
                                schemaMediaType:
                                    deleteOutcome.schemaMediaType ??
                                    phaseOne.schemaMediaType,
                            }
                        })
                )
            })
        }

        retag(
            input: RegistryMutationRetagInput
        ): ReturnType<RegistryMutationsServiceShape['retag']> {
            return Effect.gen({ self: this }, function* () {
                const principal = yield* this.principal()
                const source = validateReference(input.sourceReference)
                if (!source.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: source.reason })
                    )
                }
                const targetTag = validateTag(input.targetTag)
                if (!targetTag.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: targetTag.reason })
                    )
                }
                const row = yield* this.registryRow(input.registryId)
                const repository = validateRepository(
                    row.host,
                    input.repository
                )
                if (!repository.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: repository.reason })
                    )
                }
                const sourceIsDigest = isDigestReference(source.value)
                const requestHash = hashRegistryMutationRequest({
                    action: 'retag',
                    registryId: row.id,
                    repository: repository.value,
                    sourceReference: source.value,
                    targetTag: targetTag.value,
                })
                const seed: OperationSeed = {
                    registryId: row.id,
                    host: row.host,
                    repository: repository.value,
                    sourceReference: source.value,
                    tag: sourceIsDigest ? null : source.value,
                    digest: sourceIsDigest ? source.value : null,
                    action: 'retag',
                    targetHost: row.host,
                    targetRegistryId: row.id,
                    targetRepository: repository.value,
                    targetTag: targetTag.value,
                    targetReference: targetTag.value,
                    idempotencyKey: input.idempotencyKey,
                    requestHash,
                }
                return yield* this.beginOperation(
                    seed,
                    [row.password, row.username],
                    (_operation) =>
                        Effect.gen({ self: this }, function* () {
                            const policy = yield* this.protectedPolicyOutcome(
                                principal.organizationId,
                                row.id,
                                repository.value,
                                [targetTag.value],
                                'overwrite'
                            )
                            if (policy !== null) return policy
                            const credential = credentialProblem(row)
                            if (credential !== null) return credential
                            const client = this.clientFor(row)
                            return yield* Effect.promise(
                                async (): Promise<MutationOutcome> => {
                                    try {
                                        const manifest =
                                            await client.getManifest(
                                                repository.value,
                                                source.value
                                            )
                                        const refs = extractManifestReferences(
                                            manifest.document
                                        )
                                        if (!refs.ok) {
                                            return {
                                                status: 'refused',
                                                refusalCode: 'invalid_manifest',
                                                dependency: 'registry-upstream',
                                                resolvedDigest: manifest.digest,
                                                mediaType: manifest.mediaType,
                                                schemaMediaType:
                                                    manifest.schemaMediaType,
                                                detail: refs.reason,
                                            }
                                        }
                                        await client.putManifest({
                                            repository: repository.value,
                                            tag: targetTag.value,
                                            bytes: manifest.bytes,
                                            contentType: manifest.contentType,
                                            expectedDigest: manifest.digest,
                                        })
                                        return {
                                            status: 'succeeded',
                                            resolvedDigest: manifest.digest,
                                            mediaType: manifest.mediaType,
                                            schemaMediaType:
                                                manifest.schemaMediaType,
                                        }
                                    } catch (cause) {
                                        return this.clientErrorOutcome(cause, [
                                            row.password,
                                            row.username,
                                        ])
                                    }
                                }
                            )
                        })
                )
            })
        }

        copy(
            input: RegistryMutationCopyInput
        ): ReturnType<RegistryMutationsServiceShape['copy']> {
            return Effect.gen({ self: this }, function* () {
                const principal = yield* this.principal()
                const source = validateReference(input.sourceReference)
                if (!source.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: source.reason })
                    )
                }
                const targetTag = validateTag(input.targetTag)
                if (!targetTag.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: targetTag.reason })
                    )
                }
                const sourceRow = yield* this.registryRow(
                    input.sourceRegistryId
                )
                const targetRow =
                    input.targetRegistryId === input.sourceRegistryId
                        ? sourceRow
                        : yield* this.registryRow(input.targetRegistryId)
                const sourceRepository = validateRepository(
                    sourceRow.host,
                    input.sourceRepository
                )
                if (!sourceRepository.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: sourceRepository.reason })
                    )
                }
                const targetRepository = validateRepository(
                    targetRow.host,
                    input.targetRepository
                )
                if (!targetRepository.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: targetRepository.reason })
                    )
                }
                const sourceIsDigest = isDigestReference(source.value)
                const requestHash = hashRegistryMutationRequest({
                    action: 'copy',
                    sourceRegistryId: sourceRow.id,
                    sourceRepository: sourceRepository.value,
                    sourceReference: source.value,
                    targetRegistryId: targetRow.id,
                    targetRepository: targetRepository.value,
                    targetTag: targetTag.value,
                })
                const seed: OperationSeed = {
                    registryId: sourceRow.id,
                    host: sourceRow.host,
                    repository: sourceRepository.value,
                    sourceReference: source.value,
                    tag: sourceIsDigest ? null : source.value,
                    digest: sourceIsDigest ? source.value : null,
                    action: 'copy',
                    targetHost: targetRow.host,
                    targetRegistryId: targetRow.id,
                    targetRepository: targetRepository.value,
                    targetTag: targetTag.value,
                    targetReference: targetTag.value,
                    idempotencyKey: input.idempotencyKey,
                    requestHash,
                }
                return yield* this.beginOperation(
                    seed,
                    [
                        sourceRow.password,
                        sourceRow.username,
                        targetRow.password,
                        targetRow.username,
                    ],
                    (_operation) =>
                        Effect.gen({ self: this }, function* () {
                            const policy = yield* this.protectedPolicyOutcome(
                                principal.organizationId,
                                targetRow.id,
                                targetRepository.value,
                                [targetTag.value],
                                'overwrite'
                            )
                            if (policy !== null) return policy
                            const sourceCredential =
                                credentialProblem(sourceRow)
                            if (sourceCredential !== null) {
                                return {
                                    ...sourceCredential,
                                    detail: `Source registry '${sourceRow.host}': ${sourceCredential.detail ?? ''}`,
                                }
                            }
                            const targetCredential =
                                credentialProblem(targetRow)
                            if (targetCredential !== null) {
                                return {
                                    ...targetCredential,
                                    detail: `Target registry '${targetRow.host}': ${targetCredential.detail ?? ''}`,
                                }
                            }
                            const sourceClient = this.clientFor(sourceRow)
                            const targetClient = this.clientFor(targetRow)
                            return yield* Effect.promise(
                                async (): Promise<MutationOutcome> => {
                                    try {
                                        const manifest =
                                            await sourceClient.getManifest(
                                                sourceRepository.value,
                                                source.value
                                            )
                                        const refs = extractManifestReferences(
                                            manifest.document
                                        )
                                        if (!refs.ok) {
                                            return {
                                                status: 'refused',
                                                refusalCode: 'invalid_manifest',
                                                dependency: 'registry-upstream',
                                                resolvedDigest: manifest.digest,
                                                mediaType: manifest.mediaType,
                                                schemaMediaType:
                                                    manifest.schemaMediaType,
                                                detail: refs.reason,
                                            }
                                        }
                                        const sameRepository =
                                            sourceRow.id === targetRow.id &&
                                            sourceRepository.value ===
                                                targetRepository.value
                                        if (!sameRepository) {
                                            if (
                                                refs.value.childManifests
                                                    .length > 0
                                            ) {
                                                const missing: string[] = []
                                                for (const child of refs.value
                                                    .childManifests) {
                                                    const exists =
                                                        await targetClient.manifestExists(
                                                            targetRepository.value,
                                                            child
                                                        )
                                                    if (!exists)
                                                        missing.push(child)
                                                }
                                                if (missing.length > 0) {
                                                    return {
                                                        status: 'refused',
                                                        refusalCode:
                                                            'missing_manifests',
                                                        dependency:
                                                            'registry-manifests',
                                                        resolvedDigest:
                                                            manifest.digest,
                                                        mediaType:
                                                            manifest.mediaType,
                                                        schemaMediaType:
                                                            manifest.schemaMediaType,
                                                        detail: `OCI index/manifest list references child manifests missing from target repository '${targetRepository.value}': ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ` (+${String(missing.length - 10)} more)` : ''}. Manual path: copy each child manifest/blob to the target first, use the registry's server-side copy, or copy within the same repository.`,
                                                    }
                                                }
                                            } else {
                                                const missing: string[] = []
                                                for (const blob of refs.value
                                                    .blobs) {
                                                    const exists =
                                                        await targetClient.blobExists(
                                                            targetRepository.value,
                                                            blob
                                                        )
                                                    if (!exists)
                                                        missing.push(blob)
                                                }
                                                if (missing.length > 0) {
                                                    return {
                                                        status: 'refused',
                                                        refusalCode:
                                                            'missing_blobs',
                                                        dependency:
                                                            'registry-blobs',
                                                        resolvedDigest:
                                                            manifest.digest,
                                                        mediaType:
                                                            manifest.mediaType,
                                                        schemaMediaType:
                                                            manifest.schemaMediaType,
                                                        detail: `Manifest references blobs missing from target repository '${targetRepository.value}': ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ` (+${String(missing.length - 10)} more)` : ''}. Manual path: push/copy the source image blobs to the target first, use the registry's server-side copy, or copy within the same repository.`,
                                                    }
                                                }
                                            }
                                        }
                                        await targetClient.putManifest({
                                            repository: targetRepository.value,
                                            tag: targetTag.value,
                                            bytes: manifest.bytes,
                                            contentType: manifest.contentType,
                                            expectedDigest: manifest.digest,
                                        })
                                        return {
                                            status: 'succeeded',
                                            resolvedDigest: manifest.digest,
                                            mediaType: manifest.mediaType,
                                            schemaMediaType:
                                                manifest.schemaMediaType,
                                        }
                                    } catch (cause) {
                                        return this.clientErrorOutcome(cause, [
                                            sourceRow.password,
                                            sourceRow.username,
                                            targetRow.password,
                                            targetRow.username,
                                        ])
                                    }
                                }
                            )
                        })
                )
            })
        }

        listOperations(input: {
            readonly registryId?: string | undefined
            readonly repository?: string | undefined
            readonly status?:
                | 'pending'
                | 'succeeded'
                | 'failed'
                | 'refused'
                | 'partial'
                | undefined
            readonly action?:
                'delete_tag' | 'delete_manifest' | 'retag' | 'copy' | undefined
            readonly limit?: number | undefined
        }): ReturnType<RegistryMutationsServiceShape['listOperations']> {
            return Effect.gen({ self: this }, function* () {
                const principal = yield* this.principal()
                const store = yield* RegistryMutationStore
                const limit = clampLimit(input.limit, 50, 100)
                const repository = input.repository?.trim()
                const operations = yield* store.listOperations({
                    organizationId: principal.organizationId,
                    registryId: input.registryId,
                    repository:
                        repository === undefined || repository === ''
                            ? undefined
                            : repository,
                    status: input.status,
                    action: input.action,
                    limit,
                })
                return {
                    operations: operations.map(toOperationView),
                    limit,
                }
            })
        }

        getOperation(
            id: string
        ): ReturnType<RegistryMutationsServiceShape['getOperation']> {
            return Effect.gen({ self: this }, function* () {
                const principal = yield* this.principal()
                const store = yield* RegistryMutationStore
                const row = yield* store.findOperationById(
                    principal.organizationId,
                    id
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: `Registry mutation operation '${id}' was not found in this organization.`,
                        })
                    )
                }
                return toOperationView(row)
            })
        }

        listPolicies(input: {
            readonly registryId?: string | undefined
        }): ReturnType<RegistryMutationsServiceShape['listPolicies']> {
            return Effect.gen({ self: this }, function* () {
                const principal = yield* this.principal()
                const store = yield* RegistryMutationStore
                const policies = yield* store.listPolicies(
                    principal.organizationId,
                    input.registryId
                )
                return { policies: policies.map(toPolicyView) }
            })
        }

        createPolicy(input: {
            readonly registryId: string
            readonly repositoryPattern: string
            readonly protectedTags: readonly string[]
            readonly preventDelete?: boolean | undefined
            readonly preventOverwrite?: boolean | undefined
            readonly enabled?: boolean | undefined
        }): ReturnType<RegistryMutationsServiceShape['createPolicy']> {
            return Effect.gen({ self: this }, function* () {
                const principal = yield* this.principal()
                const pattern = validateRepositoryPattern(
                    input.repositoryPattern
                )
                if (!pattern.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: pattern.reason })
                    )
                }
                const protectedTags = validateProtectedTags(input.protectedTags)
                if (!protectedTags.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: protectedTags.reason })
                    )
                }
                yield* this.registryRow(input.registryId)
                const store = yield* RegistryMutationStore
                const existing = yield* store.findPolicyByUnique(
                    principal.organizationId,
                    input.registryId,
                    pattern.value
                )
                if (existing !== null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `A tag protection policy for repository pattern '${pattern.value}' already exists on this registry. Update that policy instead.`,
                        })
                    )
                }
                const created = yield* store
                    .createPolicy({
                        organizationId: principal.organizationId,
                        registryId: input.registryId,
                        repositoryPattern: pattern.value,
                        protectedTags: protectedTags.value,
                        preventDelete: input.preventDelete ?? true,
                        preventOverwrite: input.preventOverwrite ?? true,
                        enabled: input.enabled ?? true,
                        createdBy: principal.actorId,
                        updatedBy: principal.actorId,
                    })
                    .pipe(
                        Effect.catchIf(
                            (error) =>
                                describeFailure(error).includes(
                                    'registry_tag_policies_org_registry_pattern_uidx'
                                ),
                            () =>
                                Effect.fail(
                                    new FleetConflict({
                                        reason: `A tag protection policy for repository pattern '${pattern.value}' already exists on this registry.`,
                                    })
                                )
                        )
                    )
                return toPolicyView(created)
            })
        }

        updatePolicy(
            id: string,
            input: {
                readonly repositoryPattern?: string | undefined
                readonly protectedTags?: readonly string[] | undefined
                readonly preventDelete?: boolean | undefined
                readonly preventOverwrite?: boolean | undefined
                readonly enabled?: boolean | undefined
            }
        ): ReturnType<RegistryMutationsServiceShape['updatePolicy']> {
            return Effect.gen({ self: this }, function* () {
                const principal = yield* this.principal()
                const store = yield* RegistryMutationStore
                const existing = yield* store.findPolicyById(
                    principal.organizationId,
                    id
                )
                if (existing === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: `Registry tag policy '${id}' was not found in this organization.`,
                        })
                    )
                }
                const pattern =
                    input.repositoryPattern === undefined
                        ? null
                        : validateRepositoryPattern(input.repositoryPattern)
                if (pattern !== null && !pattern.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: pattern.reason })
                    )
                }
                if (
                    pattern?.ok === true &&
                    pattern.value !== existing.repositoryPattern
                ) {
                    const clash = yield* store.findPolicyByUnique(
                        principal.organizationId,
                        existing.registryId,
                        pattern.value
                    )
                    if (clash !== null && clash.id !== id) {
                        return yield* Effect.fail(
                            new FleetConflict({
                                reason: `A tag protection policy for repository pattern '${pattern.value}' already exists on this registry.`,
                            })
                        )
                    }
                }
                const protectedTags =
                    input.protectedTags === undefined
                        ? null
                        : validateProtectedTags(input.protectedTags)
                if (protectedTags !== null && !protectedTags.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: protectedTags.reason })
                    )
                }
                const updated = yield* store.updatePolicy(
                    principal.organizationId,
                    id,
                    {
                        ...(pattern?.ok === true
                            ? { repositoryPattern: pattern.value }
                            : {}),
                        ...(protectedTags?.ok === true
                            ? { protectedTags: protectedTags.value }
                            : {}),
                        ...(input.preventDelete === undefined
                            ? {}
                            : { preventDelete: input.preventDelete }),
                        ...(input.preventOverwrite === undefined
                            ? {}
                            : { preventOverwrite: input.preventOverwrite }),
                        ...(input.enabled === undefined
                            ? {}
                            : { enabled: input.enabled }),
                        updatedBy: principal.actorId,
                        updatedAt: new Date(),
                    }
                )
                if (updated === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: `Registry tag policy '${id}' was not found in this organization.`,
                        })
                    )
                }
                return toPolicyView(updated)
            })
        }

        deletePolicy(
            id: string
        ): ReturnType<RegistryMutationsServiceShape['deletePolicy']> {
            return Effect.gen({ self: this }, function* () {
                const principal = yield* this.principal()
                const store = yield* RegistryMutationStore
                const deleted = yield* store.deletePolicy(
                    principal.organizationId,
                    id
                )
                if (deleted === 0) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: `Registry tag policy '${id}' was not found in this organization.`,
                        })
                    )
                }
                return { success: true }
            })
        }
    }
}
