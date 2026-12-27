import {
    Inject,
    Injectable,
    type OnModuleDestroy,
    type OnModuleInit,
} from '@nestjs/common'
import { Effect } from 'effect'
import { CommandRunner } from 'nest-commander'

import { createModuleContext } from '../../../../packages/nest/effect/src/create-module-context/create-module-context'
import {
    EffectHost,
    type EffectHostShape,
} from '../../../../packages/nest/effect/src/effect-host/effect-host'

type CommanderLikeError = {
    readonly code?: string
}

export { Command, CommandFactory, Option, SubCommand } from 'nest-commander'

/**
 * The one async boundary for repository doctor commands.
 *
 * Commands describe their work as an Effect and never call process.exit or
 * construct their own runtime. The process-scoped EffectHost owns execution.
 */
export abstract class EffectCommandRunner<
    Requirements = never,
> extends CommandRunner {
    private static host: EffectHostShape | undefined

    static setHost(host: EffectHostShape): void {
        EffectCommandRunner.host = host
    }

    static clearHost(): void {
        EffectCommandRunner.host = undefined
    }

    abstract execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<number, unknown, Requirements>

    async run(
        args: string[],
        options: Record<string, unknown>
    ): Promise<void> {
        const host = EffectCommandRunner.host
        if (host === undefined) {
            process.exitCode = 1
            process.stderr.write(
                'doctor: EffectHost is not available; the command runtime module was not loaded\n'
            )
            return
        }

        try {
            process.exitCode = await host.run(this.execute(args, options))
        } catch (error: unknown) {
            process.exitCode = 1
            process.stderr.write(
                `doctor: ${error instanceof Error ? error.message : String(error)}\n`
            )
        }
    }
}

/** Connects Nest's lifecycle to the single process-scoped Effect runtime. */
@Injectable()
export class EffectCommandRuntimeBootstrap
    implements OnModuleInit, OnModuleDestroy
{
    constructor(@Inject(EffectHost) private readonly host: EffectHostShape) {}

    onModuleInit(): void {
        EffectCommandRunner.setHost(this.host)
    }

    onModuleDestroy(): void {
        EffectCommandRunner.clearHost()
    }
}

export class EffectCommandModule extends createModuleContext({
    providers: [EffectCommandRuntimeBootstrap],
}) {}
