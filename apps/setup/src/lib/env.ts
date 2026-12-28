import { z } from 'zod'
// Bare `zod` (not `zod/v4`): the subpath resolved to a different instance per consumer in this
// monorepo, which made `z.object` undefined at runtime once.

/**
 * The setup app's OWN environment contract: six keys, parsed once at boot.
 *
 * Setup is a view host. It renders the wizard, forwards `/setup/*` to the orchestrator and
 * `/api/auth/*` to the API, and asks the gate. Everything else (phases, cluster, database,
 * secrets, image tags) belongs to the orchestrator's schema and is deliberately NOT repeated
 * here. Never read a key from `process.env` that is not in this schema.
 *
 * The two routing keys are REQUIRED and have no fallback: a missing value fails at boot with the
 * schema's message instead of serving a UI that silently cannot reach its backend.
 */

/** An unset key and an empty one mean the same thing: compose passes `""` for "not set". */
const blankAsUndefined = (value: unknown): unknown =>
    typeof value === 'string' && value.trim() === '' ? undefined : value

export const DEFAULT_SETUP_PORT = 3016

/** The shortest claim token the app accepts. A shorter value cannot be the installer's. */
export const CLAIM_TOKEN_MIN = 16

/** The deterministic dev-compose placeholder, shared with the orchestrator for local parity. */
export const DEV_SETUP_CLAIM_TOKEN = 'dev-only-setup-claim-change-me'

export const setupEnvSchema = z
    .object({
        /** Where `/setup/*` is forwarded, and who the gate is asked. */
        ORCHESTRATOR_URL: z.url(),

        /** The full API that `/api/auth/*` reaches, so the sign-in cookie lands on the setup origin. */
        SETUP_API_URL: z.url(),

        /**
         * The one-time operator claim token. OPTIONAL by design: empty means "mint one at boot and
         * log a masked claim URL", so a dev boot still works and no run is ever claim-less.
         */
        SETUP_CLAIM_TOKEN: z.preprocess(
            blankAsUndefined,
            z.string().min(CLAIM_TOKEN_MIN).optional()
        ),

        /** The port `next dev` / `next start` bind (the package scripts read the same variable). */
        SETUP_PORT: z.preprocess(
            blankAsUndefined,
            z.coerce.number().int().min(1).max(65535).default(DEFAULT_SETUP_PORT)
        ),

        NODE_ENV: z.enum(['development', 'production', 'test']),

        /** Only shapes the hostname in the logged claim URL; the orchestrator owns the real routing. */
        DEPLOYER_PREFIX: z.preprocess(blankAsUndefined, z.string().optional()),
    })
    .superRefine((env, ctx) => {
        if (
            env.NODE_ENV === 'production' &&
            env.SETUP_CLAIM_TOKEN === DEV_SETUP_CLAIM_TOKEN
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['SETUP_CLAIM_TOKEN'],
                message:
                    'must not use the dev-only placeholder in production; set a unique token',
            })
        }
    })

export type SetupEnv = z.infer<typeof setupEnvSchema>

export class SetupEnvError extends Error {
    constructor(readonly issues: readonly string[]) {
        super(
            `Invalid setup environment:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`
        )
        this.name = 'SetupEnvError'
    }
}

/** Parse a source (normally `process.env`). Throws `SetupEnvError` naming every bad key. */
export function parseSetupEnv(
    source: Readonly<Record<string, string | undefined>>
): SetupEnv {
    const result = setupEnvSchema.safeParse(source)
    if (result.success) return result.data
    throw new SetupEnvError(
        result.error.issues.map((issue) => {
            const key = issue.path.join('.') || '(root)'
            // A missing key reads "expected string, received undefined": say "is required".
            const missing = source[key] === undefined || source[key] === ''
            return `${key}: ${missing ? 'is required' : issue.message}`
        })
    )
}

let cached: SetupEnv | undefined

/** The process environment, validated once. Server-side only. */
export function readSetupEnv(): SetupEnv {
    cached ??= parseSetupEnv(process.env)
    return cached
}

/** Where an operator should point a browser: the public host, not the port. */
export function setupPublicHost(
    env: Pick<SetupEnv, 'DEPLOYER_PREFIX'>
): string {
    const prefix = env.DEPLOYER_PREFIX ?? ''
    return prefix === ''
        ? 'setup.deployer.localhost'
        : `setup.${prefix}.deployer.localhost`
}

/** Strip trailing slashes, so a base URL joins a `/path` without doubling the separator. */
export function trimBase(url: string): string {
    return url.replace(/\/+$/, '')
}
