import type { RuntimeLogsPage } from '@deployer/runtime-app-contracts'

import {
    parseRuntimeLogFrame,
    type RuntimeLogContainer,
} from './runtime-logs.parse'

import type { LogFrame } from '../../../network/doors/log-frames/log-frames'

type RuntimeLogLine = RuntimeLogsPage['lines'][number]

/** One followed container: the engine iterator plus the identity its lines carry. */
export type OpenedLogStream = {
    readonly container: RuntimeLogContainer
    readonly frames: AsyncIterable<LogFrame>
}

/** Close an engine stream we opened but will not follow (another open failed). */
export function closeLogStream(frames: AsyncIterable<LogFrame>): void {
    try {
        void frames[Symbol.asyncIterator]()
            .return?.()
            .catch(() => undefined)
    } catch {
        // Returning a stream that already ended is not an error; a synchronous
        // throw here only means the engine handle was gone already.
    }
}

/**
 * Every opened stream as one line iterator.
 *
 * Why a shared queue and not `Promise.race` of `next()`: each container needs
 * its own reader, so a single slow engine cannot stall the others; lines are
 * appended in arrival order, which keeps per-container order (one reader per
 * container) and interleaves containers the way the engine delivered them.
 * `return()` fires every reader's own return without awaiting it: awaiting a
 * return queued behind a pending read would block a consumer that stopped
 * reading, and the engine stream dies on that return anyway.
 */
export function multiplexLogStreams(
    streams: readonly OpenedLogStream[]
): AsyncGenerator<RuntimeLogLine> {
    async function* drain(): AsyncGenerator<RuntimeLogLine> {
        const queue: RuntimeLogLine[] = []
        let wake: (() => void) | undefined
        const notify = (): void => {
            const resume = wake
            wake = undefined
            resume?.()
        }
        let pending = streams.length
        const readers: AsyncIterator<LogFrame>[] = []

        const pump = async (
            container: RuntimeLogContainer,
            iterator: AsyncIterator<LogFrame>
        ): Promise<void> => {
            let index = 0
            try {
                for (;;) {
                    const step = await iterator.next()
                    if (step.done === true) return
                    // The index counts frames, not lines, so a dropped blank
                    // frame still leaves the next id distinct.
                    const line = parseRuntimeLogFrame({
                        container,
                        frame: step.value,
                        readAt: new Date(),
                        index,
                    })
                    index += 1
                    if (line !== null) {
                        queue.push(line)
                        notify()
                    }
                }
            } catch {
                // A broken engine stream ends its own container only: the
                // contract has no mid-stream error event, and killing the other
                // containers' lines for it would hide the deployment's output.
            } finally {
                pending -= 1
                notify()
            }
        }

        for (const stream of streams) {
            const iterator = stream.frames[Symbol.asyncIterator]()
            readers.push(iterator)
            // Started, not awaited: the queue below is what the consumer reads, and
            // the `finally` closes every reader it opened.
            void pump(stream.container, iterator)
        }

        try {
            for (;;) {
                while (queue.length > 0) {
                    const next = queue.shift()
                    if (next !== undefined) yield next
                }
                if (pending === 0) return
                await new Promise<void>((resolve) => {
                    wake = resolve
                })
            }
        } finally {
            for (const iterator of readers) {
                try {
                    void iterator.return?.().catch(() => undefined)
                } catch {
                    // Same as closeLogStream: an already-ended reader is fine.
                }
            }
        }
    }

    return drain()
}
