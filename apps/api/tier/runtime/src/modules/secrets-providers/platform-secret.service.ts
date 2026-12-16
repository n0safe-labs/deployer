import { Context, Effect } from 'effect'

import type {
    PlatformSecretCreate,
    PlatformSecretHistory,
    PlatformSecretKind,
    PlatformSecretList,
    PlatformSecretListQuery,
    PlatformSecretReveal,
    PlatformSecretRotate,
    PlatformSecretUpdate,
    PlatformSecretView,
} from '@deployer/runtime-contracts/modules/secrets-providers'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../core/runtime.errors'

import {
    parsePlatformSecretCreate,
    parsePlatformSecretRotate,
    parsePlatformSecretUpdate,
    platformSecretProblem,
    platformSecretScopeProblem,
    platformSecretValueProblem,
    platformSecretVersionView,
    platformSecretView,
} from './platform-secret.model'
import {
    PlatformSecretStore,
    type PlatformSecretStoreDb,
} from './platform-secret.store'

const bytesOf = (value: string): number =>
    new TextEncoder().encode(value).length

export type PlatformSecretServiceShape = {
    readonly list: (
        query: PlatformSecretListQuery
    ) => Effect.Effect<
        PlatformSecretList,
        RuntimeConflict,
        PlatformSecretStore | PlatformSecretStoreDb
    >
    readonly get: (
        id: string
    ) => Effect.Effect<
        PlatformSecretView,
        RuntimeNotFound | RuntimeConflict,
        PlatformSecretStore | PlatformSecretStoreDb
    >
    readonly create: (
        input: PlatformSecretCreate,
        actorId: string | null
    ) => Effect.Effect<
        PlatformSecretView,
        RuntimeInvalid | RuntimeConflict,
        PlatformSecretStore | PlatformSecretStoreDb
    >
    readonly update: (
        id: string,
        input: PlatformSecretUpdate,
        actorId: string | null
    ) => Effect.Effect<
        PlatformSecretView,
        RuntimeInvalid | RuntimeNotFound | RuntimeConflict,
        PlatformSecretStore | PlatformSecretStoreDb
    >
    readonly rotate: (
        id: string,
        input: PlatformSecretRotate,
        actorId: string | null
    ) => Effect.Effect<
        PlatformSecretView,
        RuntimeInvalid | RuntimeNotFound | RuntimeConflict,
        PlatformSecretStore | PlatformSecretStoreDb
    >
    readonly reveal: (
        id: string,
        actorId: string | null,
        now: Date
    ) => Effect.Effect<
        PlatformSecretReveal,
        RuntimeNotFound | RuntimeConflict,
        PlatformSecretStore | PlatformSecretStoreDb
    >
    readonly history: (
        id: string
    ) => Effect.Effect<
        PlatformSecretHistory,
        RuntimeNotFound | RuntimeConflict,
        PlatformSecretStore | PlatformSecretStoreDb
    >
    readonly remove: (
        id: string,
        actorId: string | null
    ) => Effect.Effect<
        { readonly deleted: true },
        RuntimeNotFound | RuntimeConflict,
        PlatformSecretStore | PlatformSecretStoreDb
    >
}

const parse = <A>(parseInput: () => A): Effect.Effect<A, RuntimeInvalid> =>
    Effect.try({ try: parseInput, catch: (cause) => cause }).pipe(
        Effect.mapError(
            (cause) =>
                new RuntimeInvalid({
                    reason: platformSecretProblem(cause),
                })
        )
    )

/**
 * G09 platform named-secret store.
 *
 * Every operation is scoped to the active organization (ALS tenant context);
 * project/environment narrowing is an additional filter, never a way around the
 * tenant. Reads return metadata only — the single reveal path selects the
 * sealed column through the codec, writes an audit row, and hands the value to
 * the caller; nothing here logs or caches it.
 */
export class PlatformSecretService extends Context.Service<
    PlatformSecretService,
    PlatformSecretServiceShape
