import {
    createHash,
    createPrivateKey,
    createPublicKey,
    sign as edSign,
    verify as edVerify,
    type KeyObject,
} from 'node:crypto'

import { Cause, Context, Effect, Exit } from 'effect'

import { templateCreateInputSchema } from '@deployer/contracts-entities'
import type {
    TemplateRegistryCreateSourceInput,
    TemplateRegistryEventListInput,
    TemplateRegistryEventListResult,
    TemplateRegistryManifest,
    TemplateRegistryManifestImportInput,
    TemplateRegistryManifestImportResult,
    TemplateRegistryManifestListResult,
    TemplateRegistryManifestSummary,
    TemplateRegistryPublishInput,
    TemplateRegistryPublishResult,
    TemplateRegistrySignature,
    TemplateRegistrySource,
    TemplateRegistrySourceListResult,
    TemplateRegistrySourceRecord,
    TemplateRegistrySyncSourceInput,
    TemplateRegistrySyncSourceResult,
    TemplateRegistryUpdateSourceInput,
    TemplateRegistryVerifyInput,
    TemplateRegistryVerifyResult,
} from '@deployer/project-contracts/modules/template/index'
import {
    templateRegistryManifestSchema,
    templateRegistrySignatureSchema,
} from '@deployer/project-contracts/modules/template/index'

import {
    ProjectConflict,
    ProjectInvalid,
    ResourceNotFound,
} from '@/modules/project/domain/project/project.errors'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { canonicalJson } from '@deployer/shared-utils/canonical-json'

import { TemplateStore } from '../../repositories/template.repository'
import {
    TemplateDependencyUnavailable,
    TemplateRegistryUntrusted,
    TemplateSignatureInvalid,
} from '../../template.errors'

import { TEMPLATE_CATALOGUE_VERSIONS } from '../template-catalogue/template-catalogue'
import { validateTemplate } from '../template-rules/template-rules'
import { TEMPLATE_REGISTRY_TRUST_POLICY } from '../template-version-manifests'

import type { CatalogueVersionRow } from '../../repositories/template.repository'

export type TemplateRegistryServiceShape = {
    readonly listManifests: () => Effect.Effect<
        TemplateRegistryManifestListResult,
        unknown,
        DatabasePort | TemplateStore
    >
    readonly importManifest: (
        input: TemplateRegistryManifestImportInput
    ) => Effect.Effect<
        TemplateRegistryManifestImportResult,
        unknown,
        DatabasePort | TemplateStore
    >
    readonly listSources: () => Effect.Effect<
        TemplateRegistrySourceListResult,
        unknown,
        DatabasePort | TemplateStore
    >
    readonly createSource: (
        input: TemplateRegistryCreateSourceInput,
        actor: string | null
    ) => Effect.Effect<
        TemplateRegistrySourceRecord,
        unknown,
        DatabasePort | TemplateStore
    >
    readonly updateSource: (
        input: TemplateRegistryUpdateSourceInput
    ) => Effect.Effect<
        TemplateRegistrySourceRecord,
        unknown,
        DatabasePort | TemplateStore
    >
    readonly deleteSource: (
        sourceId: string
    ) => Effect.Effect<
        { readonly success: boolean },
        unknown,
        DatabasePort | TemplateStore
    >
    readonly listEvents: (
        input: TemplateRegistryEventListInput
    ) => Effect.Effect<
        TemplateRegistryEventListResult,
        unknown,
        DatabasePort | TemplateStore
    >
    readonly syncSource: (
        input: TemplateRegistrySyncSourceInput,
        actor: string | null
    ) => Effect.Effect<
        TemplateRegistrySyncSourceResult,
        unknown,
        DatabasePort | TemplateStore
    >
    readonly publishManifest: (
        input: TemplateRegistryPublishInput,
        actor: string | null
    ) => Effect.Effect<
        TemplateRegistryPublishResult,
        unknown,
        DatabasePort | TemplateStore
    >
    readonly verifySignature: (
        input: TemplateRegistryVerifyInput,
        actor: string | null
    ) => Effect.Effect<
        TemplateRegistryVerifyResult,
        unknown,
        DatabasePort | TemplateStore
    >
}

