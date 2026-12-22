/**
 * CLI installer runtime-door flag parsing and env generation (G05 F4).
 *
 * The installer writes the explicit runtime-door switch and ownership into the
 * deployment env file only when `--runtime` is requested. Non-root ownership is
 * enforced here (defaults 1001:1001, matching the runtime guard) so an install
 * cannot create a root-only socket a hardened workload cannot open.
 */
export type InstallRuntimeOptions = {
    readonly enabled: boolean
    readonly uid: number
    readonly gid: number
    readonly socketPath: string
    readonly volumeName: string
    readonly tokenPath: string
    readonly socketMode: string
    readonly tokenMode: string
}

export const DEFAULT_INSTALL_RUNTIME_SOCKET =
    '/run/deployer-runtime/runtime.sock'
export const DEFAULT_INSTALL_RUNTIME_VOLUME = 'deployer-node-runtime'
export const DEFAULT_INSTALL_RUNTIME_TOKEN_PATH =
    '/run/deployer-runtime-token/token'
export const DEFAULT_INSTALL_RUNTIME_UID = 1001
export const DEFAULT_INSTALL_RUNTIME_GID = 1001
export const DEFAULT_INSTALL_RUNTIME_SOCKET_MODE = '0660'
export const DEFAULT_INSTALL_RUNTIME_TOKEN_MODE = '0400'

export class InstallRuntimeError extends Error {
    constructor(
        readonly reason: string,
        readonly hint?: string
    ) {
        super(reason)
        this.name = 'InstallRuntimeError'
    }
}

function parseOwnerId(
    value: string | number | undefined,
    name: '--runtime-uid' | '--runtime-gid'
): number | undefined {
    if (value === undefined) return undefined
    const raw = String(value).trim()
    if (raw === '') return undefined
    if (!/^\d+$/.test(raw) || Number(raw) > 2_147_483_647) {
        throw new InstallRuntimeError(
            `${name}=${raw} is not a valid non-negative integer id`,
            'Pass the numeric uid/gid of the non-root workload user (default 1001:1001).'
        )
    }
    return Number(raw)
}

export function parseInstallRuntimeOptions(
    input: {
        readonly runtime?: boolean | undefined
        readonly runtimeUid?: string | number | undefined
        readonly runtimeGid?: string | number | undefined
        readonly socketPath?: string | undefined
        readonly volumeName?: string | undefined
        readonly tokenPath?: string | undefined
    } = {}
): InstallRuntimeOptions {
    const enabled = input.runtime !== false
    const uidRaw = parseOwnerId(input.runtimeUid, '--runtime-uid')
    const gidRaw = parseOwnerId(input.runtimeGid, '--runtime-gid')
    if (!enabled && (uidRaw !== undefined || gidRaw !== undefined)) {
        throw new InstallRuntimeError(
            '--runtime-uid/--runtime-gid require --runtime',
            'Add --runtime to enable the workload runtime socket door, or remove the ownership flags.'
        )
    }
    if (enabled && (uidRaw === undefined) !== (gidRaw === undefined)) {
        throw new InstallRuntimeError(
            '--runtime-uid and --runtime-gid must be provided together',
            'Set both flags to the non-root workload uid/gid (default 1001:1001).'
        )
    }
    const uid = uidRaw ?? DEFAULT_INSTALL_RUNTIME_UID
    const gid = gidRaw ?? DEFAULT_INSTALL_RUNTIME_GID
    if (enabled && (uid === 0 || gid === 0)) {
        throw new InstallRuntimeError(
            `runtime door socket ownership ${String(uid)}:${String(gid)} cannot be reached by a non-root workload`,
            'Use a non-root uid/gid (default 1001:1001).'
        )
    }
    const socketPath = input.socketPath ?? DEFAULT_INSTALL_RUNTIME_SOCKET
    if (
        !socketPath.startsWith('/run/deployer-runtime/') ||
        socketPath.includes('..') ||
        socketPath.length <= '/run/deployer-runtime/'.length
    ) {
        throw new InstallRuntimeError(
            `runtime socket path ${JSON.stringify(socketPath)} must be inside /run/deployer-runtime`,
            'Use the default socket path or a path inside /run/deployer-runtime.'
        )
    }
    const volumeName = input.volumeName ?? DEFAULT_INSTALL_RUNTIME_VOLUME
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(volumeName)) {
        throw new InstallRuntimeError(
            `runtime volume name ${JSON.stringify(volumeName)} is not a safe Docker volume name`,
            'Use a name starting with a letter/digit and containing only letters, digits, "_", "." and "-".'
        )
    }
    const tokenPath = input.tokenPath ?? DEFAULT_INSTALL_RUNTIME_TOKEN_PATH
    const tokenDirectory = '/run/deployer-runtime-token/'
    if (
        !tokenPath.startsWith(tokenDirectory) ||
        tokenPath.includes('..') ||
        tokenPath.length <= tokenDirectory.length
    ) {
        throw new InstallRuntimeError(
            `runtime token path ${JSON.stringify(tokenPath)} must be inside /run/deployer-runtime-token`,
            'Use the default token path or a path inside /run/deployer-runtime-token.'
        )
    }
    return {
        enabled,
        uid,
        gid,
        socketPath,
        volumeName,
        tokenPath,
        socketMode: DEFAULT_INSTALL_RUNTIME_SOCKET_MODE,
        tokenMode: DEFAULT_INSTALL_RUNTIME_TOKEN_MODE,
    }
}

/** Deployment-env entries written by `deployer install --runtime ...`. */
export function installRuntimeEnv(
    options: InstallRuntimeOptions
): Record<string, string> {
    if (!options.enabled) return {}
    return {
        NODE_AGENT_RUNTIME_ENABLED: 'true',
        NODE_AGENT_RUNTIME_SOCKET: options.socketPath,
        NODE_AGENT_RUNTIME_VOLUME: options.volumeName,
        NODE_AGENT_RUNTIME_TOKEN_PATH: options.tokenPath,
        NODE_AGENT_SOCKET_UID: String(options.uid),
        NODE_AGENT_SOCKET_GID: String(options.gid),
    }
}
