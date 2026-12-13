import { RuntimeInvalid } from '../../../../core/runtime.errors'

/**
 * Layer-2 deny list for user-declared deployment mounts.
 *
 * The contract layer keeps manifest volumes to named volumes and `/srv`,
 * `/data`, `/cache` (see
 * `packages/contracts/project/modules/manifest/schemas.ts`), and the agent
 * runtime directory is declared in `node-agent-runtime.consts.ts`. This guard
 * is intentionally deny-only: a service-config bind such as `/srv/data` never
 * came through a manifest, so an allow list here would reject legitimate
 * deployments. It is also duplicated on purpose — the runtime tier must not
 * import project-contracts.
 *
 * Platform-generated mounts (storage bindings and the node-agent runtime
 * volume) never pass through this function.
 */
const DENIED_SOURCES = [
    {
        path: '/var/run/docker.sock',
        rule: 'the Docker engine socket',
    },
    {
        path: '/run/deployer-node',
        rule: 'the agent/runtime directory',
    },
    {
        path: '/run/deployer-runtime',
        rule: 'the agent/runtime directory',
    },
    {
        path: '/proc',
        rule: 'the kernel/pseudo filesystem',
    },
    {
        path: '/sys',
        rule: 'the kernel/pseudo filesystem',
    },
    {
        path: '/dev',
        rule: 'the kernel/pseudo filesystem',
    },
] as const

/**
 * Return the first dangerous user mount source, or `null` when every mount is
 * safe. Deny-only: bind paths outside the denied list stay allowed.
 */
export function mountSourceViolation(
    mounts: readonly {
        readonly type: string
        readonly source: string
        readonly target: string
        readonly readOnly?: boolean
    }[]
): RuntimeInvalid | null {
    for (const mount of mounts) {
        // A tmpfs has no host source, and a volume/disk mount with no source is
        // the engine's own anonymous shape — neither names a host path.
        if (mount.type === 'tmpfs' || mount.source.length === 0) continue

        const { source } = mount
        const violation = (rule: string) =>
            new RuntimeInvalid({
                reason: `Deployment mount source ${JSON.stringify(source)} is not allowed: it is ${rule}.`,
            })

        if (source.includes('\0')) {
            return violation('a path containing a NUL byte')
        }
        if (source.split(/[\\/]/).includes('..')) {
            return violation('a path with a ".." traversal segment')
        }
        for (const denied of DENIED_SOURCES) {
            if (
                source === denied.path ||
                source.startsWith(`${denied.path}/`)
            ) {
                return violation(denied.rule)
            }
        }
    }

    return null
}
