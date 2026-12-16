/**
 * F05 — preview-scoped secret and dependency bindings.
 *
 * Secret bindings are one of: a literal (sealed in the existing encrypted
 * column), an environment-variable reference that must actually exist for the
 * service/environment, or a platform secret — the platform secret store is not
 * available to preview-scoped bindings, so that source is refused with the
 * dependency it lacks. Views never carry the secret value, only `hasValue`.
 *
 * Dependency bindings are validated against the resolved preview policy: a
 * read-only policy only allows shared/external dependencies, a production
 * baseline refuses read-write bindings, external bindings need an http(s) URL,
 * and seeding is only legal on isolated/ephemeral dependencies.
 */
import { and, asc, eq, isNull, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    previewPolicyProblems,
    type PreviewPolicy,
} from '@deployer/runtime-contracts'
import {
    previewDependencyBindings,
    previewProtectionBindings,
    previewSecretBindings,
    type PreviewDependencyBindingMode,
    type PreviewDependencyBindingRow,
    type PreviewDependencyBindingSeed,
    type PreviewProtectionBindingMode,
    type PreviewProtectionBindingRow,
    type PreviewProtectionTokenStatus,
    type PreviewSecretBindingClassification,
    type PreviewSecretBindingRow,
    type PreviewSecretSource,
} from '@deployer/schema/global/platform/preview-environment'
import { services } from '@deployer/schema/global/project/deployment'
import { environmentVariables } from '@deployer/schema/global/project/environment'
import { middlewareDefinitions } from '@deployer/schema/global/traefik/ingress'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '@/core/database/fleet-db'
import { FleetInvalid, FleetNotFound } from '@/core/fleet.errors'

import { PreviewPolicyResolver } from './preview-policy.service'
import {
    findServiceForProtectionBinding,
    generatePreviewProtectionTokenHash,
    hashPreviewProtectionToken,
    middlewareDefinitionBelongsToService,
    validatePreviewProtectionMiddleware,
} from './preview-protection.adapter'

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const ENV_KEY_PROBLEM =
    'must match ^[A-Za-z_][A-Za-z0-9_]*$ and be at most 128 characters'

function nonEmpty(value: string | undefined): string | undefined {
    if (value === undefined) return undefined
    if (value === '') return undefined
    return value
}

export const PLATFORM_SECRET_UNAVAILABLE_REASON =
    'platform secret store (PlatformSecret) is not available for preview-scoped bindings; use a literal or environment-variable binding'

export type PreviewSecretBindingInput = {
    readonly serviceId: string
    readonly key: string
    readonly source: PreviewSecretSource
    readonly value?: string
    readonly secretRef?: string
    readonly required?: boolean
    readonly classification?: PreviewSecretBindingClassification
    readonly inheritFromBaseline?: boolean
}

export type PreviewProtectionBindingInput = {
    readonly serviceId: string
    readonly mode: PreviewProtectionBindingMode
    readonly authProviderRef?: string
    readonly middlewareDefinitionId: string
    readonly routerName?: string
    readonly token?: string
    readonly tokenStatus?: PreviewProtectionTokenStatus
    readonly enabled?: boolean
}

export type PreviewDependencyBindingInput = {
    readonly serviceId: string
    readonly dependencyKey: string
    readonly dependencyServiceId?: string
    readonly mode: PreviewDependencyBindingMode
    readonly seed?: PreviewDependencyBindingSeed
    readonly externalUrl?: string
    readonly linkConfig?: Record<string, string>
}

export type PreviewSecretBindingView = {
    id: string
    serviceId: string
    projectId: string
    key: string
    source: PreviewSecretSource
    secretRef: string | null
    hasValue: boolean
    required: boolean
    classification: PreviewSecretBindingClassification
    inheritFromBaseline: boolean
    createdBy: string
    updatedBy: string | null
    createdAt: string
    updatedAt: string
}

/** Protection binding view: metadata only, never a token or token hash. */
export type PreviewProtectionBindingView = {
    id: string
    serviceId: string
    projectId: string
    mode: PreviewProtectionBindingMode
    authProviderRef: string | null
    middlewareDefinitionId: string | null
    middlewareName: string
    routerName: string
    tokenConfigured: boolean
    tokenStatus: PreviewProtectionTokenStatus
    enabled: boolean
    createdBy: string
    updatedBy: string | null
    createdAt: string
    updatedAt: string
}