>()('runtime/PlatformSecretService') {
    static readonly live = class PlatformSecretServiceImpl implements PlatformSecretServiceShape {
        list(
            query: PlatformSecretListQuery
        ): ReturnType<PlatformSecretServiceShape['list']> {
            return Effect.gen(function* () {
                const store = yield* PlatformSecretStore
                const page = yield* store.list({
                    organizationId: currentOrganizationId(),
                    projectId: query.projectId,
                    environmentId: query.environmentId,
                    kind: query.kind,
                    limit: query.limit,
                    offset: query.offset,
                })
                return {
                    secrets: page.data.map(platformSecretView),
                    total: page.total,
                }
            })
        }

        get(id: string): ReturnType<PlatformSecretServiceShape['get']> {
            return Effect.gen(function* () {
                const store = yield* PlatformSecretStore
                const record = yield* store.findById(
                    id,
                    currentOrganizationId()
                )
                if (record === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Platform secret "${id}" was not found`,
                        })
                    )
                }
                return platformSecretView(record)
            })
        }

        create(
            input: PlatformSecretCreate,
            actorId: string | null
        ): ReturnType<PlatformSecretServiceShape['create']> {
            return Effect.gen(function* () {
                const store = yield* PlatformSecretStore
                const body = yield* parse(() =>
                    parsePlatformSecretCreate(input)
                )
                const valueProblem = platformSecretValueProblem(
                    body.kind,
                    body.value
                )
                if (valueProblem !== null) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({ reason: valueProblem })
                    )
                }
                const projectId = body.projectId ?? null
                const environmentId = body.environmentId ?? null
                const scopeProblem = platformSecretScopeProblem({
                    projectId,
                    environmentId,
                })
                if (scopeProblem !== null) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({ reason: scopeProblem })
                    )
                }
                const organizationId = currentOrganizationId()
                const existing = yield* store.findByScopeKey({
                    organizationId,
                    projectId,
                    environmentId,
                    key: body.key,
                })
                if (existing !== null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `A platform secret named "${body.key}" already exists in this scope`,
                        })
                    )
                }
                const record = yield* store.create({
                    organizationId,
                    projectId,
                    environmentId,
                    key: body.key,
                    kind: body.kind,
                    description: body.description ?? null,
                    metadata: {},
                    value: body.value,
                    sizeBytes: bytesOf(body.value),
                    actorId,
                })
                return platformSecretView(record)
            })
        }

        update(
            id: string,
            input: PlatformSecretUpdate,
            actorId: string | null
        ): ReturnType<PlatformSecretServiceShape['update']> {
            return Effect.gen(function* () {
                const store = yield* PlatformSecretStore
                const body = yield* parse(() =>
                    parsePlatformSecretUpdate(input)
                )
                if (
                    body.value === undefined &&
                    body.description === undefined
                ) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'Provide a value or description to update',
                        })
                    )
                }
                const organizationId = currentOrganizationId()
                const current = yield* store.findById(id, organizationId)
                if (current === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Platform secret "${id}" was not found`,
                        })
                    )
                }
                if (body.value !== undefined) {
                    const valueProblem = platformSecretValueProblem(
                        current.kind,
                        body.value
                    )
                    if (valueProblem !== null) {
                        return yield* Effect.fail(
                            new RuntimeInvalid({ reason: valueProblem })
                        )
                    }
                    const written = yield* store.addVersion({
                        organizationId,
                        secretId: id,
                        value: body.value,
                        sizeBytes: bytesOf(body.value),
                        origin: 'update',
                        actorId,
                        description: body.description,
                    })
                    return platformSecretView(written.record)
                }
                const updated = yield* store.updateDescription({
                    id,
                    organizationId,
                    description: body.description ?? null,
                    actorId,
                })
                if (updated === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Platform secret "${id}" was not found`,
                        })
                    )
                }
                return platformSecretView(updated)
            })
        }

        rotate(
            id: string,
            input: PlatformSecretRotate,
            actorId: string | null
        ): ReturnType<PlatformSecretServiceShape['rotate']> {
            return Effect.gen(function* () {
                const store = yield* PlatformSecretStore
                const body = yield* parse(() =>
                    parsePlatformSecretRotate(input)
                )
                const organizationId = currentOrganizationId()
                const current = yield* store.findById(id, organizationId)
                if (current === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Platform secret "${id}" was not found`,
                        })
                    )
                }
                const valueProblem = platformSecretValueProblem(
                    current.kind,
                    body.value
                )
                if (valueProblem !== null) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({ reason: valueProblem })
                    )
                }
                const written = yield* store.addVersion({
                    organizationId,
                    secretId: id,
                    value: body.value,
                    sizeBytes: bytesOf(body.value),
                    origin: 'rotate',
                    actorId,
                })
                return platformSecretView(written.record)
            })
        }

        reveal(
            id: string,
            actorId: string | null,
            now: Date
        ): ReturnType<PlatformSecretServiceShape['reveal']> {
            return Effect.gen(function* () {
                const store = yield* PlatformSecretStore
                const revealed = yield* store.reveal({
                    id,
                    organizationId: currentOrganizationId(),
                    actorId,
                    now,
                })
                if (revealed === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Platform secret "${id}" was not found`,
                        })
                    )
                }
                return {
                    id: revealed.record.id,
                    key: revealed.record.key,
                    kind: revealed.record.kind,
                    version: revealed.version.version,
                    value: revealed.value,
                    revealedAt: revealed.revealedAt.toISOString(),
                }
            })
        }

        history(id: string): ReturnType<PlatformSecretServiceShape['history']> {
            return Effect.gen(function* () {
                const store = yield* PlatformSecretStore
                const versions = yield* store.listVersions(
                    id,
                    currentOrganizationId()
                )
                if (versions === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Platform secret "${id}" was not found`,
                        })
                    )
                }
                return {
                    secretId: id,
                    versions: versions.map(platformSecretVersionView),
                }
            })
        }

        remove(
            id: string,
            actorId: string | null
        ): ReturnType<PlatformSecretServiceShape['remove']> {
            return Effect.gen(function* () {
                const store = yield* PlatformSecretStore
                const removed = yield* store.remove({
                    id,
                    organizationId: currentOrganizationId(),
                    actorId,
                })
                if (!removed) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Platform secret "${id}" was not found`,
                        })
                    )
                }
                return { deleted: true as const }
            })
        }
    }
}

export type { PlatformSecretKind }
