import {
    imageRegistryHost,
    type RegistryCredential,
} from '@deployer/docker'

/**
 * Where a build's image is pushed, and how to authenticate to it.
 *
 * `DEPLOYER_REGISTRY` is the whole address prefix (`ghcr.io/acme`,
 * `registry.example:5000/team`). Unset means "no registry": a single-node
 * platform keeps its images local and the deploy works exactly as before.
 *
 * This is a pure reader of the process environment, like `GitModule`'s
 * `WORKSPACE_DIR`: it decides WHERE images go, which is a property of the
 * machine, not of a deployment. Credentials never reach a manifest or a log.
 */
export type RegistryPushConfig = {
    /** Registry host and optional namespace, no trailing slash. */
    readonly prefix: string
    /** The credential for `prefix`, or null for an anonymous registry. */
    readonly credential: RegistryCredential | null
}

export function registryPushConfig(
    env: NodeJS.ProcessEnv = process.env
): RegistryPushConfig | null {
    const prefix = env.DEPLOYER_REGISTRY?.trim().replace(/\/+$/, '')
    if (!prefix) {
        return null
    }
    const host = imageRegistryHost(prefix)
    const username = env.DEPLOYER_REGISTRY_USERNAME?.trim()
    const password = env.DEPLOYER_REGISTRY_PASSWORD
    return {
        prefix,
        credential:
            username && password
                ? { host, username, password }
                : null,
    }
}

/** Credentials a node needs to pull what the builder pushed. Empty when no registry is configured. */
export function registryCredentials(
    env: NodeJS.ProcessEnv = process.env
): RegistryCredential[] {
    const config = registryPushConfig(env)
    return config?.credential ? [config.credential] : []
}
