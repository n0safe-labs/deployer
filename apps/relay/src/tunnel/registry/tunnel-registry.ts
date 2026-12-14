import { Context, Effect } from 'effect'
import { WebSocket } from 'ws'

import type { RelayTunnelEntry } from '../../session/store/session.types'

/** The accepted CLI tunnels, keyed by session. Transport state only. */
export type TunnelRegistryShape = {
    readonly register: (entry: RelayTunnelEntry) => Effect.Effect<void>
    readonly get: (sessionId: string) => Effect.Effect<RelayTunnelEntry | null>
    readonly remove: (
        sessionId: string,
        socket: WebSocket
    ) => Effect.Effect<boolean>
    readonly close: (
        sessionId: string,
        code: number,
        reason: string
    ) => Effect.Effect<void>
    readonly list: () => Effect.Effect<readonly RelayTunnelEntry[]>
    readonly size: () => Effect.Effect<number>
}

export class TunnelRegistry extends Context.Service<
    TunnelRegistry,
    TunnelRegistryShape
>()('relay/TunnelRegistry') {
    static readonly live = class MemoryTunnelRegistry implements TunnelRegistryShape {
        private readonly entries = new Map<string, RelayTunnelEntry>()

        register(entry: RelayTunnelEntry): Effect.Effect<void> {
            return Effect.sync(() => {
                const existing = this.entries.get(entry.sessionId)
                if (
                    existing !== undefined &&
                    existing.socket !== entry.socket
                ) {
                    // One writer per session. The old socket is fenced before
                    // the new link becomes reachable to browser calls.
                    existing.abort.abort()
                    closeSocket(existing.socket, 4009, 'session_taken_over')
                }
                this.entries.set(entry.sessionId, entry)
            })
        }

        get(sessionId: string): Effect.Effect<RelayTunnelEntry | null> {
            return Effect.sync(() => {
                const entry = this.entries.get(sessionId)
                return entry ?? null
            })
        }

        remove(sessionId: string, socket: WebSocket): Effect.Effect<boolean> {
            return Effect.sync(() => {
                const current = this.entries.get(sessionId)
                if (current?.socket !== socket) {
                    return false
                }
                this.entries.delete(sessionId)
                return true
            })
        }

        close(
            sessionId: string,
            code: number,
            reason: string
        ): Effect.Effect<void> {
            return Effect.sync(() => {
                const entry = this.entries.get(sessionId)
                if (entry === undefined) return
                this.entries.delete(sessionId)
                entry.abort.abort()
                closeSocket(entry.socket, code, reason)
            })
        }

        list(): Effect.Effect<readonly RelayTunnelEntry[]> {
            return Effect.sync(() => [...this.entries.values()])
        }

        size(): Effect.Effect<number> {
            return Effect.sync(() => this.entries.size)
        }
    }
}

function closeSocket(socket: WebSocket, code: number, reason: string): void {
    try {
        if (socket.readyState === WebSocket.OPEN) {
            socket.close(code, reason)
        } else {
            socket.terminate()
        }
    } catch {
        // A socket that is already gone reports through its close event.
    }
}
