import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    manifestAppliedChangeSchema,
    manifestPlanSummarySchema,
} from '@deployer/project-contracts'

/**
 * The import screen's contract.
 *
 * File-first preview and apply do NOT need a provider token: the browser (or
 * another client) sends the file text and the BFF maps it with
 * `@deployer/deployer-config`. `live` is the optional token-backed read.
 *
 * `apply` is the only procedure with effects. It must re-parse the YAML on the
 * server, call the project manifest `plan`, and pass the returned hash to
 * `apply`; a hash that moved is refused. The screen shows the plan, cutover and
 * rollback before a human confirms the hash.
 */

export const IMPORT_CONFIG_SOURCES = [
    'compose',
    'coolify',
    'dokploy',
    'heroku',
    'render',
    'vercel',
    'fly',
] as const
export const importConfigSourceSchema = z.enum(IMPORT_CONFIG_SOURCES)

export const IMPORT_CONFIG_PROVIDERS = [
    'heroku',
    'render',
    'vercel',
    'fly',
] as const
export const importConfigProviderSchema = z.enum(IMPORT_CONFIG_PROVIDERS)

export const importConfigWarningSchema = z.object({
    code: z.string(),
    path: z.string(),
    message: z.string(),
})
export type ImportConfigWarning = z.output<typeof importConfigWarningSchema>

export const importConfigNeedsValueSchema = z.object({
    service: z.string(),
    key: z.string(),
    path: z.string(),
    secret: z.boolean(),
    reason: z.string(),
})
export type ImportConfigNeedsValue = z.output<
    typeof importConfigNeedsValueSchema
>

export const importConfigPlanSummarySchema = z.object({
    create: z.int().nonnegative(),
    update: z.int().nonnegative(),
    noOp: z.int().nonnegative(),
    blocked: z.int().nonnegative(),
    risk: z.int().nonnegative(),
})
export type ImportConfigPlanSummary = z.output<
    typeof importConfigPlanSummarySchema
>

export const importConfigPhaseSchema = z.enum([
    'project',
    'group',
    'service',
    'environment-variable',
    'dependency',
])

export const importConfigApplyStepSchema = z.object({
    order: z.int().nonnegative(),
    phase: importConfigPhaseSchema,
    action: z.enum(['create', 'update', 'no-op']),
    target: z.string(),
    reason: z.string(),
    blockedBy: z.array(z.string()),
    parallelGroup: z.string().optional(),
})
export type ImportConfigApplyStep = z.output<typeof importConfigApplyStepSchema>

export const importConfigCutoverStepSchema = z.object({
    order: z.int().nonnegative(),
    action: z.enum([
        'create',
        'verify',
        'shift-traffic',
        'observe',
        'nothing-to-cut-over',
    ]),
    target: z.string(),
    reason: z.string(),
})
export type ImportConfigCutoverStep = z.output<
    typeof importConfigCutoverStepSchema
>

export const importConfigRollbackStepSchema = z.object({
    order: z.int().nonnegative(),
    action: z.enum([
        'plan',
        'apply',
        'verify',
        'shift-traffic',
        'delete-service',
        'delete-group',
        'delete-project',
        'observe',
    ]),
    target: z.string(),
    reason: z.string(),
})
export type ImportConfigRollbackStep = z.output<
    typeof importConfigRollbackStepSchema
>

export const importConfigApplyPlanSchema = z.object({
    apiVersion: z.literal('deployer/v1'),
    kind: z.literal('ImportApplyPlan'),
    planHash: z.string().min(1),
    steps: z.array(importConfigApplyStepSchema),
    summary: importConfigPlanSummarySchema,
    cutover: z.object({
        statement: z.string(),
        steps: z.array(importConfigCutoverStepSchema),
    }),
    rollback: z.object({
        strategy: z.enum(['reapply-previous-manifest', 'manual-cleanup']),
        previousManifestYaml: z.string().nullable(),
        previousManifestHash: z.string().nullable(),
        steps: z.array(importConfigRollbackStepSchema),
        irreversible: z.array(z.string()),
    }),
    risk: z.array(
        z.object({
            code: z.string(),
            path: z.string(),
            message: z.string(),
        })
    ),
})
export type ImportConfigApplyPlan = z.output<typeof importConfigApplyPlanSchema>

