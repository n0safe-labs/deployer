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
