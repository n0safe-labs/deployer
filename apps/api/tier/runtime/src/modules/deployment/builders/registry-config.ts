/**
 * Where a build's image is pushed.
 *
 * `DEPLOYER_REGISTRY` is the whole address prefix (`ghcr.io/acme`,
 * `registry.example:5000/team`). Unset means "no registry": a single-node
 * platform keeps its images local and the deploy works exactly as before.
 *
 * This is a pure reader of the process environment, like `GitModule`'s
 * `WORKSPACE_DIR`: it decides WHERE images go, which is a property of the
 * machine, not of a deployment. The credential is NOT here any more — it is a
 * `registries` row (`RegistryCredentials`), so one stored credential serves the
 * push, the pull and the swarm apply instead of a second copy in the env.
 */
export type RegistryPushConfig = {
    /** Registry host and optional namespace, no trailing slash. */
    readonly prefix: string
}

export function registryPushConfig(
    env: NodeJS.ProcessEnv = process.env
): RegistryPushConfig | null {
    const prefix = env.DEPLOYER_REGISTRY?.trim().replace(/\/+$/, '')
    return prefix ? { prefix } : null
}