const BUILTIN_SOURCE: TemplateRegistrySource = {
    id: 'builtin',
    name: 'Deployer built-in catalogue',
    url: null,
    trust: 'trusted',
}

type StoredRegistry = {
    readonly source: TemplateRegistrySource
    readonly importedAt: string | null
}

/** The provenance marker the importer writes at `metadata.registry`. */
function storedRegistryOf(
    metadata: Record<string, unknown> | null
): StoredRegistry | null {
    const raw = metadata?.registry
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
        return null
    const record = raw as Record<string, unknown>
    const id = record.id
    const name = record.name
    if (typeof id !== 'string' || id.length === 0) return null
    if (typeof name !== 'string' || name.length === 0) return null
    const url = record.url
    return {
        source: {
            id,
            name,
            url: typeof url === 'string' && url.length > 0 ? url : null,
            trust: record.trust === 'untrusted' ? 'untrusted' : 'trusted',
        },
        importedAt:
            typeof record.importedAt === 'string' &&
            !Number.isNaN(Date.parse(record.importedAt))
                ? record.importedAt
                : null,
    }
}

function laterIso(left: string | null, right: string | null): string | null {
    if (left === null) return right
    if (right === null) return left
    return left > right ? left : right
}

function validationProblemsOf(
    validation: ReturnType<typeof validateTemplate>
): string {
    return validation.issues
        .filter((entry) => entry.severity === 'error')
        .map((entry) => {
            const path = entry.path.join('.')
            return path.length > 0 ? `${path}: ${entry.message}` : entry.message
        })
        .join('; ')
}

/**
 * Registry manifests: the built-in source, the imported ones, and the import
 * rule.
 *
 * ── WHY IMPORT IS METADATA-ONLY ─────────────────────────────────────────────
 * A registry ships a template BODY per version. The project service already
 * stores exactly that: one row per `(key, version)` with a config JSON. Import
 * therefore writes rows, not a migration: no schema change, no new table, and the
 * provenance lives in `metadata.registry` where the version view already reads it.
 *
 * ── TRUST IS A GATE, NOT A LABEL ───────────────────────────────────────────
 * An `untrusted` source would persist installable config written by a third
 * party, so it is refused unless the caller explicitly opts in. And an operator
 * row is never overwritten by an import from a different source: only the same
 * source may update what it wrote, plus system rows (which the catalogue owns).
 */
const ED25519_PKCS8_PREFIX = Buffer.from(
    '302e020100300506032b657004220420',
    'hex'
)
const SIGNING_KEY_ENV = 'TEMPLATE_REGISTRY_SIGNING_KEY'

type SigningKey = {
    readonly key: KeyObject
    readonly publicKeyBase64: string
    readonly fingerprint: string
}

function fingerprintOfPublicKey(key: KeyObject): string {
    const der = key.export({ type: 'spki', format: 'der' })
    return createHash('sha256').update(der).digest('hex')
}

function parsePublicKey(raw: string): KeyObject | null {
    try {
        if (raw.includes('BEGIN')) return createPublicKey(raw)
        const der = Buffer.from(raw, 'base64')
        if (der.length === 0) return null
        return createPublicKey({ key: der, format: 'der', type: 'spki' })
    } catch {
        return null
    }
}

function signingKeyFromEnv(): SigningKey | null {
    const raw = process.env[SIGNING_KEY_ENV]
    if (raw === undefined || raw.trim() === '') return null
    try {
        let key: KeyObject
        if (raw.includes('BEGIN')) {
            key = createPrivateKey(raw.replaceAll('\\n', '\n'))
        } else {
            const decoded = Buffer.from(raw, 'base64')
            if (decoded.length < 32) return null
            const seed = decoded.subarray(0, 32)
            key = createPrivateKey({
                key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
                format: 'der',
                type: 'pkcs8',
            })
        }
        const publicKey = createPublicKey(key)
        const der = publicKey.export({ type: 'spki', format: 'der' })
        return {
            key,
            publicKeyBase64: Buffer.from(der).toString('base64'),
            fingerprint: createHash('sha256').update(der).digest('hex'),
        }
    } catch {
        return null
    }
}