export type PreviewDependencyBindingView = {
    id: string
    serviceId: string
    projectId: string
    dependencyKey: string
    dependencyServiceId: string | null
    mode: PreviewDependencyBindingMode
    seed: PreviewDependencyBindingSeed
    externalUrl: string | null
    linkConfig: Record<string, string>
    createdBy: string
    updatedBy: string | null
    createdAt: string
    updatedAt: string
}

export type PreviewBindingRemoved = {
    id: string
    removed: boolean
    alreadyGone: boolean
}

/** The row-to-view projection: never carries a secret value. */
export function toPreviewSecretBindingView(
    row: PreviewSecretBindingRow
): PreviewSecretBindingView {
    return {
        id: row.id,
        serviceId: row.serviceId,
        projectId: row.projectId,
        key: row.key,
        source: row.source,
        secretRef: row.secretRef,
        hasValue:
            row.source === 'literal'
                ? row.value !== null
                : row.secretRef !== null,
        required: row.required,
        classification: row.classification,
        inheritFromBaseline: row.inheritFromBaseline,
        createdBy: row.createdBy,
        updatedBy: row.updatedBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

export function toPreviewProtectionBindingView(
    row: PreviewProtectionBindingRow
): PreviewProtectionBindingView {
    return {
        id: row.id,
        serviceId: row.serviceId,
        projectId: row.projectId,
        mode: row.mode,
        authProviderRef: row.authProviderRef,
        middlewareDefinitionId: row.middlewareDefinitionId,
        middlewareName: row.middlewareName,
        routerName: row.routerName,
        tokenConfigured: row.tokenHash !== null && row.tokenHash.length > 0,
        tokenStatus: row.tokenStatus,
        enabled: row.enabled,
        createdBy: row.createdBy,
        updatedBy: row.updatedBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

export function toPreviewDependencyBindingView(
    row: PreviewDependencyBindingRow
): PreviewDependencyBindingView {
    return {
        id: row.id,
        serviceId: row.serviceId,
        projectId: row.projectId,
        dependencyKey: row.dependencyKey,
        dependencyServiceId: row.dependencyServiceId,
        mode: row.mode,
        seed: row.seed,
        externalUrl: row.externalUrl,
        linkConfig: row.linkConfig,
        createdBy: row.createdBy,
        updatedBy: row.updatedBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

export type SecretBindingValidationInput = {
    readonly key: string
    readonly source: PreviewSecretSource
    readonly value?: string
    readonly secretRef?: string
    /** True when an existing literal row already has a stored value to keep. */
    readonly existingLiteralValue?: boolean
    readonly classification?: PreviewSecretBindingClassification
    readonly inheritFromBaseline?: boolean
}

const SECRET_CLASSIFICATIONS = new Set<PreviewSecretBindingClassification>([
    'secret',
    'non-secret',
    'sealed',
])

/** Every input problem for a secret binding; empty means accepted. */
export function secretBindingProblems(
    input: SecretBindingValidationInput
): string[] {
    const problems: string[] = []
    if (input.key.length > 128 || !ENV_KEY_PATTERN.test(input.key)) {
        problems.push(`secret binding key ${ENV_KEY_PROBLEM}`)
    }
    if (
        input.classification !== undefined &&
        !SECRET_CLASSIFICATIONS.has(input.classification)
    ) {
        problems.push(
            'secret binding classification must be one of secret, non-secret, sealed'
        )
    }
    if (
        input.inheritFromBaseline !== undefined &&
        typeof input.inheritFromBaseline !== 'boolean'
    ) {
        problems.push('secret binding inheritFromBaseline must be a boolean')
    }
    switch (input.source) {
        case 'literal': {
            if (
                input.value === undefined &&
                input.existingLiteralValue !== true
            ) {
                problems.push('literal secret binding requires a value')
            }
            if (
                input.value !== undefined &&
                (input.value.length === 0 || input.value.length > 20_000)
            ) {
                problems.push(
                    'literal secret binding value must be 1..20000 characters'
                )
            }
            break
        }
        case 'environment-variable': {
            if (input.secretRef === undefined || input.secretRef.length === 0) {
                problems.push(
                    'environment-variable secret binding requires a secretRef naming an environment variable'
                )
            } else if (input.secretRef.length > 500) {
                problems.push('secretRef must be at most 500 characters')
            }
            break
        }
        case 'platform-secret': {
            if (input.secretRef === undefined || input.secretRef.length === 0) {
                problems.push(
                    'platform-secret secret binding requires a secretRef'
                )
            } else {
                problems.push(PLATFORM_SECRET_UNAVAILABLE_REASON)
            }
            break
        }
    }
    return problems
}

export type DependencyBindingValidationInput = {
    readonly dependencyKey: string
    readonly mode: PreviewDependencyBindingMode
    readonly seed?: PreviewDependencyBindingSeed
    readonly externalUrl?: string
    readonly linkConfig?: Record<string, string>
}

export type PreviewDependencyPolicyFacts = Pick<
    PreviewPolicy,
    'baseline' | 'dependencies'
>

function isHttpUrl(value: string): boolean {
    try {
        const url = new URL(value)
        return url.protocol === 'https:' || url.protocol === 'http:'
    } catch {
        return false
    }
}

/** Every input/policy problem for a dependency binding; empty means accepted. */
export function dependencyBindingProblems(
    input: DependencyBindingValidationInput,
    policy: PreviewDependencyPolicyFacts
): string[] {
    const problems: string[] = []
    if (
        input.dependencyKey.trim().length === 0 ||
        input.dependencyKey.length > 200
    ) {
        problems.push('dependency binding key must be 1..200 characters')
    }
    if (
        policy.dependencies === 'read-only' &&
        input.mode !== 'shared' &&
        input.mode !== 'external'
    ) {
        problems.push(
            `preview policy for this service is 'read-only' and does not allow a '${input.mode}' dependency binding`
        )
    }
    if (
        policy.baseline === 'production' &&
        policy.dependencies === 'read-write'
    ) {
        problems.push(
            "preview policy for this service borrows from production and refuses a 'read-write' dependency binding"
        )
    }
    if (input.mode === 'external') {
        if (input.externalUrl === undefined || !isHttpUrl(input.externalUrl)) {
            problems.push('external dependency requires an http(s) externalUrl')
        }
    } else if (input.externalUrl !== undefined) {
        problems.push('externalUrl is only allowed for external dependencies')
    }
    const seed = input.seed ?? 'none'
    if (
        seed !== 'none' &&
        input.mode !== 'isolated' &&
        input.mode !== 'ephemeral'
    ) {
        problems.push(
            `seed '${seed}' requires an isolated or ephemeral dependency`
        )
    }
    for (const [key, value] of Object.entries(input.linkConfig ?? {})) {
        if (!ENV_KEY_PATTERN.test(key)) {
            problems.push(
                `linkConfig key '${key}' must match ^[A-Za-z_][A-Za-z0-9_]*$`
            )
        }
        if (
            typeof value !== 'string' ||
            value.length === 0 ||
            value.length > 4000
        ) {
            problems.push(
                `linkConfig value for '${key}' must be 1..4000 characters`
            )
        }
    }
    return problems
}

export type PreviewBindingServiceShape = {
    readonly listSecretBindings: (
        serviceId: string
    ) => Effect.Effect<
        { bindings: PreviewSecretBindingView[] },
        unknown,
        FleetDb | DatabasePort
    >
    readonly upsertSecretBinding: (
        input: PreviewSecretBindingInput,
        actorId: string
    ) => Effect.Effect<
        PreviewSecretBindingView,
        unknown,
        FleetDb | DatabasePort
    >
    readonly removeSecretBinding: (
        id: string,
        confirm: boolean
    ) => Effect.Effect<PreviewBindingRemoved, unknown, FleetDb | DatabasePort>
    readonly listDependencyBindings: (
        serviceId: string
    ) => Effect.Effect<
        { bindings: PreviewDependencyBindingView[] },
        unknown,
        FleetDb | DatabasePort
    >
    readonly upsertDependencyBinding: (
        input: PreviewDependencyBindingInput,
        actorId: string
    ) => Effect.Effect<
        PreviewDependencyBindingView,
        unknown,
        FleetDb | DatabasePort | PreviewPolicyResolver
    >
    readonly removeDependencyBinding: (
        id: string,
        confirm: boolean
    ) => Effect.Effect<PreviewBindingRemoved, unknown, FleetDb | DatabasePort>
    readonly listProtectionBindings: (
        serviceId: string
    ) => Effect.Effect<
        { bindings: PreviewProtectionBindingView[] },
        unknown,
        FleetDb | DatabasePort
    >
    readonly upsertProtectionBinding: (
        input: PreviewProtectionBindingInput,
        actorId: string
    ) => Effect.Effect<
        PreviewProtectionBindingView,
        unknown,
        FleetDb | DatabasePort
    >
    readonly removeProtectionBinding: (
        id: string,
        confirm: boolean
    ) => Effect.Effect<PreviewBindingRemoved, unknown, FleetDb | DatabasePort>
}

export class PreviewBindingService extends Context.Service<
    PreviewBindingService,
    PreviewBindingServiceShape
>()('fleet/PreviewBindingService') {
    static readonly live = class PreviewBindingServiceImpl implements PreviewBindingServiceShape {
        listSecretBindings(
            serviceId: string
        ): ReturnType<PreviewBindingServiceShape['listSecretBindings']> {
            return Effect.gen(function* () {
                const database = yield* FleetDb
                const rows = yield* database.use(async (db) =>
                    db
                        .select()
                        .from(previewSecretBindings)
                        .where(eq(previewSecretBindings.serviceId, serviceId))
                        .orderBy(
                            asc(previewSecretBindings.key),
                            asc(previewSecretBindings.id)
                        )
                )
                return { bindings: rows.map(toPreviewSecretBindingView) }
            })
        }

        upsertSecretBinding(
            input: PreviewSecretBindingInput,
            actorId: string
        ): ReturnType<PreviewBindingServiceShape['upsertSecretBinding']> {
            return Effect.gen(function* () {
                const database = yield* FleetDb
                const service = yield* database.use(async (db) => {
                    const [row] = await db
                        .select({
                            id: services.id,
                            projectId: services.projectId,
                        })
                        .from(services)
                        .where(eq(services.id, input.serviceId))
                        .limit(1)
                    return row ?? null
                })
                if (service === null) {
                    return yield* new FleetNotFound({
                        reason: `service '${input.serviceId}' was not found`,
                    })
                }

                const existing = yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(previewSecretBindings)
                        .where(
                            and(
                                eq(
                                    previewSecretBindings.serviceId,
                                    input.serviceId
                                ),
                                eq(previewSecretBindings.key, input.key)
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
                const existingLiteralValue =
                    existing?.source === 'literal' && existing.value !== null

                const classification =
                    input.classification ?? existing?.classification ?? 'secret'
                const inheritFromBaseline =
                    input.inheritFromBaseline ??
                    existing?.inheritFromBaseline ??
                    false
                const problems = secretBindingProblems({
                    key: input.key,
                    source: input.source,
                    ...(input.value === undefined
                        ? {}
                        : { value: input.value }),
                    ...(input.secretRef === undefined
                        ? {}
                        : { secretRef: input.secretRef }),
                    existingLiteralValue,
                    classification,
                    inheritFromBaseline,
                })
                const [firstProblem] = problems
                if (firstProblem !== undefined) {
                    return yield* new FleetInvalid({ reason: firstProblem })
                }

                if (input.source === 'environment-variable') {
                    const secretRef = input.secretRef
                    if (secretRef === undefined) {
                        return yield* new FleetInvalid({
                            reason: 'environment-variable secret binding requires a secretRef naming an environment variable',
                        })
                    }
                    const found = yield* database.use(async (db) => {
                        const [row] = await db
                            .select({ id: environmentVariables.id })
                            .from(environmentVariables)
                            .where(
                                and(
                                    eq(environmentVariables.key, secretRef),
                                    or(
                                        eq(
                                            environmentVariables.serviceId,
                                            input.serviceId
                                        ),
                                        isNull(environmentVariables.serviceId)
                                    )
                                )
                            )
                            .limit(1)
                        return row ?? null
                    })
                    if (found === null) {
                        return yield* new FleetInvalid({
                            reason: `secret config (environment variable '${secretRef}' for service '${input.serviceId}') was not found`,
                        })
                    }
                }

                const now = new Date()
                const required = input.required ?? existing?.required ?? true
                const storedValue =
                    input.source === 'literal'
                        ? (input.value ??
                          (existing?.source === 'literal'
                              ? existing.value
                              : null))
                        : null
                const storedSecretRef =
                    input.source === 'environment-variable'
                        ? (input.secretRef ?? null)
                        : null
                const updateValues = {
                    source: input.source,
                    value: storedValue,
                    secretRef: storedSecretRef,
                    required,
                    classification,
                    inheritFromBaseline,
                    updatedBy: actorId,
                    updatedAt: now,
                }
                const row = yield* database.use(async (db) => {
                    const [saved] = await db
                        .insert(previewSecretBindings)
                        .values({
                            serviceId: input.serviceId,
                            projectId: service.projectId,
                            key: input.key,
                            ...updateValues,
                            createdBy: actorId,
                            createdAt: now,
                        })
                        .onConflictDoUpdate({
                            target: [
                                previewSecretBindings.serviceId,
                                previewSecretBindings.key,
                            ],
                            set: updateValues,
                        })
                        .returning()
                    return saved ?? null
                })
                if (row === null) {
                    throw new Error(
                        'preview_secret_bindings upsert returned no row'
                    )
                }
                return toPreviewSecretBindingView(row)
            })
        }

        removeSecretBinding(
            id: string,
            confirm: boolean
        ): ReturnType<PreviewBindingServiceShape['removeSecretBinding']> {
            return Effect.gen(function* () {
                if (!confirm) {
                    return yield* new FleetInvalid({
                        reason: 'removing a preview secret binding requires confirm: true',
                    })
                }
                const database = yield* FleetDb
                const removed = yield* database.use(async (db) => {
                    const [row] = await db
                        .delete(previewSecretBindings)
                        .where(eq(previewSecretBindings.id, id))
                        .returning({ id: previewSecretBindings.id })
                    return row !== undefined
                })
                return removed
                    ? { id, removed: true, alreadyGone: false }
                    : { id, removed: false, alreadyGone: true }
            })
        }

        listDependencyBindings(
            serviceId: string
        ): ReturnType<PreviewBindingServiceShape['listDependencyBindings']> {
            return Effect.gen(function* () {
                const database = yield* FleetDb
                const rows = yield* database.use(async (db) =>
                    db
                        .select()
                        .from(previewDependencyBindings)
                        .where(
                            eq(previewDependencyBindings.serviceId, serviceId)
                        )
                        .orderBy(
                            asc(previewDependencyBindings.dependencyKey),
                            asc(previewDependencyBindings.id)
                        )
                )
                return { bindings: rows.map(toPreviewDependencyBindingView) }
            })
        }

        upsertDependencyBinding(
            input: PreviewDependencyBindingInput,
            actorId: string
        ): ReturnType<PreviewBindingServiceShape['upsertDependencyBinding']> {
            return Effect.gen(function* () {
                const database = yield* FleetDb
                const resolver = yield* PreviewPolicyResolver
                const service = yield* database.use(async (db) => {
                    const [row] = await db
                        .select({
                            id: services.id,
                            projectId: services.projectId,
                        })
                        .from(services)
                        .where(eq(services.id, input.serviceId))
                        .limit(1)
                    return row ?? null
                })
                if (service === null) {
                    return yield* new FleetNotFound({
                        reason: `service '${input.serviceId}' was not found`,
                    })
                }

                const resolved = yield* resolver.forService(input.serviceId)
                if (resolved === null) {
                    return yield* new FleetInvalid({
                        reason: `preview policy for service '${input.serviceId}' could not be resolved`,
                    })
                }
                const policyProblems = previewPolicyProblems(resolved.policy, {
                    groupSettings: resolved.rawGroupSettings,
                })
                if (policyProblems.length > 0) {
                    return yield* new FleetInvalid({
                        reason: `preview policy for service '${input.serviceId}' refuses this binding: ${policyProblems.join(', ')}`,
                    })
                }
                const problems = dependencyBindingProblems(
                    input,
                    resolved.policy
                )
                const [firstProblem] = problems
                if (firstProblem !== undefined) {
                    return yield* new FleetInvalid({ reason: firstProblem })
                }

                const dependencyServiceId = input.dependencyServiceId
                if (dependencyServiceId !== undefined) {
                    const dependency = yield* database.use(async (db) => {
                        const [row] = await db
                            .select({ id: services.id })
                            .from(services)
                            .where(eq(services.id, dependencyServiceId))
                            .limit(1)
                        return row ?? null
                    })
                    if (dependency === null) {
                        return yield* new FleetNotFound({
                            reason: `dependency service '${dependencyServiceId}' was not found`,
                        })
                    }
                }

                const now = new Date()
                const seed = input.seed ?? 'none'
                const updateValues = {
                    dependencyServiceId: input.dependencyServiceId ?? null,
                    mode: input.mode,
                    seed,
                    externalUrl:
                        input.mode === 'external'
                            ? (input.externalUrl ?? null)
                            : null,
                    linkConfig: input.linkConfig ?? {},
                    updatedBy: actorId,
                    updatedAt: now,
                }
                const row = yield* database.use(async (db) => {
                    const [saved] = await db
                        .insert(previewDependencyBindings)
                        .values({
                            serviceId: input.serviceId,
                            projectId: service.projectId,
                            dependencyKey: input.dependencyKey,
                            ...updateValues,
                            createdBy: actorId,
                            createdAt: now,
                        })
                        .onConflictDoUpdate({
                            target: [
                                previewDependencyBindings.serviceId,
                                previewDependencyBindings.dependencyKey,
                            ],
                            set: updateValues,
                        })
                        .returning()
                    return saved ?? null
                })
                if (row === null) {
                    throw new Error(
                        'preview_dependency_bindings upsert returned no row'
                    )
                }
                return toPreviewDependencyBindingView(row)
            })
        }

        removeDependencyBinding(
            id: string,
            confirm: boolean
        ): ReturnType<PreviewBindingServiceShape['removeDependencyBinding']> {
            return Effect.gen(function* () {
                if (!confirm) {
                    return yield* new FleetInvalid({
                        reason: 'removing a preview dependency binding requires confirm: true',
                    })
                }
                const database = yield* FleetDb
                const removed = yield* database.use(async (db) => {
                    const [row] = await db
                        .delete(previewDependencyBindings)
                        .where(eq(previewDependencyBindings.id, id))
                        .returning({ id: previewDependencyBindings.id })
                    return row !== undefined
                })
                return removed
                    ? { id, removed: true, alreadyGone: false }
                    : { id, removed: false, alreadyGone: true }
            })
        }

        listProtectionBindings(
            serviceId: string
        ): ReturnType<PreviewBindingServiceShape['listProtectionBindings']> {
            return Effect.gen(function* () {
                const database = yield* FleetDb
                const rows = yield* database.use(async (db) =>
                    db
                        .select()
                        .from(previewProtectionBindings)
                        .where(
                            eq(previewProtectionBindings.serviceId, serviceId)
                        )
                        .orderBy(
                            asc(previewProtectionBindings.mode),
                            asc(previewProtectionBindings.id)
                        )
                )
                return { bindings: rows.map(toPreviewProtectionBindingView) }
            })
        }

        upsertProtectionBinding(
            input: PreviewProtectionBindingInput,
            actorId: string
        ): ReturnType<PreviewBindingServiceShape['upsertProtectionBinding']> {
            return Effect.gen(function* () {
                const mode: string = input.mode
                if (mode !== 'sign-in' && mode !== 'token') {
                    return yield* new FleetInvalid({
                        reason: `preview protection mode '${mode}' is not supported`,
                    })
                }
                if (
                    input.mode === 'sign-in' &&
                    (input.authProviderRef ?? '').trim() === ''
                ) {
                    return yield* new FleetInvalid({
                        reason: "preview protection 'sign-in' binding requires an authProviderRef naming an auth provider",
                    })
                }
                if (
                    typeof input.middlewareDefinitionId !== 'string' ||
                    input.middlewareDefinitionId.trim() === ''
                ) {
                    return yield* new FleetInvalid({
                        reason: 'preview protection binding requires a middlewareDefinitionId naming a Traefik auth middleware definition',
                    })
                }
                if (
                    input.token !== undefined &&
                    (input.token.length === 0 || input.token.length > 4096)
                ) {
                    return yield* new FleetInvalid({
                        reason: 'preview protection token must be 1..4096 characters',
                    })
                }
                const tokenStatusInput: string | undefined = input.tokenStatus
                if (
                    tokenStatusInput !== undefined &&
                    tokenStatusInput !== 'active' &&
                    tokenStatusInput !== 'revoked'
                ) {
                    return yield* new FleetInvalid({
                        reason: "preview protection tokenStatus must be 'active' or 'revoked'",
                    })
                }
                const database = yield* FleetDb
                const service = yield* database.use((db) =>
                    findServiceForProtectionBinding(db, input.serviceId)
                )
                if (service === null) {
                    return yield* new FleetNotFound({
                        reason: `service '${input.serviceId}' was not found`,
                    })
                }
                const definition = yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(middlewareDefinitions)
                        .where(
                            eq(
                                middlewareDefinitions.id,
                                input.middlewareDefinitionId
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
                if (definition === null) {
                    return yield* new FleetNotFound({
                        reason: `Traefik middleware definition '${input.middlewareDefinitionId}' was not found`,
                    })
                }
                const validation = validatePreviewProtectionMiddleware(
                    definition,
                    input.mode
                )
                if (!validation.ok) {
                    return yield* new FleetInvalid({
                        reason: validation.reason,
                    })
                }
                const belongs = yield* database.use((db) =>
                    middlewareDefinitionBelongsToService(
                        db,
                        definition,
                        service
                    )
                )
                if (!belongs) {
                    return yield* new FleetInvalid({
                        reason: `Traefik middleware definition '${definition.name}' is scoped outside service '${input.serviceId}'`,
                    })
                }
                const existing = yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(previewProtectionBindings)
                        .where(
                            and(
                                eq(
                                    previewProtectionBindings.serviceId,
                                    input.serviceId
                                ),
                                eq(previewProtectionBindings.mode, input.mode)
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
                const authProviderRef =
                    input.authProviderRef?.trim() ??
                    (input.mode === 'sign-in'
                        ? null
                        : (existing?.authProviderRef ?? null))
                let tokenHash = existing?.tokenHash ?? null
                if (input.mode === 'token') {
                    if (input.token !== undefined) {
                        tokenHash = hashPreviewProtectionToken(input.token)
                    } else {
                        // Generated tokens are never returned or logged; only
                        // their SHA-256 hash is persisted.
                        tokenHash ??= generatePreviewProtectionTokenHash()
                    }
                } else {
                    tokenHash = null
                }
                const tokenStatus =
                    input.tokenStatus ??
                    (input.token !== undefined
                        ? 'active'
                        : (existing?.tokenStatus ?? 'active'))
                const routerName =
                    nonEmpty(input.routerName?.trim()) ??
                    nonEmpty(existing?.routerName) ??
                    `preview-${input.mode}-${input.serviceId.slice(0, 8)}`
                const enabled = input.enabled ?? existing?.enabled ?? true
                const now = new Date()
                const updateValues = {
                    authProviderRef,
                    middlewareDefinitionId: definition.id,
                    middlewareName: definition.name,
                    routerName,
                    tokenHash,
                    tokenStatus,
                    enabled,
                    updatedBy: actorId,
                    updatedAt: now,
                }
                const row = yield* database.use(async (db) => {
                    const [saved] = await db
                        .insert(previewProtectionBindings)
                        .values({
                            serviceId: input.serviceId,
                            projectId: service.projectId,
                            mode: input.mode,
                            ...updateValues,
                            createdBy: actorId,
                            createdAt: now,
                        })
                        .onConflictDoUpdate({
                            target: [
                                previewProtectionBindings.serviceId,
                                previewProtectionBindings.mode,
                            ],
                            set: updateValues,
                        })
                        .returning()
                    return saved ?? null
                })
                if (row === null) {
                    throw new Error(
                        'preview_protection_bindings upsert returned no row'
                    )
                }
                return toPreviewProtectionBindingView(row)
            })
        }

        removeProtectionBinding(
            id: string,
            confirm: boolean
        ): ReturnType<PreviewBindingServiceShape['removeProtectionBinding']> {
            return Effect.gen(function* () {
                if (!confirm) {
                    return yield* new FleetInvalid({
                        reason: 'removing a preview protection binding requires confirm: true',
                    })
                }
                const database = yield* FleetDb
                const removed = yield* database.use(async (db) => {
                    const [row] = await db
                        .delete(previewProtectionBindings)
                        .where(eq(previewProtectionBindings.id, id))
                        .returning({ id: previewProtectionBindings.id })
                    return row !== undefined
                })
                return removed
                    ? { id, removed: true, alreadyGone: false }
                    : { id, removed: false, alreadyGone: true }
            })
        }
    }
}
