import {
    createModuleContext,
    effectHostProvider,
    EffectHost,
} from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { isWorkerProcess } from '@deployer/shared/server'

import { SecretRotationController } from './controllers/secret-rotation.controller'
import { SecretRotationRepository } from './repositories/secret-rotation.repository'
import { SecretRotationEngine } from './services/secret-rotation-engine.service'
import { SecretRotationNotifier } from './services/secret-rotation.notifier'
import {
    SECRET_ROTATION_LOOP,
    SecretRotationScheduler,
    startSecretRotationScheduler,
} from './services/secret-rotation-scheduler.service'
import { SecretRotationService } from './services/secret-rotation.service'
import { ApiKeyRotationTarget } from './targets/api-key-rotation.target'
import { EnvironmentVariableRotationTarget } from './targets/environment-variable-rotation.target'
import { ManagedDatabaseRotationTarget } from './targets/managed-database-rotation.target'
import { ProviderCredentialRotationTarget } from './targets/provider-credential-rotation.target'

/**
 * Scheduled secret rotation.
 *
 * ── WHAT IT OWNS ───────────────────────────────────────────────────────────
 * The policy ledger, the leader lease, the run history and the leases of the
 * credentials rotations produce. The adapters own the provider/engine calls: the
 * project service generates an environment variable, identity mints an API key,
 * and the managed-database adapter changes a password through the docker exec
 * surface.
 *
 * ── WHAT IT BORROWS ────────────────────────────────────────────────────────
 * `DatabaseModule` (the shared runtime pool and the global NodeState exports,
 * including `PlatformSecret`), `CoreDockerModule` for the managed-database
 * engine, and `EnvModule` for the operator webhook URL. The app's
 * `ServiceClientModule.forRoot()` provides `ServiceClients` globally; nothing
 * here is a second copy of a database or docker client.
 */
export class RotationModule extends createModuleContext({
    imports: [
        DatabaseModule,
        CoreDockerModule,
        EnvModule,
    ],
    controllers: [SecretRotationController],
    providers: [
        effectHostProvider(),
        {
            provide: SecretRotationRepository,
            useValue: SecretRotationRepository.live,
        },
        {
            // The same env-configured relay the schedules use, with a rotation
            // event vocabulary instead of the deployment/schedule union.
            provide: SecretRotationNotifier,
            useFactory: (env: EnvService) =>
                new SecretRotationNotifier.live(
                    env.get('DEPLOYER_NOTIFY_WEBHOOK_URL') ?? null,
                    env.get('DEPLOYER_NOTIFY_WEBHOOK_SECRET') ?? null
                ),
            inject: [EnvService],
        },
        {
            provide: EnvironmentVariableRotationTarget,
            useClass: EnvironmentVariableRotationTarget.live,
        },
        {
            provide: ApiKeyRotationTarget,
            useClass: ApiKeyRotationTarget.live,
        },
        {
            provide: ManagedDatabaseRotationTarget,
            useClass: ManagedDatabaseRotationTarget.live,
        },
        {
            provide: ProviderCredentialRotationTarget,
            useClass: ProviderCredentialRotationTarget.live,
        },
        {
            provide: SecretRotationEngine,
            useClass: SecretRotationEngine.live,
        },
        {
            provide: SecretRotationService,
            useClass: SecretRotationService.live,
        },
        {
            provide: SecretRotationScheduler,
            useClass: SecretRotationScheduler.live,
        },
        // Rotation scheduling runs only in the standalone runtime worker.
        ...(isWorkerProcess('execution')
            ? [
                  {
                      provide: SECRET_ROTATION_LOOP,
                      useFactory: startSecretRotationScheduler,
                      inject: [EffectHost],
                  },
              ]
            : []),
    ],
}, DatabasePort) {}
