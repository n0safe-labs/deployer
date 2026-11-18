import { createModuleContext, EffectRuntimeModule } from '@deployer/nest-effect'

import { EnvModule } from '@/config/env/env.module'
import { DatabaseModule } from '@/core/modules/database/database.module'
import { LocalDatabaseModule } from '@/core/modules/database/local/local-database.module'
import { NodeStateModule } from '@/core/modules/node-state/node-state.module'
import { MigrationJournalService } from '@/core/utils/migration-journal.service'

import { CreateDefaultAdminCommand } from './commands/create-default-admin.command'
import { MigrateCommand } from './commands/migrate.command'
import { NodeStartupCheckCommand } from './commands/node-startup-check.command'
import { ResealSecretsCommand } from './commands/reseal-secrets.command'
import { ResetCommand } from './commands/reset.command/index'
import { SeedCommand } from './commands/seed.command/index'
import { SetupDbCommand } from './commands/setup-db.command'
import { CliAuthService } from './services/cli-auth.service'

export class CLIModule extends createModuleContext({
    imports: [
        EnvModule,
        // The CLI is its own Nest root, so nothing above it provides the Effect
        // host. `DatabaseModule` registers `effectHostProvider()` (and the
        // lifecycle runners), and those require `EffectRuntime` — without this
        // import every command died at bootstrap:
        //
        //   Nest can't resolve dependencies of the EffectHost2 (?).
        //   "EffectRuntime2" at index [0] is available in EffectContextModule
        //
        // `create-default-admin` is the operator's only recovery path when the
        // boot seed was skipped, so it must not be the one command that cannot boot.
        EffectRuntimeModule,
        // ── WHY THE SHARED MODULE, AND NOT A HAND-ROLLED POOL ────────────────
        // `DatabaseModule` is @Global and provides `GLOBAL_DATABASE_POOL`,
        // `GLOBAL_DATABASE_CONNECTION` and `GlobalDatabaseService` — the same three
        // the CLI used to declare inline.
        //
        // Declaring them inline was the source of a PRE-EXISTING failure: the
        // CLI used to import `AuthModule`, which injects `GLOBAL_DATABASE_CONNECTION`,
        // and a module resolves the dependencies of what it IMPORTS only from its own
        // imports, so an inline provider was invisible to it and the CLI died before
        // running any command:
        //
        //   Nest can't resolve dependencies of the Symbol(AUTH_MODULE_OPTIONS)
        //   (?, EnvService) … "GLOBAL_DATABASE_CONNECTION" at index [0]
        //
        // Every other app imports `DatabaseModule`; the CLI was the only holdout.
        DatabaseModule,
        LocalDatabaseModule,
        // CLI runs as its OWN Nest context, so the node-state owner is imported
        // explicitly (one declaration per repository — SC8 guard).
        NodeStateModule,
        // ── NO `AuthModule` HERE ─────────────────────────────────────────────
        // `AuthModule`'s instance factory resolves the node's platform secret and
        // THROWS when `node_config` has no row yet:
        //
        //   Cannot start Better Auth: this node has no platform secret
        //
        // Nest instantiates every provider of every imported module at bootstrap,
        // so importing it made EVERY command fail before `run()` on a fresh node —
        // including `node-startup-check` (which must answer "not_started") and
        // `setup-db` (which exists precisely to create that first state). Nothing
        // in this CLI signs in: `create-default-admin` writes the admin row
        // directly through `CliAuthService`, which needs only the database.
    ],
    providers: [
        // ── CLI Commands ────────────────────────────────────────────────────
        CliAuthService,
        SetupDbCommand,
        SeedCommand,
        MigrateCommand,
        ResetCommand,
        CreateDefaultAdminCommand,
        NodeStartupCheckCommand,
        ResealSecretsCommand,
        {
            provide: MigrationJournalService,
            useClass: MigrationJournalService.live,
        },
    ],
}) {}
