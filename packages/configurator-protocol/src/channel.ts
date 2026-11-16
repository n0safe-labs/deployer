import type { ConfiguratorCommand } from './commands'
import type { ConfiguratorEvent } from './events'

/** One wizard session. A localhost socket and a relay tunnel both implement this. */
export interface Channel {
    readonly commands: AsyncIterable<ConfiguratorCommand>
    send(event: ConfiguratorEvent): Promise<void>
    close(): Promise<void>
}

export interface LoopbackChannel {
    channel: Channel
    push(command: ConfiguratorCommand): void
    received: ConfiguratorEvent[]
}

/** In-process channel: tests, and the case where both halves run in one process. */
export function createLoopbackChannel(): LoopbackChannel {
    const received: ConfiguratorEvent[] = []
    const queued: ConfiguratorCommand[] = []
    const waiters: (() => void)[] = []
    let closed = false

    const wake = () => {
        while (waiters.length > 0) waiters.pop()?.()
    }

    async function* commands(): AsyncGenerator<ConfiguratorCommand> {
        for (;;) {
            const command = queued.shift()
            if (command) {
                yield command
                continue
            }
            if (closed) return
            await new Promise<void>((resolve) => waiters.push(resolve))
        }
    }

    return {
        channel: {
            commands: commands(),
            send(event) {
                received.push(event)
                return Promise.resolve()
            },
            close() {
                closed = true
                wake()
                return Promise.resolve()
            },
        },
        push(command) {
            if (closed) return
            queued.push(command)
            wake()
        },
        received,
    }
}
