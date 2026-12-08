import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * The delivery environment. It selects artifacts and default endpoints; it is
 * NOT the command scope and it is not `ORCHESTRATOR_MODE`.
 */
export type DeployerEnvironment = 'production' | 'local'

/** How images and tools are resolved. */
export type ImageSource = 'registry' | 'local-build'

/** Where the resolved configuration came from, for `status`/`doctor`. */
export type ConfigOrigin = 'flag' | 'env' | 'profile' | 'default'

export type LocalStack = 'compose-prod' | 'compose-dev' | 'native'

export type ReleaseChannel = 'stable' | 'next' | 'nightly' | 'dev'

export type DeployerEndpoints = {
    readonly bffUrl: string
    readonly orchestratorUrl: string
    readonly setupUiUrl: string
    readonly relayUrl?: string
    readonly registryUrl?: string
}

export type DeployerTimeouts = {
    readonly bffMs: number
    readonly orchestratorMs: number
}

/**
 * The process-scoped configuration the CLI boots on.
 *
 * `rawEnv` is kept so `DeploymentMode.apply()` can re-resolve the defaults of
 * the environment selected by `--env`; it is never printed.
 */
export type DeployerConfig = {
    readonly environment: DeployerEnvironment
    readonly imageSource: ImageSource
    readonly origin: ConfigOrigin
    readonly endpoints: DeployerEndpoints
    readonly timeouts: DeployerTimeouts
    readonly releaseVersion?: string
    readonly releaseManifestUrl?: string
    readonly releasePublicKey?: string
    readonly releaseChannel?: ReleaseChannel
    readonly localStack?: LocalStack
    readonly stateDir: string
    readonly configDir: string
    readonly databasePath: string
    readonly dockerHost?: string
    readonly dockerPort?: number
    readonly rawEnv: NodeJS.ProcessEnv
}

export type ResolveDeployerConfigInput = {
    readonly env?: NodeJS.ProcessEnv
}

export type DeployerEnvValues = {
    readonly environment: DeployerEnvironment
    readonly imageSource?: ImageSource
    readonly localStack?: LocalStack
    readonly releaseRegistry?: string
    readonly releaseVersion?: string
    readonly releaseManifestUrl?: string
    readonly releasePublicKey?: string
    readonly releaseChannel?: ReleaseChannel
    readonly setupUrl?: string
    readonly relayUrl?: string
    readonly orchestratorUrl?: string
    readonly apiUrl?: string
    readonly stateDir?: string
}

/**
 * The dev API, reached through the compose ingress (Traefik).
 *
 * Every host-facing route — console, setup, API — is on the same loopback ingress,
 * so a host client uses the API hostname instead of a second published port.
 */
export const DEFAULT_API_URL = 'http://api.deployer.localhost'

/**
 * The direct loopback BFF, for a `native` Turbo stack where no ingress is running.
 * Only chosen when `DEPLOYER_LOCAL_STACK=native`; compose stacks use the ingress.
 */
export const NATIVE_API_URL = 'http://127.0.0.1:3007'

/** The local orchestration engine, published on loopback by the local override. */
export const DEFAULT_ORCHESTRATOR_URL = 'http://127.0.0.1:3100'

/** The production engine is reached over the Compose/Swarm network. */
export const DEFAULT_PRODUCTION_ORCHESTRATOR_URL =
    'http://svc-orchestrator:3100'

export const DEFAULT_SETUP_UI_URL = 'http://setup.deployer.localhost'

export function defaultImageSource(
    environment: DeployerEnvironment
): ImageSource {
    return environment === 'local' ? 'local-build' : 'registry'
}

export function defaultOrchestratorUrl(
    environment: DeployerEnvironment
): string {
    return environment === 'local'
        ? DEFAULT_ORCHESTRATOR_URL
        : DEFAULT_PRODUCTION_ORCHESTRATOR_URL
}

/**
 * The BFF origin a local stack's host client should dial.
 *
 * Compose stacks (dev and prod) put the BFF behind Traefik, so the API hostname is
 * the only stable origin. A `native` Turbo stack has no ingress, so it keeps the
 * direct loopback port. An explicit `DEPLOYER_API_URL` always wins (handled by the
 * caller).
 */
