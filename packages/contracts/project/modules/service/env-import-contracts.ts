import { oc } from '@orpc/contract'
import * as z from 'zod'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import type { EnvImportItemState } from './env-import'

/**
 * `.env` import + bulk delete procedures (E07 feature 3).
 *
 * The PARSER is the pure grammar in `./env-import`; these schemas are only
 * the wire shapes. Two guarantees live here:
 *
 * - the PREVIEW output carries no value at all — not the incoming plaintext
 *   (the caller pasted it) and never the stored one. A stored secret is
 *   compared server-side from its decrypted row and reported only as
 *   `changed` / `unchanged`;
 * - `apply` takes the pasted text AGAIN plus the confirmed keys, so the
 *   server re-parses the exact blob the operator previewed and refuses (in
 *   the message, by key) any confirmed key that is invalid or absent from
 *   it — nothing is silently dropped. Writes happen in one transaction.
 *
 * Delete refusal: `delete` fails as a `CONFLICT` domain error whose tag is
 * `VariableReferenced` and whose message starts `VARIABLE_REFERENCED:` and
 * names every referrer — the whole request is refused, no partial delete.
 */

export const envImportTextSchema = z.string().max(1_000_000)

export const envImportItemSchema = z.object({
    key: z.string(),
    line: z.number().int().positive(),
    state: z.enum(['new', 'changed', 'unchanged', 'invalid']),
    isSecret: z.boolean(),
    existingId: z.string().nullable(),
    existingScope: z.enum(['service', 'environment']).nullable(),
})

export const envImportInvalidLineSchema = z.object({
    line: z.number().int().positive(),
    text: z.string(),
    reason: z.string(),
})

export const envImportSummarySchema = z.object({
    total: z.number().int().nonnegative(),
    new: z.number().int().nonnegative(),
    changed: z.number().int().nonnegative(),
    unchanged: z.number().int().nonnegative(),
    invalid: z.number().int().nonnegative(),
})

export const envImportPreviewOutputSchema = z.object({
    items: z.array(envImportItemSchema),
    invalid: z.array(envImportInvalidLineSchema),
    duplicates: z.array(z.string()),
    summary: envImportSummarySchema,
})

export const envImportApplyBodySchema = z.object({
    text: envImportTextSchema,
    /** The keys the operator confirmed in the dry-run, and only those. */
    keys: z.array(z.string().min(1)).min(1).max(500),
})

export const envImportApplyOutputSchema = z.object({
    /** New service rows created (including a service override of a shared row). */
    added: z.number().int().nonnegative(),
    /** Existing service rows whose value changed. */
    updated: z.number().int().nonnegative(),
    /** Confirmed keys already at the incoming value; nothing was written. */
    skipped: z.number().int().nonnegative(),
})

export const envImportReferrerSchema = z.object({
    /** The referring service's name, or `Environment` for a shared-layer row. */
    serviceName: z.string(),
    serviceId: z.string().nullable(),
    /** The referring variable's key (`key` on its own row). */
    key: z.string(),
})

export const envImportDeletePreviewItemSchema = z.object({
    id: z.string(),
    key: z.string(),
    blocked: z.boolean(),
    referrers: z.array(envImportReferrerSchema),
})

export const envImportDeletePreviewOutputSchema = z.object({
    items: z.array(envImportDeletePreviewItemSchema),
})

export const envImportDeleteBodySchema = z.object({
    variableIds: z.array(z.uuid()).min(1).max(500),
})

export const envImportDeleteOutputSchema = z.object({
    deleted: z.number().int().nonnegative(),
    keys: z.array(z.string()),
})

export type EnvImportPreviewOutput = z.output<
    typeof envImportPreviewOutputSchema
>
export type EnvImportApplyOutput = z.output<typeof envImportApplyOutputSchema>
export type EnvImportDeletePreviewOutput = z.output<
    typeof envImportDeletePreviewOutputSchema
>
export type EnvImportDeleteOutput = z.output<typeof envImportDeleteOutputSchema>
export type EnvImportState = EnvImportItemState

const previewOps = standard.zod(
    envImportPreviewOutputSchema,
    'serviceVariablesImportPreview'
)
export const serviceVariablesImportPreviewContract = previewOps
    .create()
    .summary(
        'Dry-run a pasted .env blob against the stored rows; writes nothing'
    )
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('serviceId', z.uuid())}/environments/${p('environmentId', z.uuid())}/variables/import/preview`
            )
            .body(z.object({ text: envImportTextSchema }))
    )
    .output(envImportPreviewOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const applyOps = standard.zod(
    envImportApplyOutputSchema,
    'serviceVariablesImportApply'
)
export const serviceVariablesImportApplyContract = applyOps
    .create()
    .summary(
        'Write only the confirmed keys of a pasted .env blob, in one transaction'
    )
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('serviceId', z.uuid())}/environments/${p('environmentId', z.uuid())}/variables/import/apply`
            )
            .body(envImportApplyBodySchema)
    )
    .output(envImportApplyOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const deletePreviewOps = standard.zod(
    envImportDeletePreviewOutputSchema,
    'serviceVariablesDeletePreview'
)
export const serviceVariablesDeletePreviewContract = deletePreviewOps
    .create()
    .summary('Show what a bulk delete would remove and who still references it')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('serviceId', z.uuid())}/environments/${p('environmentId', z.uuid())}/variables/delete/preview`
            )
            .body(envImportDeleteBodySchema)
    )
    .output(envImportDeletePreviewOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const deleteOps = standard.zod(
    envImportDeleteOutputSchema,
    'serviceVariablesDelete'
)
export const serviceVariablesDeleteContract = deleteOps
    .create()
    .summary(
        'Delete the selected variables in one transaction, or refuse whole'
    )
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('serviceId', z.uuid())}/environments/${p('environmentId', z.uuid())}/variables/delete`
            )
            .body(envImportDeleteBodySchema)
    )
    .output(envImportDeleteOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceVariablesImportContract = oc.router({
    preview: serviceVariablesImportPreviewContract,
    apply: serviceVariablesImportApplyContract,
    previewDelete: serviceVariablesDeletePreviewContract,
    delete: serviceVariablesDeleteContract,
})
