import z from 'zod/v4'

import {
    templateConfigSchema,
    templateKindSchema,
    templateScopeSchema,
    templateStatusSchema,
    templateVersionSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    templateTrustSchema,
    templateVersionConfigManifestSchema,
} from './versioning'

const nonEmptyString = z.string().min(1)

/**
 * The template registry manifest (`deployer.template-registry/v1`).
 *
 * ── WHY A SEPARATE DOCUMENT FROM `deployer/v1` ──────────────────────────────
 * A registry ships templates, not a project. It carries the same
 * `apiVersion`/`kind` envelope so a hand-edited file has one shape to learn, but
 * the payload is a source and its templates. The name is deliberately prefixed:
 * the fleet domain already owns an OCI `registryManifestSchema`, and these two
 * documents must never be confused in a type import.
 *
 * `apiVersion` is a literal. A v2 payload is a NEW literal in a new module, never
 * a silent widening: this is public contract surface a registry publishes
 * against.
 */
export const TEMPLATE_REGISTRY_API_VERSION =
    'deployer.template-registry/v1' as const

export const templateRegistrySourceSchema = z
    .object({
        id: nonEmptyString,
        name: nonEmptyString,
        url: z.url().nullable(),
        trust: templateTrustSchema,
    })
    .strict()
export type TemplateRegistrySource = z.infer<
    typeof templateRegistrySourceSchema
>

export const templateRegistryVersionSchema = z
    .object({
        version: templateVersionSchema,
        config: templateConfigSchema,
        releasedAt: z.iso.datetime().nullable().default(null),
        changelog: z.string().nullable().default(null),
        breaking: z.boolean().default(false),
        deprecated: z.boolean().default(false),
        installable: z.boolean().default(true),
        /** What changed between this version and the one before it, if known. */
        configManifest: templateVersionConfigManifestSchema.optional(),
    })
    .strict()
export type TemplateRegistryVersion = z.infer<
    typeof templateRegistryVersionSchema
>

export const templateRegistryTemplateSchema = z
    .object({
        key: nonEmptyString,
        name: nonEmptyString,
        description: z.string().nullable().default(null),
        kind: templateKindSchema,
        scope: templateScopeSchema.default('global'),
        status: templateStatusSchema.default('active'),
        isSystem: z.boolean().default(false),
        metadata: z.record(z.string(), z.unknown()).default({}),
        versions: z.array(templateRegistryVersionSchema).min(1),
    })
    .strict()
export type TemplateRegistryTemplate = z.infer<
    typeof templateRegistryTemplateSchema
>

export const templateRegistryManifestSchema = z
    .object({
        apiVersion: z.literal(TEMPLATE_REGISTRY_API_VERSION),
        kind: z.literal('TemplateRegistry').default('TemplateRegistry'),
        source: templateRegistrySourceSchema,
        templates: z.array(templateRegistryTemplateSchema).min(1),
    })
    .strict()
export type TemplateRegistryManifest = z.infer<
    typeof templateRegistryManifestSchema
>

/** What the registry screen lists: where a source is and how much it carries. */
export const templateRegistryManifestSummarySchema = z.object({
    source: templateRegistrySourceSchema,
    templateCount: z.int().nonnegative(),
    versionCount: z.int().nonnegative(),
    importedAt: z.iso.datetime().nullable(),
    isDefault: z.boolean(),
})
export type TemplateRegistryManifestSummary = z.infer<
    typeof templateRegistryManifestSummarySchema
>

/**
 * What the service will import without an explicit override. `note` is shown
 * verbatim so the screen never has to invent a policy sentence.
 */
export const templateRegistryTrustPolicySchema = z.object({
    mode: z.enum(['trusted-only', 'allow-untrusted']),
    allowUntrustedImport: z.boolean(),
    note: z.string(),
})
export type TemplateRegistryTrustPolicy = z.infer<
    typeof templateRegistryTrustPolicySchema
>

export const templateRegistryManifestListResultSchema = z.object({
    manifests: z.array(templateRegistryManifestSummarySchema),
    policy: templateRegistryTrustPolicySchema,
})
export type TemplateRegistryManifestListResult = z.infer<
    typeof templateRegistryManifestListResultSchema
>

export const templateRegistryManifestImportInputSchema = z.object({
    manifest: templateRegistryManifestSchema,
    /** The caller's explicit opt-in for a manifest whose source is untrusted. */
    allowUntrusted: z.boolean().default(false),
})
export type TemplateRegistryManifestImportInput = z.input<
    typeof templateRegistryManifestImportInputSchema
>

