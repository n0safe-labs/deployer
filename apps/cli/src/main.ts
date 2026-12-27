#!/usr/bin/env bun
import 'reflect-metadata'

import { assertRequirementsMet, configureBoundary } from '@deployer/nest-effect'

import { cliModule } from './cli.module'
import { CommandFactory } from './runtime/command/effect-command'
import { initialDeployerConfig } from './runtime/config/config'
import {
    commanderErrorHandler,
    serviceErrorHandler,
} from './runtime/output-errors/commander-errors'
import { CLI_VERSION } from './runtime/version'

/**
 * Mode defaults come from env/profile. The typed command adapter decodes
 * global flags with Effect Schema and applies them before running a handler;
 * the legacy adapter retains its existing global option parsers.
 */
async function bootstrap(): Promise<void> {
    try {
        configureBoundary({ service: 'cli', passThroughFailures: true })
        const CliModule = assertRequirementsMet(
            cliModule(initialDeployerConfig(process.env))
        )
        await CommandFactory.run(CliModule, {
            // A DI/bootstrap failure must reject so this catch can report it;
            // Nest's default would call process.exit(1) inside the library.
            abortOnError: false,
            // Nest logging must not write to stdout: --json owns stdout.
            logger: false,
            cliName: 'deployer',
            version: CLI_VERSION,
            // exitOverride: map Commander errors, do not let Commander call
            // process.exit while a command is still unwinding.
            errorHandler: commanderErrorHandler,
            serviceErrorHandler,
        })
    } catch (error: unknown) {
        if (process.exitCode === undefined || process.exitCode === 0) {
            process.exitCode = 1
        }
        process.stderr.write(
            `deployer: ${error instanceof Error ? error.message : String(error)}\n`
        )
    }

    // CommandFactory closed the Nest context. Exit explicitly so a pool or
    // socket created by a command cannot keep the process alive.
    process.exit(process.exitCode ?? 0)
}

void bootstrap()
