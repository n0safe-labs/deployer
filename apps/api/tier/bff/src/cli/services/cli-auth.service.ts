import { Inject, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { eq } from 'drizzle-orm'
import { nanoid } from 'nanoid'

import * as schema from '@deployer/nest-schema/global'

import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@/core/modules/database/global/global-database.service'

/**
 * The CLI's admin bootstrap.
 *
 * It writes the `user` and `account` rows directly — the first admin cannot be created through an
 * authenticated API, because that user does not exist yet — so the only collaborator it needs is the
 * global database. It used to be built over the whole Better Auth instance, which forced `AuthModule`
 * into the CLI root; Nest instantiates every provider at bootstrap, and that instance throws while
 * `node_config` has no row, so EVERY command failed before running, including `node-startup-check`
 * and `setup-db`. See `cli.module.ts`.
 */
export class CliAuthService {
    private readonly logger = new Logger(CliAuthService.name)
    constructor(
        @Inject(GlobalDatabaseService)
        private readonly databaseService: GlobalDatabaseServiceShape,
        private readonly configService: ConfigService
    ) {}

    /**
     * Bootstrap: Creates a default admin user if DEFAULT_ADMIN_EMAIL is configured but user doesn't exist.
     * This is a fallback for when create-default-admin didn't run or wasn't configured.
     *
     * Creates the user with a random password and LOGS it so the administrator can use it.
     * Returns the password, `''` when the user already existed and no password is known,
     * or `null` when the user could not be created.
     */
    async ensureDefaultAdminUser(): Promise<string | null> {
        const defaultAdminEmail = this.configService.get<string>(
            'DEFAULT_ADMIN_EMAIL'
        )
        const envPassword = this.configService.get<string>(
            'DEFAULT_ADMIN_PASSWORD'
        )

        if (!defaultAdminEmail) {
            this.logger.log(
                'ℹ️  DEFAULT_ADMIN_EMAIL not configured, skipping default admin user creation'
            )
            return null
        }

        this.logger.log(
            `👤 Checking for default admin user: ${defaultAdminEmail}...`
        )

        // Check if user already exists using direct database query
        const existingUser = await this.databaseService.db
            .select()
            .from(schema.user)
            .where(eq(schema.user.email, defaultAdminEmail))
            .limit(1)

        if (existingUser.length > 0 && existingUser[0]) {
            const existing = existingUser[0]

            if (existing.role !== 'superAdmin') {
                // AUTH-005: an existing account is never promoted by matching DEFAULT_ADMIN_EMAIL. Promotion is an explicit
                // grant, not a side effect of an environment variable. Say so and leave the row alone.
                this.logger.warn(
                    `⚠️  ${defaultAdminEmail} exists with role "${existing.role}" — not promoting it to superAdmin. Grant the role explicitly.`
                )
            } else {
                this.logger.log(
                    `✅ Default admin user already exists: ${defaultAdminEmail} (ID: ${existing.id})`
                )
            }

            // The row exists: success, whether or not an env password is known.
            // `''` — not `null` — because `null` means "could not create", and this
            // command is re-run by operators; reporting failure for an admin that is
            // already there sent them hunting for a problem that does not exist.
            return envPassword ?? ''
        }

        // Use env password or generate a random one
        const password = envPassword ?? nanoid(16)

        try {
            // Use type-safe Roles accessor - super admin role for default admin bootstrap
            const adminRole = 'superAdmin'

            // Create user directly in database (bootstrap operation)
            const userId = nanoid()
            const now = new Date()

            // Create user record. No invented avatar: `provisionUserAccount` (the
            // boot path) leaves `image` null, and a fabricated GitHub URL made
            // every install show the same stranger's face.
            await this.databaseService.db.insert(schema.user).values({
                id: userId,
                name: 'Default Admin',
                email: defaultAdminEmail,
                emailVerified: true,
                role: adminRole,
                createdAt: now,
                updatedAt: now,
            })

            // Create account record for email/password auth (required by Better Auth)
            const { hashPassword } = await import('better-auth/crypto')
            const hashedPassword = await hashPassword(password)

            await this.databaseService.db.insert(schema.account).values({
                id: nanoid(),
                userId,
                accountId: userId,
                providerId: 'credential',
                password: hashedPassword,
                createdAt: now,
                updatedAt: now,
            })

            if (!envPassword) {
                const separator = '═'.repeat(60)
                this.logger.log(`\n${separator}`)
                this.logger.log(`🔑 DEFAULT ADMIN USER CREATED`)
                this.logger.log(separator)
                this.logger.log(`   Email:    ${defaultAdminEmail}`)
                this.logger.log(`   Password: ${password}`)
                this.logger.log(`   User ID:  ${userId}`)
                this.logger.log(separator)
                this.logger.log(
                    `⚠️  SAVE THIS PASSWORD! It won't be shown again.`
                )
                this.logger.log(
                    `   You can also set DEFAULT_ADMIN_PASSWORD env var to use a specific password.`
                )
                this.logger.log(`${separator}\n`)
            } else {
                this.logger.log(
                    `✅ Created default admin user: ${defaultAdminEmail} (ID: ${userId})`
                )
            }

            return password
        } catch (error) {
            this.logger.warn(
                `⚠️  Could not create default admin user: ${error instanceof Error ? error.message : String(error)}`
            )
            return null
        }
    }
}
