import { RuntimeInvalid } from '../../../../core/runtime.errors'

/**
 * Layer-2 strict allowlist + deny guard for user-declared deployment mounts.
 *
 * The manifest contract keeps volumes to named volumes or `/srv`, `/data`,
 * `/cache` (see `packages/contracts/project/modules/manifest/schemas.ts`), but
 * saved service configs and legacy settings rows can carry arbitrary bind
 * paths. This guard is the runtime boundary that refuses host-root reads
 * (`/etc`, `/root`, `/proc`, `/sys`, `/dev`), the Docker socket, the agent /
 * admin / runtime door directories and traversal/NUL tricks before any engine
 * mapping sees them.
 *
 * Platform-generated mounts (storage bindings and the dedicated node-agent
 * runtime volume) are built by the runners and never pass through this guard.
 * They are therefore safe from the user-volume allowlist.
 */
const ALLOWED_BIND_ROOTS = ['/srv', '/data', '/cache'] as const

const DENIED_SOURCES = [
    {
        path: '/var/run/docker.sock',
        rule: 'the Docker engine socket',
    },
    {
        path: '/run/deployer-node',
        rule: 'the agent/admin/runtime directory',
    },
    {
        path: '/run/deployer-node-admin',
        rule: 'the agent/admin/runtime directory',
    },
    {
        path: '/run/deployer-runtime',
        rule: 'the agent/admin/runtime directory',
    },
    {
        path: '/var/lib/deployer/node-agent',
        rule: 'the agent state directory',
    },
    {
        path: '/app/data',
        rule: 'the local node database directory',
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

const NAMED_VOLUME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/
const RESERVED_PLATFORM_VOLUMES = new Set([
    'deployer-node-runtime',
    'deployer-node-agent-run',
    'deployer-node-agent-admin',
    'deployer-node-agent-data',
    'api_local_db_data_prod',
])

const isWithin = (value: string, root: string): boolean =>
    value === root || value.startsWith(`${root}/`)

/**
 * Return the first dangerous or non-allowlisted user mount source, or `null`
 * when every mount is safe. Deny rules are checked before the allowlist so the
 * refusal names the specific boundary (Docker socket, agent door, kernel fs)
 * rather than only "outside allowlist".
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
        // A tmpfs has no host source.
        if (mount.type === 'tmpfs') continue
        // An anonymous engine volume has no host path or name to resolve.
        if (mount.source.length === 0) {
            if (mount.type === 'volume') continue
            return new RuntimeInvalid({
                reason: `Deployment ${mount.type} mount at ${JSON.stringify(mount.target)} has an empty source.`,
            })
        }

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
            if (isWithin(source, denied.path)) {
                return violation(denied.rule)
            }
        }
        if (source.startsWith('/')) {
            if (ALLOWED_BIND_ROOTS.some((root) => isWithin(source, root))) {
                continue
            }
            return violation(
                `outside the host path allowlist ${ALLOWED_BIND_ROOTS.join(', ')}`
            )
        }
        if (!NAMED_VOLUME.test(source)) {
            return violation(
                'not a valid named volume (or an allowlisted host path)'
            )
        }
        if (RESERVED_PLATFORM_VOLUMES.has(source)) {
            return violation('a reserved platform volume')
        }
    }

    return null
}
