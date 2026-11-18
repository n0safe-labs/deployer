import * as z from 'zod'

/**
 * PROJ-164: per-edge dependency target policy.
 *
 * The policy lives on the EDGE (`service_dependencies.target_config`), not on the
 * target service: the same service can be shared from one consumer and isolated
 * from another (a preview of `web` reuses the staging db while a preview of
 * `api` gets an isolated copy). Storing it on the service would let one
 * consumer's choice change every other edge.
 *
 * `mode` decides what a cascade does with the target:
 *  - `shared`    deployed by the same cascade/environment as the consumer;
 *  - `staging`   reused from the named environment, never redeployed here;
 *  - `isolated`  deployed per run, isolated from the shared instance;
 *  - `ephemeral` created for the run and destroyed with it;
 *  - `external`  lives outside the platform, only linked.
 *
 * `link` maps an env var name to a reference expression (`${{db.url}}`). Values
 * MUST be references: a plaintext value would be a secret leak in a manifest
 * that is stored, streamed and shown in the UI.
 */

export const serviceDependencyTargetModeSchema = z.enum([
    'shared',
    'staging',
    'isolated',
    'ephemeral',
    'external',
])

export const serviceDependencySeedSchema = z.enum([
    'none',
    'schema',
    'latest-backup',
])

export const serviceDependencyLifecycleSchema = z.enum(['destroy', 'keep'])

/** `${{service.key}}` — a reference, never a literal value. */
export const serviceDependencyLinkValueSchema = z
    .string()
    .regex(
        /^\$\{\{[^{}]+\}\}$/,
        'link values must be references like ${{db.url}}, never plaintext'
    )

export const serviceDependencyLinkSchema = z.record(
    z.string().min(1),
    serviceDependencyLinkValueSchema
)

export const serviceDependencyTargetConfigSchema = z
    .object({
        mode: serviceDependencyTargetModeSchema.default('shared'),
        /** Environment to reuse for `staging` (and the source of `seed`). */
        environment: z.string().min(1).nullable().default(null),
        /** Env var name → reference expression injected into the consumer. */
        link: serviceDependencyLinkSchema.default({}),
        seed: serviceDependencySeedSchema.default('none'),
        /** What teardown does to a target this edge created. */
        lifecycle: serviceDependencyLifecycleSchema.default('destroy'),
    })
    .superRefine((config, ctx) => {
        if (config.mode === 'staging' && !config.environment) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['environment'],
                message: "mode 'staging' requires the environment to reuse",
            })
        }
        if (config.mode === 'external' && config.lifecycle === 'destroy') {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['lifecycle'],
                message:
                    "mode 'external' cannot own teardown: set lifecycle 'keep'",
            })
        }
        if (
            config.seed !== 'none' &&
            config.mode !== 'isolated' &&
            config.mode !== 'ephemeral'
        ) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['seed'],
                message: `seed applies only to targets a run creates (isolated/ephemeral); '${config.mode}' is reused or linked as-is`,
            })
        }
    })

export type ServiceDependencyTargetConfig = z.infer<
    typeof serviceDependencyTargetConfigSchema
>

export const defaultServiceDependencyTargetConfig: ServiceDependencyTargetConfig =
    {
        mode: 'shared',
        environment: null,
        link: {},
        seed: 'none',
        lifecycle: 'destroy',
    }

/**
 * Read an edge's stored policy. Stored rows may predate 164 (`{}`) or carry a
 * document written by an older schema; fill defaults and, when the row is
 * invalid, fall back to the pre-164 behaviour instead of failing a read.
 */
export function readServiceDependencyTargetConfig(
    value: unknown
): ServiceDependencyTargetConfig {
    const parsed = serviceDependencyTargetConfigSchema.safeParse(value ?? {})
    if (parsed.success) return parsed.data
    return serviceDependencyTargetConfigSchema.parse({
        ...defaultServiceDependencyTargetConfig,
    })
}

/** Which targets a cascade deploys, reuses or never touches. */
export function cascadeDisposition(
    mode: ServiceDependencyTargetConfig['mode']
): 'deploy' | 'reuse' | 'link-only' {
    switch (mode) {
        case 'shared':
        case 'isolated':
        case 'ephemeral':
            return 'deploy'
        case 'staging':
            return 'reuse'
        case 'external':
            return 'link-only'
    }
}