export function defaultApiUrl(localStack: LocalStack | undefined): string {
    return localStack === 'native' ? NATIVE_API_URL : DEFAULT_API_URL
}

/** `$XDG_CONFIG_HOME/deployer`, else `~/.config/deployer`. */
export function defaultConfigDirectory(env: NodeJS.ProcessEnv): string {
    const xdg = env.XDG_CONFIG_HOME?.trim()
    const base =
        xdg !== undefined && xdg.length > 0 ? xdg : join(homedir(), '.config')
    return join(base, 'deployer')
}

function nonEmpty(value: string | undefined): string | undefined {
    const trimmed = value?.trim()
    return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed
}

function enumValue<T extends string>(
    value: string | undefined,
    allowed: readonly T[],
    fallback: T,
    name: string
): T {
    const trimmed = nonEmpty(value)
    if (trimmed === undefined) return fallback
    if ((allowed as readonly string[]).includes(trimmed)) {
        return trimmed as T
    }
    throw new Error(
        `invalid deployer environment: ${name} must be ${allowed.join(' or ')}, received "${trimmed}"`
    )
}

export function readDeployerEnv(env: NodeJS.ProcessEnv): DeployerEnvValues {
    return {
        environment: enumValue(
            env.DEPLOYER_ENV,
            ['production', 'local'] as const,
            'production',
            'DEPLOYER_ENV'
        ),
        ...(nonEmpty(env.DEPLOYER_IMAGE_SOURCE) === undefined
            ? {}
            : {
                  imageSource: enumValue(
                      env.DEPLOYER_IMAGE_SOURCE,
                      ['registry', 'local-build'] as const,
                      'registry',
                      'DEPLOYER_IMAGE_SOURCE'
                  ),
              }),
        ...(nonEmpty(env.DEPLOYER_LOCAL_STACK) === undefined
            ? {}
            : {
                  localStack: enumValue(
                      env.DEPLOYER_LOCAL_STACK,
                      ['compose-prod', 'compose-dev', 'native'] as const,
                      'compose-prod',
                      'DEPLOYER_LOCAL_STACK'
                  ),
              }),
        ...(nonEmpty(env.DEPLOYER_RELEASE_REGISTRY) === undefined
            ? {}
            : { releaseRegistry: nonEmpty(env.DEPLOYER_RELEASE_REGISTRY) }),
        ...(nonEmpty(env.DEPLOYER_RELEASE_VERSION) === undefined
            ? {}
            : { releaseVersion: nonEmpty(env.DEPLOYER_RELEASE_VERSION) }),
        ...(nonEmpty(env.DEPLOYER_RELEASE_MANIFEST_URL) === undefined
            ? {}
            : {
                  releaseManifestUrl: nonEmpty(
                      env.DEPLOYER_RELEASE_MANIFEST_URL
                  ),
              }),
        ...(nonEmpty(env.DEPLOYER_RELEASE_PUBLIC_KEY) === undefined
            ? {}
            : { releasePublicKey: nonEmpty(env.DEPLOYER_RELEASE_PUBLIC_KEY) }),
        ...(nonEmpty(env.DEPLOYER_RELEASE_CHANNEL) === undefined
            ? {}
            : {
                  releaseChannel: enumValue(
                      env.DEPLOYER_RELEASE_CHANNEL,
                      ['stable', 'next', 'nightly', 'dev'] as const,
                      'stable',
                      'DEPLOYER_RELEASE_CHANNEL'
                  ),
              }),
        ...(nonEmpty(env.DEPLOYER_SETUP_URL) === undefined
            ? {}
            : { setupUrl: nonEmpty(env.DEPLOYER_SETUP_URL) }),
        ...(nonEmpty(env.DEPLOYER_RELAY_URL) === undefined
            ? {}
            : { relayUrl: nonEmpty(env.DEPLOYER_RELAY_URL) }),
        ...(nonEmpty(env.DEPLOYER_ORCHESTRATOR_URL) === undefined
            ? {}
            : { orchestratorUrl: nonEmpty(env.DEPLOYER_ORCHESTRATOR_URL) }),
        ...(nonEmpty(env.DEPLOYER_API_URL) === undefined
            ? {}
            : { apiUrl: nonEmpty(env.DEPLOYER_API_URL) }),
        ...(nonEmpty(env.DEPLOYER_STATE_DIR) === undefined
            ? {}
            : { stateDir: nonEmpty(env.DEPLOYER_STATE_DIR) }),
    }
}

