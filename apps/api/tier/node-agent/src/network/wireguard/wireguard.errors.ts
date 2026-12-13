import { Data } from 'effect'

/** A host command that exited non-zero, or a config write that failed. */
export class WireguardCommandError extends Data.TaggedError(
    'WireguardCommandError'
)<{
    readonly command: string
    readonly stderr: string
}> {}
