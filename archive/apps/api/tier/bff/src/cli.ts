import { readFileSync } from 'node:fs'

import { Logger } from '@nestjs/common'
import { CommandFactory } from 'nest-commander'

import { CLIModule } from './cli/cli.module'

const logger = new Logger('CLI')

/** Best-effort deployer version (same source as the command file). */
function resolveDeployerVersion(): string {
    try {
        const raw = readFileSync(
            new URL('../package.json', import.meta.url),
            'utf-8'
        )
        return (JSON.parse(raw) as { version?: string }).version ?? '0.0.0'
    } catch {
        return '0.0.0'
    }
}

/**
 * The entrypoint spawns `node-startup-check` and parses JSON from stdout to
 * decide how to boot. If the command fails DURING Nest bootstrap (before
 * run() executes) the previous error handler printed only to stderr and
 * exited 1 → the entrypoint logged "no parseable JSON output" and fell into
 * a misleading fallback. Always emit a parseable payload for this command so
 * the entrypoint can route on the real reason.
 */
function emitStartupCheckErrorPayload(err: unknown): void {
    const message = err instanceof Error ? err.message : String(err)
    const payload = {
        setupState: 'unknown',
        deployerVersion: resolveDeployerVersion(),
        nodeId: null,
        strategy: null,
        configuredAt: null,
        message: `Startup-state check failed to run: ${message}`,
        exitCode: 5,
    }
    console.log(JSON.stringify(payload))
}

async function bootstrap() {
    const startupCheck = process.argv.some((arg) =>
        arg.includes('node-startup-check')
    )

    try {
        await CommandFactory.run(CLIModule, {
            // Let bootstrap failures REJECT `run()` instead of Nest's ExceptionHandler
            // calling `process.exit(1)` inside the library: with the default, the
            // catch below never ran and `node-startup-check` printed no JSON at all
            // when the container could not boot (the entrypoint then reported the
            // misleading "no parseable JSON output").
            abortOnError: false,
            debug: (...params: unknown[]) => {
                logger.debug(JSON.stringify(params))
            },
            // `log` is included on purpose: every command reports its result through
            // `Logger.log` (`ensureDefaultAdminUser` prints the generated admin
            // password there). With `['error', 'warn']` those lines were dropped and
            // a successful recovery printed nothing — the one case where the operator
            // must read the output.
            //
            // The startup check keeps only `error`: its stdout is a JSON contract, and
            // the Nest boot banners were the noise that made it unparseable — but a
            // bootstrap stack is still what an operator needs when it cannot answer.
            logger: startupCheck ? ['error'] : ['error', 'warn', 'log'],
            errorHandler: (err: unknown) => {
                // Don't show error for help command exit
                if (
                    err &&
                    typeof err === 'object' &&
                    'code' in err &&
                    typeof err.code === 'string' &&
                    err.code === 'commander.helpDisplayed'
                ) {
                    process.exit(0)
                }
                if (startupCheck) {
                    emitStartupCheckErrorPayload(err)
                }
                logger.error('CLI Error', { error: err })
                // Same code the payload advertises (5 = "cannot determine startup path"),
                // so a caller that reads the exit status and one that reads JSON agree.
                process.exit(startupCheck ? 5 : 1)
            },
        })
    } catch (err: unknown) {
        // Covers failures DURING Nest bootstrap (DI/init) that never reach the
        // Commander error handler — e.g. the node-startup-check path on a fresh
        // container. Emit a parseable payload so the entrypoint can route.
        if (startupCheck) {
            emitStartupCheckErrorPayload(err)
        }
        logger.error('CLI bootstrap failed', { error: err })
        process.exit(startupCheck ? 5 : 1)
    }

    // Explicitly exit after command completes.
    // Without this, NestJS keeps connections (DB pool, etc.) open and the process hangs.
    // Honor a code the command set (`process.exitCode`) — `reseal-secrets` reports 1/2 that way,
    // and a bare `process.exit(0)` used to erase it.
    process.exit(process.exitCode ?? 0)
}

await bootstrap()
