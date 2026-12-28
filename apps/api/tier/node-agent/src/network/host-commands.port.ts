import { Context, Effect } from 'effect'

export type CommandResult = {
    readonly code: number
    readonly stdout: string
    readonly stderr: string
}

/**
 * The agent's only way into the kernel (`ip`, `wg`): a port, so every test runs without spawning a process.
 *
 * `Bun.spawn` and not a shell: arguments are never interpreted, so nothing can be injected. Both pipes are drained
 * concurrently with the exit code — reading them sequentially deadlocks once a chatty `ip` or `wg` fills one.
 */
export class HostCommands extends Context.Service<
    HostCommands,
    {
        readonly run: (
            command: string,
            args: readonly string[]
        ) => Effect.Effect<CommandResult>
        /** `stdin` is written and closed before the process is read: `wg pubkey` reads the private key from there. */
        readonly runWithInput: (
            command: string,
            args: readonly string[],
            input: string
        ) => Effect.Effect<CommandResult>
    }
>()('node-agent/HostCommands') {
    static readonly live = class HostCommandsImpl {
        run = (command: string, args: readonly string[]) => spawn(command, args)
        runWithInput = (
            command: string,
            args: readonly string[],
            input: string
        ) => spawn(command, args, input)
    }
}

function spawn(command: string, args: readonly string[], input?: string) {
    return Effect.promise(async (): Promise<CommandResult> => {
        try {
            const proc = Bun.spawn([command, ...args], {
                stdin: input === undefined ? 'ignore' : 'pipe',
                stdout: 'pipe',
                stderr: 'pipe',
            })
            if (input !== undefined && proc.stdin !== undefined) {
                await proc.stdin.write(input)
                await proc.stdin.end()
            }
            const { stdout, stderr, code } = await Promise.allKeyed({
                stdout: new Response(proc.stdout).text(),
                stderr: new Response(proc.stderr).text(),
                code: proc.exited,
            })
            return { code, stdout, stderr }
        } catch (error: unknown) {
            // A missing binary throws rather than reporting an exit code; 127 is the shell's convention.
            return {
                code: 127,
                stdout: '',
                stderr: error instanceof Error ? error.message : String(error),
            }
        }
    })
}
