import z from 'zod/v4'
import { mockEngineSchema } from '../service/mock-config.schema'

/**
 * How a preview dependency's DATA is provisioned (FEAT-009 / IDEA-047).
 *  - staging: reuse the dependency's staging database (no copy, shared data).
 *  - empty:   create an empty database owned by this preview.
 *  - seeded:  create one from a schema or the latest backup.
 */
export const previewDatabaseStrategySchema = z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('staging') }),
    z.object({ mode: z.literal('empty') }),
    z.object({
        mode: z.literal('seeded'),
        seed: z.discriminatedUnion('kind', [
            z.object({ kind: z.literal('schema') }),
            z.object({
                kind: z.literal('backup'),
                /** Backup id; the latest completed backup when omitted. */
                backupId: z.string().min(1).optional(),
            }),
        ]),
    }),
])
export type PreviewDatabaseStrategy = z.infer<
    typeof previewDatabaseStrategySchema
>

/**
 * PREVIEW SOURCE TEMPLATE — per-service declaration of how a preview of THIS
 * service resolves its backend dependencies.
 *
 * The modes map onto the chained-link model, and onto the reuse/create axis
 * that PROJ-164 asks for:
 *  - shared:          REUSE a long-lived service (`targetServiceId`, optional
 *                     `targetEnvironment`). Nothing is created or torn down.
 *  - staging:         REUSE the dependency's staging instance.
 *  - isolated:        CREATE one per preview; it lives as long as the preview
 *                     (teardown with the preview, on merge/close/TTL).
 *  - ephemeral:       CREATE per run and DESTROY with the run (teardown with
 *                     the deployment, never left running between deploys).
 *  - external:        LINK an external URL/credential; nothing is created.
 *  - linked-preview:  legacy alias of `isolated` — recurse into the dependency's
 *                     own preview policy.
 *  - fixed:           legacy form of `staging`/`shared` with an explicit
 *                     environment.
 *  - mock:            STOP — replace the dependency with a mock implementing
 *                     the same contract (spec-driven OR DI-style code mock).
 *  - derive:          STOP — resolve the environment from a runtime input key
 *                     (e.g. pullRequestNumber), fallback if absent.
 */
export const previewBackendResolutionSchema = z.discriminatedUnion('mode', [
    z.object({
        mode: z.literal('shared'),
        /** Service (id or name) whose long-lived instance is reused. Defaults to the dependency itself. */
        targetServiceId: z.string().min(1).optional(),
        /**
         * Environment of the reused instance. Defaults to the consumer's own
         * environment. A free-form name (environments are not limited to the
         * four legacy names), not `envNameSchema`.
         */
        targetEnvironment: z.string().min(1).optional(),
    }),
    z.object({
        mode: z.literal('staging'),
        database: previewDatabaseStrategySchema.optional(),
    }),
    z.object({
        mode: z.literal('isolated'),
        database: previewDatabaseStrategySchema.optional(),
    }),
    z.object({
        mode: z.literal('ephemeral'),
        database: previewDatabaseStrategySchema.optional(),
    }),
    z.object({
        mode: z.literal('external'),
        url: z.url(),
        /** Credential reference resolved at run time; never a plaintext secret. */
        credentialRef: z.string().min(1).optional(),
    }),
    z.object({ mode: z.literal('linked-preview') }),
    z.object({
        mode: z.literal('fixed'),
        targetEnvironment: z.string().min(1),
    }),
    z.object({
        mode: z.literal('mock'),
        /** Reference to a mock service (by service id or name) implementing the contract. */
        mockRef: z.string().min(1),
        /** Optional engine hint when auto-creating a spec-driven mock. */
        engine: mockEngineSchema.optional(),
    }),
    z.object({
        mode: z.literal('derive'),
        fromInputKey: z.string().min(1),
        fallbackEnvironment: z.string().min(1),
    }),
])
export type PreviewBackendResolution = z.infer<
    typeof previewBackendResolutionSchema
>

/**
 * A service the preview should spin up alongside this one, with an explicit
 * per-linked-service resolution override (Railway Focused-PR / compose
 * profiles style). Each entry follows the same resolution vocabulary.
 */
export const previewLinkedServiceSchema = z
    .object({
        /** Sub-service id or name to include in this preview. */
        serviceId: z.string().min(1),
        /**
         * How THIS linked service resolves:
         *  - inherit:   follow the linked service's own preview template (default).
         *  - shared:    reuse a long-lived instance (nothing created).
         *  - staging:   reuse the linked service's staging instance (nothing created).
         *  - isolated:  create one per preview, teardown with the preview.
         *  - ephemeral: create per run, teardown with the run.
         *  - external:  link an external URL/credential (nothing created).
         *  - mock:      replace it with a mock (mockRef applies).
         *  - fixed:     legacy form of shared/staging (fixedEnvironment applies).
         */
        mode: z
            .enum([
                'inherit',
                'shared',
                'staging',
                'isolated',
                'ephemeral',
                'external',
                'mock',
                'fixed',
            ])
            .default('inherit'),
        mockRef: z.string().min(1).optional(),
        /** Free-form environment name (environments are not a fixed enum). */
        fixedEnvironment: z.string().min(1).optional(),
        /**
         * Env var in the CONSUMER that receives the link, e.g. `DATABASE_URL`.
         * The value is a ref (`${{dep.<name>.url}}`), never a plaintext URL or
         * credential — the env resolver substitutes it at run time.
         */
        envVar: z
            .string()
            .regex(
                /^[A-Z][A-Z0-9_]*$/,
                'envVar must be an UPPER_SNAKE_CASE key'
            )
            .optional(),
        /** How the linked dependency's data is provisioned. */
        database: previewDatabaseStrategySchema.optional(),
        /** External links: where it lives. */
        externalUrl: z.url().optional(),
        /** External links: credential reference resolved at run time (never plaintext). */
        credentialRef: z.string().min(1).optional(),
    })
    .strict()
    .superRefine((value, ctx) => {
        if (value.mode === 'external' && !value.externalUrl) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['externalUrl'],
                message: 'mode=external requires externalUrl',
            })
        }
        if (value.mode === 'mock' && !value.mockRef) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['mockRef'],
                message: 'mode=mock requires mockRef',
            })
        }
    })
export type PreviewLinkedService = z.infer<typeof previewLinkedServiceSchema>

export const previewSourceTemplateSchema = z
    .object({
        /** How the preview chooses its backend dependency. */
        backendResolution: previewBackendResolutionSchema.default({
            mode: 'linked-preview',
        }),
        /** Services to spin up alongside this preview. */
        linkedServices: z.array(previewLinkedServiceSchema).default([]),
        /** Subdomain template for this preview (GitLab review-app style). */
        subdomainTemplate: z.string().default('{branch}-{service}'),
    })
    .strict()
export type PreviewSourceTemplate = z.infer<typeof previewSourceTemplateSchema>
