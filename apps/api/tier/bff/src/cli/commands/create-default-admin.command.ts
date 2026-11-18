import { Inject, Logger } from '@nestjs/common'
import { Command, CommandRunner } from 'nest-commander'

import { runSyncUnwrapped } from '@n0safe-labs/effect-core'
import { apiEnvSchema, type ApiEnv } from '@deployer/env'
import type { EnvironmentShape } from '@deployer/environment'

import { EnvService } from '@/config/env/env.module'

import { CliAuthService } from '../services/cli-auth.service'

// `DEFAULT_ADMIN_EMAIL` and `DEFAULT_ADMIN_PASSWORD` already exist in `apiEnvSchema` and are
// optional there — the boot path never requires them, so the CLI must not either:
//   - DEFAULT_ADMIN_EMAIL absent or "" → graceful skip (nothing to create)
//   - DEFAULT_ADMIN_PASSWORD absent    → the service generates + logs one
// Re-declaring them here (an earlier `safeExtend`) replaced the base schema's empty-string
// tolerance with a bare `zod.email()`, so compose's `DEFAULT_ADMIN_EMAIL:-` ("") failed
// validation at CLI bootstrap for EVERY command, not just this one.
type CreateDefaultAdminEnv = ApiEnv

@Command({
    name: 'create-default-admin',
    description: 'Create a default admin user if it does not exist',
})
export class CreateDefaultAdminCommand extends CommandRunner {
    private readonly logger = new Logger(CreateDefaultAdminCommand.name)
    private readonly commandEnvService: EnvironmentShape<CreateDefaultAdminEnv>

    constructor(
        @Inject(CliAuthService) private readonly cliAuthService: CliAuthService,
        @Inject(EnvService) private readonly envService: EnvService
    ) {
        super()
        this.commandEnvService = runSyncUnwrapped(
            this.envService.use(apiEnvSchema)
        )
    }

    async run(): Promise<void> {
        this.logger.log('🔐 Checking for default admin user...')

        try {
            // No email configured → nothing to create (same graceful skip as the
            // boot path). Never fail validation / hard-exit for an absent email.
            const email = this.commandEnvService.get('DEFAULT_ADMIN_EMAIL')
            if (!email) {
                this.logger.log(
                    'ℹ️  DEFAULT_ADMIN_EMAIL not configured — skipping default admin creation'
                )
                return
            }

            const password = await this.cliAuthService.ensureDefaultAdminUser()

            if (password === null) {
                this.logger.error('❌ Failed to ensure default admin user')
                process.exit(1)
            }

            this.logger.log('✅ Default admin user is configured and ready')
        } catch (error) {
            this.logger.error('❌ Failed to create admin user:', error)
            throw error
        }
    }
}
