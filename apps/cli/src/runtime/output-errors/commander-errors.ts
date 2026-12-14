import { InvalidArgumentError } from 'commander'

/**
 * Commander treats `--help` and `--version` as errors so it can stop parsing.
 * They are successful exits; every other parse failure is usage (2).
 */
export function commanderExitCode(error: Error): 0 | 2 {
    const code = (error as { readonly code?: string }).code
    return code === 'commander.helpDisplayed' || code === 'commander.version'
        ? 0
        : 2
}

/**
 * `CommandFactory.run` passes this to Commander as `exitOverride`. It must not
 * return: Commander calls `process.exit` after the callback returns.
 */
export function commanderErrorHandler(error: Error): never {
    process.exitCode = commanderExitCode(error)
    throw error
}

/** The service error handler consumes a rejected parse; help/version are not failures. */
export function serviceErrorHandler(error: Error): void {
    const code = (error as { readonly code?: string }).code
    if (code === 'commander.helpDisplayed' || code === 'commander.version') {
        return
    }

    if (process.exitCode === undefined || process.exitCode === 0) {
        process.exitCode = 1
    }
    process.stderr.write(
        `deployer: ${error instanceof Error ? error.message : String(error)}\n`
    )
}

/** `@Option` parsers use Commander's own error type for invalid values. */
export function invalidOption(message: string): never {
    throw new InvalidArgumentError(message)
}
