import zod from 'zod/v4'

/**
 * The delivery-environment contract shared by the CLI, orchestrator and setup.
 *
 * Keep these axes separate:
 *   - DEPLOYER_ENV          production | local
 *   - DEPLOYER_IMAGE_SOURCE registry | local-build
 *   - ORCHESTRATOR_MODE     swarm | compose (not this schema)
 *   - SETUP_MODE            dev | prod (derived, internal)
 *   - NODE_ENV              development | production | test
 */
export const deployerModeEnv = {
    DEPLOYER_ENV: zod.enum(['production', 'local']).default('production'),
    DEPLOYER_IMAGE_SOURCE: zod.enum(['registry', 'local-build']).optional(),
    DEPLOYER_LOCAL_STACK: zod
        .enum(['compose-prod', 'compose-dev', 'native'])
        .optional(),
    DEPLOYER_RELEASE_REGISTRY: zod.string().min(1).optional(),
    DEPLOYER_RELEASE_VERSION: zod.string().min(1).optional(),
    DEPLOYER_RELEASE_MANIFEST_URL: zod.url().optional(),
    DEPLOYER_RELEASE_PUBLIC_KEY: zod.string().min(1).optional(),
    DEPLOYER_RELEASE_CHANNEL: zod
        .enum(['stable', 'next', 'nightly', 'dev'])
        .optional(),
    DEPLOYER_SETUP_URL: zod.url().optional(),
    DEPLOYER_RELAY_URL: zod.url().optional(),
    DEPLOYER_SESSION_BIND: zod.string().min(1).optional(),
    DEPLOYER_ORCHESTRATOR_URL: zod.url().optional(),
    DEPLOYER_ORCHESTRATOR_SOCKET: zod.string().min(1).optional(),
    DEPLOYER_ORCHESTRATOR_PORT: zod.coerce.number().int().positive().optional(),
    DEPLOYER_CONTROL_TOKEN_FILE: zod.string().min(1).optional(),
    DEPLOYER_STATE_DIR: zod.string().min(1).optional(),
    DEPLOYER_API_URL: zod.url().optional(),
    DEPLOYER_TOKEN: zod.string().min(1).optional(),
    DEPLOYER_TOKEN_FILE: zod.string().min(1).optional(),
    DEPLOYER_TLS_INSECURE: zod
        .enum(['0', '1', 'true', 'false'])
        .optional()
        .transform((value) => value === '1' || value === 'true'),
} as const

export const deployerEnvSchema = zod.object(deployerModeEnv)
export type DeployerEnv = zod.output<typeof deployerEnvSchema>
