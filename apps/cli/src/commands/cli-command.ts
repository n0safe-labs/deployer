import z from 'zod/v4'

import { EffectCommandRunner, Option } from '../runtime/command/effect-command'
import { invalidOption } from '../runtime/output-errors/commander-errors'

/** Global flags are declared once and inherited by every command. */
export const globalOptions = z.object({
    json: z.boolean().default(false),
    quiet: z.boolean().default(false),
    verbose: z.boolean().default(false),
    yes: z.boolean().default(false),
    color: z.boolean().default(true),
    env: z.enum(['production', 'local']).optional(),
    imageSource: z.enum(['registry', 'local-build']).optional(),
    api: z.url().optional(),
    orchestrator: z.url().optional(),
    setupUrl: z.url().optional(),
    relay: z.url().optional(),
    registry: z.string().min(1).optional(),
    config: z.string().min(1).optional(),
    correlationId: z.string().min(1).max(128).optional(),
})

export type GlobalOptions = z.infer<typeof globalOptions>

const environment = z.enum(['production', 'local'])
const imageSource = z.enum(['registry', 'local-build'])

export abstract class CliCommand<
    Requirements = never,
> extends EffectCommandRunner<Requirements> {
    @Option({
        flags: '--json',
        description: 'Machine-readable output on stdout',
    })
    parseJson(): boolean {
        return true
    }

    @Option({ flags: '--quiet', description: 'Suppress non-error output' })
    parseQuiet(): boolean {
        return true
    }

    @Option({
        flags: '--verbose',
        description: 'Verbose diagnostics on stderr',
    })
    parseVerbose(): boolean {
        return true
    }

    @Option({
        flags: '--yes',
        description: 'Skip confirmation prompts (non-interactive)',
    })
    parseYes(): boolean {
        return true
    }

    @Option({ flags: '--no-color', description: 'Disable ANSI colour' })
    parseNoColor(): boolean {
        return false
    }

    @Option({
        flags: '--env <environment>',
        description: 'Delivery environment: production | local',
    })
    parseEnv(value: string): 'production' | 'local' {
        const parsed = environment.safeParse(value)
        if (!parsed.success) {
            invalidOption('--env expects production or local')
        }
        return parsed.data
    }

    @Option({
        flags: '--image-source <source>',
        description: 'Artifact source: registry | local-build',
    })
    parseImageSource(value: string): 'registry' | 'local-build' {
        const parsed = imageSource.safeParse(value)
        if (!parsed.success) {
            invalidOption('--image-source expects registry or local-build')
        }
        return parsed.data
    }

    @Option({ flags: '--api <url>', description: 'BFF base URL' })
    parseApi(value: string): string {
        return value
    }

    @Option({ flags: '--orchestrator <url>', description: 'Orchestrator URL' })
    parseOrchestrator(value: string): string {
        return value
    }

    @Option({ flags: '--setup-url <url>', description: 'Setup UI URL' })
    parseSetupUrl(value: string): string {
        return value
    }

    @Option({ flags: '--relay <url>', description: 'Relay URL' })
    parseRelay(value: string): string {
        return value
    }

    @Option({ flags: '--registry <url>', description: 'Registry prefix' })
    parseRegistry(value: string): string {
        return value
    }

    @Option({
        flags: '--config <dir>',
        description: 'Config/profile directory',
    })
    parseConfig(value: string): string {
        return value
    }

    @Option({
        flags: '--correlation-id <id>',
        description: 'Correlation id for this invocation',
    })
    parseCorrelationId(value: string): string {
        return value
    }
}
