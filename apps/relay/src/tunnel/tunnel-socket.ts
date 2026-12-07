import type { WebSocketLike } from '@orpc/client/websocket'
import type { WebSocket } from 'ws'

/**
 * Adapts a server-side `ws` socket (EventEmitter methods) to the browser-style
 * `WebSocket` surface RPCLink expects. This is plumbing for an already-open
 * socket, not a frame codec: the oRPC transport still owns framing.
 */
export function toWebSocketLike(socket: WebSocket): WebSocketLike {
    const listeners = new Map<
        string,
        Map<(event: unknown) => void, (...args: unknown[]) => void>
    >()

    const like = {
        get readyState() {
            return socket.readyState
        },
        send(data: unknown) {
            socket.send(data as never)
        },
        addEventListener(
            type: string,
            listener: (event: unknown) => void
        ): void {
            const wrapped = (...args: unknown[]): void => {
                if (type === 'message') {
                    listener({ data: args[0] })
                    return
                }
                if (type === 'close') {
                    listener({
                        code: typeof args[0] === 'number' ? args[0] : 1006,
                        reason: typeof args[1] === 'string' ? args[1] : '',
                    })
                    return
                }
                listener({})
            }
            const byType =
                listeners.get(type) ??
                new Map<
                    (event: unknown) => void,
                    (...args: unknown[]) => void
                >()
            byType.set(listener, wrapped)
            listeners.set(type, byType)
            socket.on(type as never, wrapped)
        },
        removeEventListener(
            type: string,
            listener: (event: unknown) => void
        ): void {
            const byType = listeners.get(type)
            if (byType === undefined) return
            const wrapped = byType.get(listener)
            if (wrapped === undefined) return
            byType.delete(listener)
            socket.off(type as never, wrapped)
        },
    }

    return like
}