// ── preview ─────────────────────────────────────────────────────────────────

export const importConfigPreviewInputSchema = z.object({
    source: importConfigSourceSchema,
    text: z.string().min(1).max(1_000_000),
    projectName: z.string().trim().min(1).max(100).optional(),
    groupName: z.string().trim().min(1).max(100).optional(),
    repository: z.string().trim().min(1).max(500).optional(),
})
export type ImportConfigPreviewInput = z.output<
    typeof importConfigPreviewInputSchema
>

export const importConfigPreviewOutputSchema = z.object({
    yaml: z.string().min(1),
    plan: importConfigPlanSummarySchema,
    warnings: z.array(importConfigWarningSchema),
    needsValue: z.array(importConfigNeedsValueSchema),
    applyPlan: importConfigApplyPlanSchema,
})
export type ImportConfigPreviewOutput = z.output<
    typeof importConfigPreviewOutputSchema
>

// ── apply ───────────────────────────────────────────────────────────────────

export const importConfigApplyInputSchema = z.object({
    projectId: z.uuid(),
    source: importConfigSourceSchema,
    /** The generated YAML the human reviewed. Re-parsed on the server. */
    yaml: z.string().min(1).max(1_000_000),
    /** The hash confirmed on the preview; a moved hash is refused. */
    expectedPlanHash: z.string().min(1),
    /** Snapshot for the rollback plan; null/absent means manual cleanup. */
    previousManifestYaml: z.string().nullable().optional(),
})
export type ImportConfigApplyInput = z.output<
    typeof importConfigApplyInputSchema
>

export const importConfigApplyOutputSchema = z.object({
    applied: z.array(manifestAppliedChangeSchema),
    planHash: z.string().min(1),
    summary: manifestPlanSummarySchema,
    rollback: z.object({
        previousManifestYaml: z.string().nullable(),
        steps: z.array(importConfigRollbackStepSchema),
    }),
    cutoverSteps: z.array(importConfigCutoverStepSchema),
})
export type ImportConfigApplyOutput = z.output<
    typeof importConfigApplyOutputSchema
>

// ── live (optional token mode) ──────────────────────────────────────────────

export const importConfigLiveInputSchema = z.object({
    provider: importConfigProviderSchema,
    /** Write-only: never persisted, never logged, never returned. */
    token: z.string().min(1).max(8_192),
    appName: z.string().trim().min(1).max(200).optional(),
})
export type ImportConfigLiveInput = z.output<typeof importConfigLiveInputSchema>

export const importConfigLiveOutputSchema = z.object({
    yaml: z.string().min(1),
    warnings: z.array(importConfigWarningSchema),
    needsValue: z.array(importConfigNeedsValueSchema),
    applyPlan: importConfigApplyPlanSchema,
})
export type ImportConfigLiveOutput = z.output<
    typeof importConfigLiveOutputSchema
>

const previewOps = standard.zod(
    importConfigPreviewOutputSchema,
    'servicesImportPreview'
)
export const importConfigPreviewContract = previewOps
    .create()
    .summary('Preview a provider file as deployer.yaml (no token, no effects)')
    .path('/services/import/preview')
    .input((b) => b.body(importConfigPreviewInputSchema))
    .output(importConfigPreviewOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const applyOps = standard.zod(
    importConfigApplyOutputSchema,
    'servicesImportApply'
)
export const importConfigApplyContract = applyOps
    .create()
    .summary(
        'Apply a reviewed import through the project manifest plan/apply surface'
    )
    .path('/services/import/apply')
    .input((b) => b.body(importConfigApplyInputSchema))
    .output(importConfigApplyOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const liveOps = standard.zod(importConfigLiveOutputSchema, 'servicesImportLive')
export const importConfigLiveContract = liveOps
    .create()
    .summary('Read a provider configuration with an API token (optional)')
    .path('/services/import/live')
    .input((b) => b.body(importConfigLiveInputSchema))
    .output(importConfigLiveOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Mounted under `services`; keeps `orpc.services.importConfig.*` screen-shaped. */
export const importConfigContract = oc.router({
    preview: importConfigPreviewContract,
    apply: importConfigApplyContract,
    live: importConfigLiveContract,
})

export type ImportConfigContract = typeof importConfigContract
