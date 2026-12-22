import { createConnection } from 'node:net'

import { Context, Effect } from 'effect'

import type { TcpProbeObservation } from '../release-gate.rules'

export type SmokeTcpRequest = {
    readonly host: string
    readonly port: number
    readonly timeoutMs: number
}

export type SmokeTcpProbeShape = {
    readonly connect: (
        input: SmokeTcpRequest
    ) => Effect.Effect<TcpProbeObservation, never>
}

/**
 * Live TCP connect probe using `node:net`, destroying the socket on connect,
 * error or timeout so a refused/blackholed candidate cannot leak sockets.
 */
export class SmokeTcpProbe extends Context.Service<
    SmokeTcpProbe,
    SmokeTcpProbeShape
>()('runtime/SmokeTcpProbe') {
    static readonly live = class SmokeTcpProbeImpl implements SmokeTcpProbeShape {
        connect(
            input: SmokeTcpRequest
        ): ReturnType<SmokeTcpProbeShape['connect']> {
            return Effect.promise(
                () =>
                    new Promise<TcpProbeObservation>((resolve) => {
                        let settled = false
                        const socket = createConnection({
                            host: input.host,
                            port: input.port,
                        })
                        const finish = (observation: TcpProbeObservation) => {
                            if (settled) return
                            settled = true
                            clearTimeout(timer)
                            socket.removeAllListeners()
                            socket.destroy()
                            resolve(observation)
                        }
                        const timer = setTimeout(() => {
                            finish({
                                connected: false,
                                timedOut: true,
                                error: `Timed out after ${String(input.timeoutMs)}ms`,
                            })
                        }, input.timeoutMs)
                        socket.once('connect', () => {
                            finish({
                                connected: true,
                                timedOut: false,
                                error: null,
                            })
                        })
                        socket.once('error', (error: Error) => {
                            finish({
                                connected: false,
                                timedOut: false,
                                error: error.message,
                            })
                        })
                    })
            )
        }
    }
}
