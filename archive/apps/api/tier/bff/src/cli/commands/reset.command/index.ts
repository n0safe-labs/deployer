import { Logger, Inject } from '@nestjs/common'
import { Command, CommandRunner, Option } from 'nest-commander'

import { LocalDatabase, type LocalDatabaseShape } from '@deployer/node-state'

import { resetLocal } from './local'

type ResetOptions = {
    yes?: boolean
}

@Command({
    name: 'reset',
    description:
        'Drop every table in the LOCAL node-state database (node config, migrations state). Requires --yes.',
})
export class ResetCommand extends CommandRunner {
    private readonly logger = new Logger(ResetCommand.name)

    constructor(
        @Inject(LocalDatabase)
        private readonly localDatabase: LocalDatabaseShape
    ) {
        super()
    }

    @Option({
        flags: '-y, --yes',
        description:
            'Confirm the drop. Without it the command refuses and changes nothing.',
    })
    parseYes(): boolean {
        return true
    }

    run(_passedParams: string[], options?: ResetOptions): Promise<void> {
        // A destructive command must be asked for twice: once by name, once by
        // `--yes`. `bun run db:reset` (or any script-shaped invocation) is a typo
        // away from a wiped node config, and there is no undo.
        if (options?.yes !== true) {
            this.logger.error(
                `❌ Refusing to reset without --yes. This DROPS every table in ${this.localDatabase.client.filename}, including the migration state table. Nothing was changed. Re-run as \`reset --yes\` once you mean it.`
            )
            process.exitCode = 1
            return Promise.resolve()
        }

        try {
            resetLocal(this.localDatabase.db)

            this.logger.log(`✅ Finished reset operation`)
        } catch (error) {
            this.logger.error('❌ Reset failed:', error)
            return Promise.reject(
                error instanceof Error ? error : new Error(String(error))
            )
        }
        return Promise.resolve()
    }
}