function manifestDigestOf(manifest: TemplateRegistryManifest): string {
    return createHash('sha256').update(canonicalJson(manifest)).digest('hex')
}

function verifyManifestSignature(
    manifest: TemplateRegistryManifest,
    signature: TemplateRegistrySignature,
    publicKey: KeyObject
): boolean {
    try {
        const payload = Buffer.from(canonicalJson(manifest), 'utf8')
        const sig = Buffer.from(signature.value, 'base64')
        if (sig.length === 0) return false
        return edVerify(null, payload, publicKey, sig)
    } catch {
        return false
    }
}

export class TemplateRegistryService extends Context.Service<
    TemplateRegistryService,
    TemplateRegistryServiceShape
>()('project/TemplateRegistryService') {
    static readonly live = class TemplateRegistryServiceImpl implements TemplateRegistryServiceShape {
        /** The registry screen: the built-in source, imported sources and the policy. */
        listManifests(): ReturnType<
            TemplateRegistryServiceShape['listManifests']
        > {
            return Effect.gen(function* () {
                const store = yield* TemplateStore
                const rows = yield* store.listRegistryRows()

                const groups = new Map<
                    string,
                    {
                        source: TemplateRegistrySource
                        keys: Set<string>
                        versions: number
                        importedAt: string | null
                    }
                >()
                for (const row of rows) {
                    const stored = storedRegistryOf(row.metadata)
                    if (stored === null) continue
                    const existing = groups.get(stored.source.id)
                    if (existing === undefined) {
                        groups.set(stored.source.id, {
                            source: stored.source,
                            keys: new Set([row.key]),
                            versions: 1,
                            importedAt: stored.importedAt,
                        })
                        continue
                    }
                    existing.keys.add(row.key)
                    existing.versions += 1
                    existing.importedAt = laterIso(
                        existing.importedAt,
                        stored.importedAt
                    )
                }

                const imported: TemplateRegistryManifestSummary[] = [
                    ...groups.values(),
                ]
                    .map((group) => ({
                        source: group.source,
                        templateCount: group.keys.size,
                        versionCount: group.versions,
                        importedAt: group.importedAt,
                        isDefault: false,
                    }))
                    .sort((left, right) =>
                        left.source.name.localeCompare(right.source.name)
                    )

                const builtin: TemplateRegistryManifestSummary = {
                    source: BUILTIN_SOURCE,
                    templateCount: new Set(
                        TEMPLATE_CATALOGUE_VERSIONS.map(
                            (entry) => entry.template.key
                        )
                    ).size,
                    versionCount: TEMPLATE_CATALOGUE_VERSIONS.length,
                    importedAt: null,
                    isDefault: true,
                }

                const result: TemplateRegistryManifestListResult = {
                    manifests: [builtin, ...imported],
                    policy: TEMPLATE_REGISTRY_TRUST_POLICY,
                }
                return result
            })
        }

        /** Ingest one registry manifest as row-shaped template versions. */
        importManifest(
            input: TemplateRegistryManifestImportInput
        ): ReturnType<TemplateRegistryServiceShape['importManifest']> {
            return Effect.gen(function* () {
                const store = yield* TemplateStore
                const source = input.manifest.source
                const allowUntrusted = input.allowUntrusted ?? false
                if (source.trust === 'untrusted' && !allowUntrusted) {
                    return yield* Effect.fail(
                        new TemplateRegistryUntrusted({
                            reason: `Registry source "${source.name}" is untrusted; resend the import with allowUntrusted to accept its templates`,
                        })
                    )
                }

                const importedAt = new Date().toISOString()
                const rows: CatalogueVersionRow[] = []
                const problems: string[] = []
                const seen = new Set<string>()

                for (const template of input.manifest.templates) {
                    for (const version of template.versions) {
                        const ref = `${template.key}@${version.version}`
                        // A manifest that repeats a version is one stored row, not two.
                        if (seen.has(ref)) continue
                        seen.add(ref)

                        const metadata: Record<string, unknown> = {
                            ...(template.metadata ?? {}),
                            registry: {
                                id: source.id,
                                name: source.name,
                                url: source.url,
                                trust: source.trust,
                                importedAt,
                            },
                            versionInfo: {
                                releasedAt: version.releasedAt ?? null,
                                changelog: version.changelog ?? null,
                                breaking: version.breaking ?? false,
                                deprecated: version.deprecated ?? false,
                                installable: version.installable ?? true,
                            },
                            ...(version.configManifest === undefined
                                ? {}
                                : {
                                      versionManifest: version.configManifest,
                                  }),
                        }
                        const parsed = templateCreateInputSchema.safeParse({
                            key: template.key,
                            name: template.name,
                            ...(template.description === null
                                ? {}
                                : { description: template.description }),
                            kind: template.kind,
                            scope: template.scope,
                            version: version.version,
                            status: template.status,
                            isSystem: template.isSystem,
                            metadata,
                            config: version.config,
                        })
                        if (!parsed.success) {
                            problems.push(
                                `${ref}: ${parsed.error.issues
                                    .map((entry) => {
                                        const path = entry.path
                                            .map(String)
                                            .join('.')
                                        return path.length > 0
                                            ? `${path}: ${entry.message}`
                                            : entry.message
                                    })
                                    .join('; ')}`
                            )
                            continue
                        }
                        const validation = validateTemplate(parsed.data)
                        if (!validation.valid) {
                            problems.push(
                                `${ref}: ${validationProblemsOf(validation)}`
                            )
                            continue
                        }
                        rows.push({ template: parsed.data, metadata })
                    }
                }

                if (problems.length > 0) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `The registry manifest has invalid templates: ${problems.join('; ')}`,
                        })
                    )
                }

                // Preflight every row: an operator row is theirs unless the SAME
                // source wrote it; a system row belongs to the catalogue and may be
                // refreshed.
                const existing = yield* store.findVersionsByKeys(
                    rows.map((row) => ({
                        key: row.template.key,
                        version: row.template.version,
                    }))
                )
                const conflicts = existing.filter((row) => {
                    if (row.isSystem) return false
                    return (
                        storedRegistryOf(row.metadata)?.source.id !== source.id
                    )
                })
                if (conflicts.length > 0) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason: `The import would overwrite operator template rows: ${conflicts
                                .map((row) => `${row.key}@${row.version}`)
                                .join(', ')}`,
                        })
                    )
                }

                const written = yield* store.upsertRegistryVersions(rows)
                const result: TemplateRegistryManifestImportResult = {
                    sourceId: source.id,
                    trust: source.trust,
                    templates: input.manifest.templates.length,
                    versions: rows.length,
                    inserted: written.inserted,
                    updated: written.updated,
                }
                return result
            })
        }

        // ── G07-F5: source CRUD, sync, publish and signature verify ─────────

        listSources(): ReturnType<TemplateRegistryServiceShape['listSources']> {
            return Effect.gen(function* () {
                const store = yield* TemplateStore
                return { sources: yield* store.listRegistrySources() }
            })
        }

        createSource(
            input: TemplateRegistryCreateSourceInput,
            actor: string | null
        ): ReturnType<TemplateRegistryServiceShape['createSource']> {
            return Effect.gen(function* () {
                const store = yield* TemplateStore
                const existing = yield* store.findRegistrySourceById(input.id)
                if (existing !== null) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason: `Registry source "${input.id}" already exists`,
                        })
                    )
                }
                let fingerprint: string | null = null
                if (input.publicKey !== undefined && input.publicKey !== null) {
                    const key = parsePublicKey(input.publicKey)
                    if (key === null) {
                        return yield* Effect.fail(
                            new ProjectInvalid({
                                reason: 'Registry publicKey is not a valid Ed25519 SPKI/PEM key',
                            })
                        )
                    }
                    fingerprint = fingerprintOfPublicKey(key)
                }
                return yield* store.createRegistrySource({
                    id: input.id,
                    name: input.name,
                    url: input.url ?? null,
                    trust: input.trust ?? 'trusted',
                    publicKey: input.publicKey ?? null,
                    keyFingerprint: fingerprint,
                    createdBy: actor,
                })
            })
        }

        updateSource(
            input: TemplateRegistryUpdateSourceInput
        ): ReturnType<TemplateRegistryServiceShape['updateSource']> {
            return Effect.gen(function* () {
                const store = yield* TemplateStore
                const existing = yield* store.findRegistrySourceById(input.id)
                if (existing === null) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'TemplateRegistrySource',
                            id: input.id,
                        })
                    )
                }
                let keyFingerprint: string | null | undefined
                if (input.publicKey !== undefined) {
                    if (input.publicKey === null) {
                        keyFingerprint = null
                    } else {
                        const key = parsePublicKey(input.publicKey)
                        if (key === null) {
                            return yield* Effect.fail(
                                new ProjectInvalid({
                                    reason: 'Registry publicKey is not a valid Ed25519 SPKI/PEM key',
                                })
                            )
                        }
                        keyFingerprint = fingerprintOfPublicKey(key)
                    }
                }
                const updated = yield* store.updateRegistrySource(input.id, {
                    ...(input.name === undefined ? {} : { name: input.name }),
                    ...(input.url === undefined ? {} : { url: input.url }),
                    ...(input.trust === undefined
                        ? {}
                        : { trust: input.trust }),
                    ...(input.publicKey === undefined
                        ? {}
                        : { publicKey: input.publicKey }),
                    ...(keyFingerprint === undefined ? {} : { keyFingerprint }),
                })
                if (updated === null) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'TemplateRegistrySource',
                            id: input.id,
                        })
                    )
                }
                return updated
            })
        }

        deleteSource(
            sourceId: string
        ): ReturnType<TemplateRegistryServiceShape['deleteSource']> {
            return Effect.gen(function* () {
                const store = yield* TemplateStore
                const existing = yield* store.findRegistrySourceById(sourceId)
                if (existing === null) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'TemplateRegistrySource',
                            id: sourceId,
                        })
                    )
                }
                yield* store.deleteRegistrySource(sourceId)
                return { success: true }
            })
        }

        listEvents(
            input: TemplateRegistryEventListInput
        ): ReturnType<TemplateRegistryServiceShape['listEvents']> {
            return Effect.gen(function* () {
                const store = yield* TemplateStore
                return {
                    events: yield* store.listRegistryEvents(input.sourceId),
                }
            })
        }

        syncSource(
            input: TemplateRegistrySyncSourceInput,
            actor: string | null
        ): ReturnType<TemplateRegistryServiceShape['syncSource']> {
            return Effect.gen(function* () {
                const store = yield* TemplateStore
                const source = yield* store.findRegistrySourceById(
                    input.sourceId
                )
                if (source === null) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'TemplateRegistrySource',
                            id: input.sourceId,
                        })
                    )
                }
                const failSync = (
                    status: 'failed' | 'refused',
                    dependency: string,
                    reason: string,
                    opts?: {
                        readonly manifestDigest?: string | null
                        readonly signatureStatus?:
                            | 'valid'
                            | 'invalid'
                            | 'missing'
                            | 'unavailable'
                            | null
                        readonly signer?: string | null
                    }
                ) =>
                    Effect.gen(function* () {
                        const error = `${reason} (${dependency})`
                        yield* store.updateRegistrySource(source.id, {
                            lastSyncedAt: new Date(),
                            lastSyncStatus: status,
                            lastSyncError: error,
                        })
                        yield* store.recordRegistryEvent({
                            sourceId: source.id,
                            action: 'sync',
                            status,
                            manifestDigest: opts?.manifestDigest ?? null,
                            signatureStatus: opts?.signatureStatus ?? null,
                            signer: opts?.signer ?? null,
                            error,
                            evidence: { dependency },
                            actor,
                        })
                        return yield* Effect.fail(
                            new TemplateDependencyUnavailable({
                                dependency,
                                reason: `Registry sync refused: ${error}`,
                            })
                        )
                    })
                if (source.url === null) {
                    return yield* failSync(
                        'refused',
                        'registry',
                        'the registry source has no URL configured'
                    )
                }
                const sourceUrl = source.url
                const fetched = yield* Effect.exit(
                    Effect.tryPromise({
                        try: async () => {
                            const response = await fetch(sourceUrl, {
                                headers: { accept: 'application/json' },
                                signal: AbortSignal.timeout(10_000),
                            })
                            if (!response.ok) {
                                throw new ProjectInvalid({
                                    reason: `the registry answered HTTP ${String(response.status)}`,
                                })
                            }
                            const body: unknown = await response.json()
                            return body
                        },
                        catch: (cause) => cause,
                    })
                )
                if (Exit.isFailure(fetched)) {
                    const failure = Cause.squash(fetched.cause)
                    const message =
                        failure instanceof ProjectInvalid
                            ? failure.reason
                            : failure instanceof Error
                              ? failure.message
                              : typeof failure === 'string'
                                ? failure
                                : 'unknown error'
                    return yield* failSync(
                        'failed',
                        'registry',
                        `the registry could not be reached: ${message}`
                    )
                }
                const payload = fetched.value
                const record =
                    typeof payload === 'object' &&
                    payload !== null &&
                    !Array.isArray(payload)
                        ? (payload as Record<string, unknown>)
                        : null
                const envelope =
                    record !== null &&
                    'manifest' in record &&
                    record.manifest !== undefined
                        ? record
                        : null
                const manifestCandidate =
                    envelope === null ? payload : envelope.manifest
                const manifestParsed =
                    templateRegistryManifestSchema.safeParse(manifestCandidate)
                if (!manifestParsed.success) {
                    const error =
                        'the registry payload is not a deployer.template-registry/v1 manifest'
                    yield* store.updateRegistrySource(source.id, {
                        lastSyncedAt: new Date(),
                        lastSyncStatus: 'failed',
                        lastSyncError: error,
                    })
                    yield* store.recordRegistryEvent({
                        sourceId: source.id,
                        action: 'sync',
                        status: 'failed',
                        error,
                        evidence: { dependency: 'registry' },
                        actor,
                    })
                    return yield* Effect.fail(
                        new ProjectInvalid({ reason: error })
                    )
                }
                const manifest = manifestParsed.data
                const digest = manifestDigestOf(manifest)
                let signature: TemplateRegistrySignature | null = null
                if (
                    envelope !== null &&
                    'signature' in envelope &&
                    envelope.signature !== undefined
                ) {
                    const parsedSignature =
                        templateRegistrySignatureSchema.safeParse(
                            envelope.signature
                        )
                    if (!parsedSignature.success) {
                        const error =
                            'the registry signature envelope is invalid'
                        yield* store.updateRegistrySource(source.id, {
                            lastSyncedAt: new Date(),
                            lastSyncStatus: 'failed',
                            lastSyncError: error,
                        })
                        yield* store.recordRegistryEvent({
                            sourceId: source.id,
                            action: 'sync',
                            status: 'failed',
                            manifestDigest: digest,
                            signatureStatus: 'invalid',
                            error,
                            actor,
                        })
                        return yield* Effect.fail(
                            new TemplateSignatureInvalid({ reason: error })
                        )
                    }
                    signature = parsedSignature.data
                }
                let signatureStatus:
                    'valid' | 'missing' | 'invalid' | 'unavailable' =
                    signature === null ? 'missing' : 'invalid'
                const signer: string | null = signature?.signer ?? null
                if (signature === null && source.publicKey !== null) {
                    const error =
                        'the registry response carries no signature for a source with a verification key'
                    yield* store.updateRegistrySource(source.id, {
                        lastSyncedAt: new Date(),
                        lastSyncStatus: 'failed',
                        lastSyncError: error,
                    })
                    yield* store.recordRegistryEvent({
                        sourceId: source.id,
                        action: 'sync',
                        status: 'failed',
                        manifestDigest: digest,
                        signatureStatus: 'missing',
                        error,
                        evidence: { dependency: 'verification-key' },
                        actor,
                    })
                    return yield* Effect.fail(
                        new TemplateSignatureInvalid({ reason: error })
                    )
                }
                if (signature !== null) {
                    if (source.publicKey === null) {
                        return yield* failSync(
                            'refused',
                            'verification-key',
                            'the registry source has no public key configured for signature verification',
                            {
                                manifestDigest: digest,
                                signatureStatus: 'unavailable',
                                signer,
                            }
                        )
                    }
                    const key = parsePublicKey(source.publicKey)
                    if (key === null) {
                        return yield* failSync(
                            'refused',
                            'verification-key',
                            'the configured verification key could not be read',
                            {
                                manifestDigest: digest,
                                signatureStatus: 'unavailable',
                                signer,
                            }
                        )
                    }
                    const valid = verifyManifestSignature(
                        manifest,
                        signature,
                        key
                    )
                    if (!valid) {
                        const error =
                            'the registry manifest signature is invalid'
                        yield* store.updateRegistrySource(source.id, {
                            lastSyncedAt: new Date(),
                            lastSyncStatus: 'failed',
                            lastSyncError: error,
                        })
                        yield* store.recordRegistryEvent({
                            sourceId: source.id,
                            action: 'sync',
                            status: 'failed',
                            manifestDigest: digest,
                            signatureStatus: 'invalid',
                            signer,
                            error,
                            actor,
                        })
                        return yield* Effect.fail(
                            new TemplateSignatureInvalid({ reason: error })
                        )
                    }
                    signatureStatus = 'valid'
                }
                const importedExit = yield* Effect.exit(
                    new TemplateRegistryServiceImpl().importManifest({
                        manifest,
                        allowUntrusted: input.allowUntrusted ?? false,
                    })
                )
                if (Exit.isFailure(importedExit)) {
                    const error = 'the registry manifest could not be imported'
                    yield* store.updateRegistrySource(source.id, {
                        lastSyncedAt: new Date(),
                        lastSyncStatus: 'failed',
                        lastSyncError: error,
                    })
                    yield* store.recordRegistryEvent({
                        sourceId: source.id,
                        action: 'sync',
                        status: 'failed',
                        manifestDigest: digest,
                        signatureStatus,
                        signer,
                        error,
                        actor,
                    })
                    return yield* Effect.fail(
                        new ProjectInvalid({ reason: error })
                    )
                }
                const imported = importedExit.value
                const updated = yield* store.updateRegistrySource(source.id, {
                    lastSyncedAt: new Date(),
                    lastSyncStatus: 'succeeded',
                    lastSyncError: null,
                })
                const event = yield* store.recordRegistryEvent({
                    sourceId: source.id,
                    action: 'sync',
                    status: 'succeeded',
                    manifestDigest: digest,
                    signatureStatus,
                    signer,
                    evidence: { imported },
                    actor,
                })
                return {
                    source: updated ?? source,
                    event,
                    imported,
                }
            })
        }

        publishManifest(
            input: TemplateRegistryPublishInput,
            actor: string | null
        ): ReturnType<TemplateRegistryServiceShape['publishManifest']> {
            return Effect.gen(function* () {
                const store = yield* TemplateStore
                const source = yield* store.findRegistrySourceById(
                    input.sourceId
                )
                if (source === null) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'TemplateRegistrySource',
                            id: input.sourceId,
                        })
                    )
                }
                const manifest = templateRegistryManifestSchema.parse(
                    input.manifest
                )
                if (manifest.source.id !== source.id) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `Manifest source "${manifest.source.id}" does not match registry source "${source.id}"`,
                        })
                    )
                }
                const digest = manifestDigestOf(manifest)
                const signing = signingKeyFromEnv()
                if (signing === null) {
                    const error =
                        'TEMPLATE_REGISTRY_SIGNING_KEY is missing or not a valid Ed25519 private key'
                    yield* store.recordRegistryEvent({
                        sourceId: source.id,
                        action: 'publish',
                        status: 'refused',
                        manifestDigest: digest,
                        signatureStatus: 'unavailable',
                        error: `${error} (signing-key)`,
                        evidence: { dependency: 'signing-key' },
                        actor,
                    })
                    return yield* Effect.fail(
                        new TemplateDependencyUnavailable({
                            dependency: 'signing-key',
                            reason: `Registry publish refused: ${error} (signing-key)`,
                        })
                    )
                }
                const payload = Buffer.from(canonicalJson(manifest), 'utf8')
                const signatureValue = edSign(
                    null,
                    payload,
                    signing.key
                ).toString('base64')
                const signer = `ed25519:${signing.fingerprint}`
                const signature: TemplateRegistrySignature = {
                    algorithm: 'ed25519',
                    signer,
                    keyFingerprint: signing.fingerprint,
                    value: signatureValue,
                }
                if (source.publicKey === null) {
                    yield* store.updateRegistrySource(source.id, {
                        publicKey: signing.publicKeyBase64,
                        keyFingerprint: signing.fingerprint,
                    })
                }
                const event = yield* store.recordRegistryEvent({
                    sourceId: source.id,
                    action: 'publish',
                    status: 'succeeded',
                    manifestDigest: digest,
                    signatureStatus: 'valid',
                    signer,
                    evidence: { keyFingerprint: signing.fingerprint },
                    actor,
                })
                return {
                    manifestDigest: digest,
                    envelope: { manifest, signature },
                    event,
                }
            })
        }

        verifySignature(
            input: TemplateRegistryVerifyInput,
            actor: string | null
        ): ReturnType<TemplateRegistryServiceShape['verifySignature']> {
            return Effect.gen(function* () {
                const store = yield* TemplateStore
                const source = yield* store.findRegistrySourceById(
                    input.sourceId
                )
                if (source === null) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'TemplateRegistrySource',
                            id: input.sourceId,
                        })
                    )
                }
                const manifest = templateRegistryManifestSchema.parse(
                    input.manifest
                )
                const digest = manifestDigestOf(manifest)
                if (input.signature === undefined || input.signature === null) {
                    const error = 'the manifest carries no signature'
                    const event = yield* store.recordRegistryEvent({
                        sourceId: source.id,
                        action: 'verify',
                        status: 'failed',
                        manifestDigest: digest,
                        signatureStatus: 'missing',
                        error,
                        actor,
                    })
                    return {
                        valid: false,
                        signatureStatus: 'missing' as const,
                        manifestDigest: digest,
                        signer: null,
                        event,
                    }
                }
                if (source.publicKey === null) {
                    const error =
                        'the registry source has no verification public key configured'
                    yield* store.recordRegistryEvent({
                        sourceId: source.id,
                        action: 'verify',
                        status: 'refused',
                        manifestDigest: digest,
                        signatureStatus: 'unavailable',
                        signer: input.signature.signer ?? null,
                        error: `${error} (verification-key)`,
                        evidence: { dependency: 'verification-key' },
                        actor,
                    })
                    return yield* Effect.fail(
                        new TemplateDependencyUnavailable({
                            dependency: 'verification-key',
                            reason: `Signature verification refused: ${error} (verification-key)`,
                        })
                    )
                }
                const key = parsePublicKey(source.publicKey)
                if (key === null) {
                    const error =
                        'the configured verification key could not be read'
                    yield* store.recordRegistryEvent({
                        sourceId: source.id,
                        action: 'verify',
                        status: 'refused',
                        manifestDigest: digest,
                        signatureStatus: 'unavailable',
                        signer: input.signature.signer ?? null,
                        error: `${error} (verification-key)`,
                        evidence: { dependency: 'verification-key' },
                        actor,
                    })
                    return yield* Effect.fail(
                        new TemplateDependencyUnavailable({
                            dependency: 'verification-key',
                            reason: `Signature verification refused: ${error} (verification-key)`,
                        })
                    )
                }
                const valid = verifyManifestSignature(
                    manifest,
                    input.signature,
                    key
                )
                const event = yield* store.recordRegistryEvent({
                    sourceId: source.id,
                    action: 'verify',
                    status: valid ? 'succeeded' : 'failed',
                    manifestDigest: digest,
                    signatureStatus: valid ? 'valid' : 'invalid',
                    signer: input.signature.signer ?? null,
                    error: valid ? null : 'the manifest signature is invalid',
                    actor,
                })
                return {
                    valid,
                    signatureStatus: valid ? 'valid' : 'invalid',
                    manifestDigest: digest,
                    signer: input.signature.signer ?? null,
                    event,
                }
            })
        }
    }
}
