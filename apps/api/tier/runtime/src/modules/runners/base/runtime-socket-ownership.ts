/**
 * Runtime door socket/token ownership helper (G05 F4).
 *
 * Mirrors the node-agent's `resolveSocketOwnership` (socket mode 0660) but
 * defaults to the non-root workload identity (1001:1001) so a hardened
 * non-root workload can actually open the socket. The token file is private to
 * that workload identity (mode 0400).
 */
import { RuntimeInvalid } from '../../../core/runtime.errors'

import {
    DEFAULT_RUNTIME_TOKEN_DIR,
    DEFAULT_RUNTIME_TOKEN_PATH,
    DEFAULT_SOCKET_MODE,
    DEFAULT_TOKEN_MODE,
    DEFAULT_WORKLOAD_GID,
    DEFAULT_WORKLOAD_UID,
} from './workload-hardening'

export type RuntimeSocketOwnership = {
    readonly uid: number
    readonly gid: number
    readonly socketMode: number
    readonly tokenPath: string
    readonly tokenMode: number
}

const MAX_UID = 2_147_483_647
const PATH_SAFE = /^\/[A-Za-z0-9._/-]+$/

export function parseOptionalOwner(
    value: string | undefined,
    name: 'NODE_AGENT_SOCKET_UID' | 'NODE_AGENT_SOCKET_GID'
): number | undefined {
    if (value === undefined) return undefined
    const raw = value.trim()
    if (raw === '') return undefined
    if (!/^\d+$/.test(raw) || Number(raw) > MAX_UID) {
        throw new RuntimeInvalid({
            reason: `${name}=${raw} is not a valid non-negative socket owner id for the workload runtime door`,
        })
    }
    return Number(raw)
}

/**
 * Resolve and validate socket/token ownership for the workload runtime door.
 * When neither uid nor gid is configured the workload's non-root identity is
 * used. Configuring only one is inconsistent and refused; root ids are refused
 * because the hardened workload never runs as root.
 */
export function resolveRuntimeSocketOwnership(input: {
    readonly uid?: string | undefined
    readonly gid?: string | undefined
    readonly tokenPath?: string | undefined
    readonly socketMode?: number
    readonly tokenMode?: number
}): RuntimeSocketOwnership {
    const uidRaw = parseOptionalOwner(input.uid, 'NODE_AGENT_SOCKET_UID')
    const gidRaw = parseOptionalOwner(input.gid, 'NODE_AGENT_SOCKET_GID')
    if ((uidRaw === undefined) !== (gidRaw === undefined)) {
        throw new RuntimeInvalid({
            reason: 'NODE_AGENT_SOCKET_UID and NODE_AGENT_SOCKET_GID must be configured together when the workload runtime door is enabled; the socket owner must match the non-root workload identity',
        })
    }
    const uid = uidRaw ?? DEFAULT_WORKLOAD_UID
    const gid = gidRaw ?? DEFAULT_WORKLOAD_GID
    if (uid === 0 || gid === 0) {
        throw new RuntimeInvalid({
            reason: `socket ownership ${String(uid)}:${String(gid)} cannot be reached by a non-root workload; configure NODE_AGENT_SOCKET_UID and NODE_AGENT_SOCKET_GID as the workload's non-root uid/gid (default ${String(DEFAULT_WORKLOAD_UID)}:${String(DEFAULT_WORKLOAD_GID)})`,
        })
    }
    const tokenPath =
        input.tokenPath === undefined || input.tokenPath.trim() === ''
            ? DEFAULT_RUNTIME_TOKEN_PATH
            : input.tokenPath.trim()
    const tokenDirPrefix = `${DEFAULT_RUNTIME_TOKEN_DIR}/`
    if (
        !PATH_SAFE.test(tokenPath) ||
        tokenPath.includes('..') ||
        !tokenPath.startsWith(tokenDirPrefix) ||
        tokenPath.length <= tokenDirPrefix.length
    ) {
        throw new RuntimeInvalid({
            reason: `NODE_AGENT_RUNTIME_TOKEN_PATH=${JSON.stringify(tokenPath)} must be an absolute file inside the dedicated runtime token directory ${DEFAULT_RUNTIME_TOKEN_DIR}`,
        })
    }
    const socketMode = input.socketMode ?? DEFAULT_SOCKET_MODE
    const tokenMode = input.tokenMode ?? DEFAULT_TOKEN_MODE
    if (socketMode !== DEFAULT_SOCKET_MODE) {
        throw new RuntimeInvalid({
            reason: `runtime socket mode must be 0660 (got ${socketMode.toString(8)}) so the node agent and workload group can use the door`,
        })
    }
    if (tokenMode !== DEFAULT_TOKEN_MODE) {
        throw new RuntimeInvalid({
            reason: `runtime token mode must be 0400 (got ${tokenMode.toString(8)}) so only the workload owner reads the token`,
        })
    }
    return { uid, gid, socketMode, tokenPath, tokenMode }
}
