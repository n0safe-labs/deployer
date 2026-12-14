import z from 'zod/v4'

import {
    deploymentTemplateSchema,
    templateCompatibilityValidationResultSchema,
    templateInstallationSchema,
    templateNodeFactsSchema,
    templateValidationResultSchema,
    templateVersionMigrationListResultSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    templateConfigViewSchema,
    templateCreatesSchema,
    templateParameterSchema,
    templateVerificationSummarySchema,
    templateVersionConfigManifestSchema,
    templateVersionDescriptorSchema,
} from '@deployer/project-contracts/modules/template/index'

/**
 * Which facts the compatibility verdict was evaluated against.
 *
 * `server-facts` is reserved for the day the platform reports node
 * architecture/engine/images; `operator-what-if` means the caller supplied the
 * facts for a preview, and those facts never gate an install.
 */
export const templateDetailCompatibilitySourceSchema = z.enum([
    'server-facts',
    'operator-what-if',
    'none',
])
export type TemplateDetailCompatibilitySource = z.infer<
    typeof templateDetailCompatibilitySourceSchema
>

export const templateDetailSectionSchema = z.enum([
    'installations',
    'migrations',
    'validation',
    'installCompatibility',
    'compatibility',
    'versions',
    'verification',
])
export type TemplateDetailSection = z.infer<typeof templateDetailSectionSchema>

/**
 * One template detail read: the row, its installations, the version registry,
 * its validation and its compatibility.
 *
 * ── WHY ONE PAYLOAD ─────────────────────────────────────────────────────────
 * The detail page needs all five, and five browser reads each paid the edge hop
 * and its own deadline. The edge composes them concurrently and degrades per
 * section: the template row is required (a 404 stays a 404), while a failed
 * validation or compatibility read is named in `notChecked` instead of blanking
 * the screen.
 *
 * `target` is the what-if input of the facts panel. It is deliberately NOT part
 * of `template.install`: operator-typed facts cannot prove a host's architecture.
 */
export const templateDetailSchema = z.object({
    template: deploymentTemplateSchema,
    installations: z.array(templateInstallationSchema),
    migrations: templateVersionMigrationListResultSchema,
    /** The stored rows of this key: the version timeline the picker shows. */
    versions: z.array(templateVersionDescriptorSchema).default([]),
    /** The config delta between consecutive versions. */
    versionManifests: z.array(templateVersionConfigManifestSchema).default([]),
    /** The install form: env defaults, required/generated/editable keys. */
    config: templateConfigViewSchema,
    /**
     * The marketplace v2 parameters the install form is generated from,
     * derived from the stored row by the project contract's helper.
     */
    parameters: z.array(templateParameterSchema).default([]),
    /** The real resources an install of this version creates. */
    creates: templateCreatesSchema.default({ resources: [] }),
    /**
     * The latest verification verdict for this template's version. A failed
     * verification read degrades to the unverified summary (also the schema
     * default) and is named in `notChecked` — never a blanked detail screen.
     */
    verification: templateVerificationSummarySchema.default({
        state: 'unverified',
        version: null,
        checkedAt: null,
        evidence: null,
    }),
    validation: templateValidationResultSchema.nullable(),
    /**
     * The install gate's own verdict: server-sourced facts only, never the
     * what-if `target`. The screen shows it as install eligibility.
     */
    installCompatibility:
        templateCompatibilityValidationResultSchema.nullable(),
    /**
     * The what-if verdict against `target`. It is a preview; it never decides an
     * install. Equal to `installCompatibility` when no target was supplied.
     */
    compatibility: templateCompatibilityValidationResultSchema.nullable(),
    compatibilitySource: templateDetailCompatibilitySourceSchema,
    /** Sections whose read failed. Section names only — never an error message. */
    notChecked: z.array(templateDetailSectionSchema).default([]),
})
export type TemplateDetail = z.infer<typeof templateDetailSchema>

export const templateDetailInputSchema = z
    .object({
        /** What-if facts from the panel; absent means "use server facts only". */
        target: templateNodeFactsSchema.optional(),
    })
    .default({})
export type TemplateDetailInput = z.input<typeof templateDetailInputSchema>

const templateDetailOps = standard.zod(templateDetailSchema, 'templateDetail')

export const templateDetailContract = templateDetailOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('templateId', z.uuid())}/detail`)
            .body(templateDetailInputSchema)
    )
    .output(templateDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
