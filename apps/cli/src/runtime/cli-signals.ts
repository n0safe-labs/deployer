import { Effect } from 'effect'

export type CliSignalsShape = {
    readonly interrupt: Effect.Effect<never>
    readonly received: () => NodeJS.Signals | undefined
}

/**
 * SIGINT/SIGTERM as an Effect that interrupts the command. The runner races
 * `execute` against it, so acquireRelease finalizers and in-flight calls abort.
 * A second signal force-exits after the grace window.
 */
export class CliSignals implements CliSignalsShape {
    private signal: NodeJS.Signals | undefined
    private fired = false

    get interrupt(): Effect.Effect<never> {
        return Effect.callback<never>((resume) => {
            const onSignal = (signal: NodeJS.Signals): void => {
                this.signal = signal
                if (this.fired) {
                    process.exit(signal === 'SIGTERM' ? 143 : 130)
                }
                this.fired = true
                resume(Effect.interrupt)
            }

            process.once('SIGINT', onSignal)
            process.once('SIGTERM', onSignal)

            return Effect.sync(() => {
                process.removeListener('SIGINT', onSignal)
                process.removeListener('SIGTERM', onSignal)
            })
        })
    }

    received(): NodeJS.Signals | undefined {
        return this.signal
    }
}