export const templateRegistryManifestImportResultSchema = z.object({
    sourceId: nonEmptyString,
    trust: templateTrustSchema,
    templates: z.int().nonnegative(),
    versions: z.int().nonnegative(),
    inserted: z.int().nonnegative(),
    updated: z.int().nonnegative(),
})
export type TemplateRegistryManifestImportResult = z.infer<
    typeof templateRegistryManifestImportResultSchema
>

const templateRegistryManifestListOps = standard.zod(
    templateRegistryManifestListResultSchema,
    'templateRegistryManifestList'
)
const templateRegistryManifestImportOps = standard.zod(
    templateRegistryManifestImportResultSchema,
    'templateRegistryManifestImport'
)

/** GET /templates/registry/manifests — imported registry sources and the policy. */
export const templateListRegistryManifestsContract =
    templateRegistryManifestListOps
        .list()
        .path('/registry/manifests')
        .input(z.object({}).optional())
        .output(templateRegistryManifestListResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

/** POST /templates/registry/manifests/import — ingest one registry manifest. */
export const templateImportRegistryManifestContract =
    templateRegistryManifestImportOps
        .create()
        .path('/registry/manifests/import')
        .input((b) => b.body(templateRegistryManifestImportInputSchema))
        .output(templateRegistryManifestImportResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

// ── G07-F5: persisted registry trust, sync, publish and signature verification ──

export const templateRegistrySourceRecordSchema = z.object({
    id: nonEmptyString,
    name: nonEmptyString,
    url: z.url().nullable(),
    trust: templateTrustSchema,
    publicKey: z.string().nullable(),
    keyFingerprint: z.string().nullable(),
    lastSyncedAt: z.iso.datetime().nullable(),
    lastSyncStatus: z.enum(['succeeded', 'failed', 'refused']).nullable(),
    lastSyncError: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type TemplateRegistrySourceRecord = z.infer<
    typeof templateRegistrySourceRecordSchema
>

export const templateRegistryCreateSourceInputSchema = z.object({
    id: nonEmptyString,
    name: nonEmptyString,
    url: z.url().nullable().optional(),
    trust: templateTrustSchema.default('trusted'),
    publicKey: z.string().min(1).nullable().optional(),
})
export type TemplateRegistryCreateSourceInput = z.input<
    typeof templateRegistryCreateSourceInputSchema
>

export const templateRegistryUpdateSourceInputSchema = z.object({
    id: nonEmptyString,
    name: nonEmptyString.optional(),
    url: z.url().nullable().optional(),
    trust: templateTrustSchema.optional(),
    publicKey: z.string().min(1).nullable().optional(),
})
export type TemplateRegistryUpdateSourceInput = z.input<
    typeof templateRegistryUpdateSourceInputSchema
>

export const templateRegistrySourceDeleteInputSchema = z.object({
    sourceId: nonEmptyString,
})

export const templateRegistrySignatureSchema = z.object({
    algorithm: z.literal('ed25519'),
    signer: z.string().nullable().optional(),
    keyFingerprint: z.string().nullable().optional(),
    /** Base64 Ed25519 signature over the canonical JSON manifest. */
    value: z.string().min(1),
})
export type TemplateRegistrySignature = z.infer<
    typeof templateRegistrySignatureSchema
>

export const templateRegistrySignedEnvelopeSchema = z.object({
    manifest: templateRegistryManifestSchema,
    signature: templateRegistrySignatureSchema,
})
export type TemplateRegistrySignedEnvelope = z.infer<
    typeof templateRegistrySignedEnvelopeSchema
>

export const templateRegistryEventSchema = z.object({
    id: z.uuid(),
    sourceId: nonEmptyString,
    action: z.enum(['sync', 'publish', 'verify']),
    status: z.enum(['succeeded', 'failed', 'refused']),
    manifestDigest: z.string().nullable(),
    signatureStatus: z
        .enum(['valid', 'invalid', 'missing', 'unavailable'])
        .nullable(),
    signer: z.string().nullable(),
    error: z.string().nullable(),
    evidence: z.record(z.string(), z.unknown()).nullable(),
    actor: z.string().nullable(),
    createdAt: z.iso.datetime(),
})
export type TemplateRegistryEvent = z.infer<typeof templateRegistryEventSchema>

export const templateRegistrySourceListResultSchema = z.object({
    sources: z.array(templateRegistrySourceRecordSchema),
})
export type TemplateRegistrySourceListResult = z.infer<
    typeof templateRegistrySourceListResultSchema
>

export const templateRegistryEventListInputSchema = z.object({
    sourceId: nonEmptyString.optional(),
})
export type TemplateRegistryEventListInput = z.input<
    typeof templateRegistryEventListInputSchema
>

export const templateRegistryEventListResultSchema = z.object({
    events: z.array(templateRegistryEventSchema),
})
export type TemplateRegistryEventListResult = z.infer<
    typeof templateRegistryEventListResultSchema
>

export const templateRegistrySyncSourceInputSchema = z.object({
    sourceId: nonEmptyString,
    allowUntrusted: z.boolean().default(false),
})
export type TemplateRegistrySyncSourceInput = z.input<
    typeof templateRegistrySyncSourceInputSchema
>

export const templateRegistrySyncSourceResultSchema = z.object({
    source: templateRegistrySourceRecordSchema,
    event: templateRegistryEventSchema,
    imported: templateRegistryManifestImportResultSchema.nullable(),
})
export type TemplateRegistrySyncSourceResult = z.infer<
    typeof templateRegistrySyncSourceResultSchema
>

export const templateRegistryPublishInputSchema = z.object({
    sourceId: nonEmptyString,
    manifest: templateRegistryManifestSchema,
})
export type TemplateRegistryPublishInput = z.input<
    typeof templateRegistryPublishInputSchema
>

export const templateRegistryPublishResultSchema = z.object({
    manifestDigest: z.string(),
    envelope: templateRegistrySignedEnvelopeSchema,
    event: templateRegistryEventSchema,
})
export type TemplateRegistryPublishResult = z.infer<
    typeof templateRegistryPublishResultSchema
>

export const templateRegistryVerifyInputSchema = z.object({
    sourceId: nonEmptyString,
    manifest: templateRegistryManifestSchema,
    signature: templateRegistrySignatureSchema.nullable().optional(),
})
export type TemplateRegistryVerifyInput = z.input<
    typeof templateRegistryVerifyInputSchema
>

export const templateRegistryVerifyResultSchema = z.object({
    valid: z.boolean(),
    signatureStatus: z.enum(['valid', 'invalid', 'missing', 'unavailable']),
    manifestDigest: z.string(),
    signer: z.string().nullable(),
    event: templateRegistryEventSchema,
})
export type TemplateRegistryVerifyResult = z.infer<
    typeof templateRegistryVerifyResultSchema
>

const templateRegistrySourceListOps = standard.zod(
    templateRegistrySourceListResultSchema,
    'templateRegistrySourceList'
)
const templateRegistrySourceOps = standard.zod(
    templateRegistrySourceRecordSchema,
    'templateRegistrySource'
)
const templateRegistryEventListOps = standard.zod(
    templateRegistryEventListResultSchema,
    'templateRegistryEventList'
)
const templateRegistrySyncOps = standard.zod(
    templateRegistrySyncSourceResultSchema,
    'templateRegistrySyncSource'
)
const templateRegistryPublishOps = standard.zod(
    templateRegistryPublishResultSchema,
    'templateRegistryPublish'
)
const templateRegistryVerifyOps = standard.zod(
    templateRegistryVerifyResultSchema,
    'templateRegistryVerify'
)

export const templateListRegistrySourcesContract = templateRegistrySourceListOps
    .list()
    .path('/registry/sources')
    .input(z.object({}).optional())
    .output(templateRegistrySourceListResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const templateCreateRegistrySourceContract = templateRegistrySourceOps
    .create()
    .path('/registry/sources')
    .input((b) => b.body(templateRegistryCreateSourceInputSchema))
    .output(templateRegistrySourceRecordSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const templateUpdateRegistrySourceContract = templateRegistrySourceOps
    .update()
    .path('/registry/sources/update')
    .input((b) => b.body(templateRegistryUpdateSourceInputSchema))
    .output(templateRegistrySourceRecordSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const templateDeleteRegistrySourceContract = templateRegistrySourceOps
    .delete()
    .path('/registry/sources/delete')
    .input((b) => b.body(templateRegistrySourceDeleteInputSchema))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const templateListRegistryEventsContract = templateRegistryEventListOps
    .list()
    .path('/registry/events')
    .input((b) => b.query(templateRegistryEventListInputSchema))
    .output(templateRegistryEventListResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const templateSyncRegistrySourceContract = templateRegistrySyncOps
    .create()
    .path('/registry/sources/sync')
    .input((b) => b.body(templateRegistrySyncSourceInputSchema))
    .output(templateRegistrySyncSourceResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const templatePublishRegistryManifestContract =
    templateRegistryPublishOps
        .create()
        .path('/registry/publish')
        .input((b) => b.body(templateRegistryPublishInputSchema))
        .output(templateRegistryPublishResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const templateVerifyRegistrySignatureContract = templateRegistryVerifyOps
    .create()
    .path('/registry/verify')
    .input((b) => b.body(templateRegistryVerifyInputSchema))
    .output(templateRegistryVerifyResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