/** Resolve one environment's defaults from the process environment. */
export function environmentProfile(
    environment: DeployerEnvironment,
    values: DeployerEnvValues
): {
    readonly imageSource: ImageSource
    readonly endpoints: DeployerEndpoints
    readonly timeouts: DeployerTimeouts
} {
    return {
        imageSource: values.imageSource ?? defaultImageSource(environment),
        endpoints: {
            bffUrl: values.apiUrl ?? defaultApiUrl(values.localStack),
            orchestratorUrl:
                values.orchestratorUrl ?? defaultOrchestratorUrl(environment),
            setupUiUrl:
                values.setupUrl ??
                (environment === 'local' ? DEFAULT_SETUP_UI_URL : ''),
            ...(values.relayUrl === undefined
                ? {}
                : { relayUrl: values.relayUrl }),
            ...(values.releaseRegistry === undefined
                ? {}
                : { registryUrl: values.releaseRegistry }),
        },
        timeouts: {
            bffMs: 30_000,
            orchestratorMs: 15_000,
        },
    }
}

export function resolveDeployerConfig(
    input: ResolveDeployerConfigInput = {}
): DeployerConfig {
    const env = input.env ?? process.env
    const values = readDeployerEnv(env)
    const environment = values.environment
    const profile = environmentProfile(environment, values)

    const configDir = defaultConfigDirectory(env)
    const stateDir = values.stateDir ?? configDir
    const databasePath =
        nonEmpty(env.NODE_LOCAL_DB_PATH) ?? join(stateDir, 'local.db')

    const dockerPortRaw = nonEmpty(env.DOCKER_PORT)
    const dockerPort =
        dockerPortRaw === undefined ? undefined : Number(dockerPortRaw)

    const hasEnvConfig =
        env.DEPLOYER_ENV !== undefined ||
        env.DEPLOYER_IMAGE_SOURCE !== undefined ||
        env.DEPLOYER_API_URL !== undefined ||
        env.DEPLOYER_ORCHESTRATOR_URL !== undefined ||
        env.DEPLOYER_SETUP_URL !== undefined ||
        env.DEPLOYER_RELAY_URL !== undefined ||
        env.DEPLOYER_RELEASE_REGISTRY !== undefined

    return {
        environment,
        imageSource: profile.imageSource,
        origin: hasEnvConfig ? 'env' : 'default',
        endpoints: profile.endpoints,
        timeouts: profile.timeouts,
        ...(values.releaseVersion === undefined
            ? {}
            : { releaseVersion: values.releaseVersion }),
        ...(values.releaseManifestUrl === undefined
            ? {}
            : { releaseManifestUrl: values.releaseManifestUrl }),
        ...(values.releasePublicKey === undefined
            ? {}
            : { releasePublicKey: values.releasePublicKey }),
        ...(values.releaseChannel === undefined
            ? {}
            : { releaseChannel: values.releaseChannel }),
        ...(values.localStack === undefined
            ? {}
            : { localStack: values.localStack }),
        stateDir,
        configDir,
        databasePath,
        ...(nonEmpty(env.DOCKER_HOST) === undefined
            ? {}
            : { dockerHost: nonEmpty(env.DOCKER_HOST) }),
        ...(dockerPort === undefined || !Number.isInteger(dockerPort)
            ? {}
            : { dockerPort }),
        rawEnv: env,
    }
}

/** Boot-time configuration. Commander has not parsed `--env` yet. */
export function initialDeployerConfig(
    env: NodeJS.ProcessEnv = process.env
): DeployerConfig {
    return resolveDeployerConfig({ env })
}

/** A new config with one environment's defaults re-resolved. */
export function configForEnvironment(
    config: DeployerConfig,
    environment: DeployerEnvironment
): DeployerConfig {
    const values = readDeployerEnv(config.rawEnv)
    const profile = environmentProfile(environment, values)
    return {
        ...config,
        environment,
        imageSource: profile.imageSource,
        endpoints: profile.endpoints,
        timeouts: profile.timeouts,
    }
}
