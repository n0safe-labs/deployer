#!/usr/bin/env bun
import 'reflect-metadata'

import { NestFactory } from '@nestjs/core'

import {
    EffectHost,
    assertRequirementsMet,
    configureBoundary,
} from '@deployer/nest-effect'
import type { EffectHostShape } from '@deployer/nest-effect'

import { cliModule } from './cli.module'
import {
    ServicesCommands,
    type ServicesCommandsShape,
} from './commands/client/services/services.command'
import { CommandFactory } from './runtime/command/effect-command'
import { runTypedCommandTree } from './runtime/command/typed-command-runtime'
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

        if (topLevelCommand(process.argv) === 'services') {
            const app = await NestFactory.createApplicationContext(CliModule, {
                logger: false,
            })
            try {
                const commands =
                    app.get<ServicesCommandsShape>(ServicesCommands)
                const host = app.get<EffectHostShape>(EffectHost)
                await runTypedCommandTree({
                    commands: [commands.definition],
                    host,
                    version: CLI_VERSION,
                })
            } finally {
                await app.close()
            }
        } else {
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
        }
    } catch (error: unknown) {
        if (process.exitCode === undefined || process.exitCode === 0) {
            process.exitCode = 1
        }
        process.stderr.write(
            'deployer: ' +
                (error instanceof Error ? error.message : String(error)) +
                '\n'
        )
    }

    // Both command runners close their Nest application contexts before exit.
    process.exit(process.exitCode ?? 0)
}

void bootstrap()

/** Find the command token while skipping values belonging to root options. */
function topLevelCommand(argv: readonly string[]): string | undefined {
    const valueOptions = new Set([
        '--env',
        '--image-source',
        '--api',
        '--orchestrator',
        '--setup-url',
        '--relay',
        '--registry',
        '--config',
        '--correlation-id',
    ])

    for (let index = 2; index < argv.length; index += 1) {
        const token = argv[index]
        if (token === undefined) continue
        if (token === '--') return argv[index + 1]
        if (!token.startsWith('-')) return token

        const option = token.split('=', 1)[0]
        if (
            option !== undefined &&
            valueOptions.has(option) &&
            !token.includes('=')
        ) {
            index += 1
        }
    }

    return undefined
}
