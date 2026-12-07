import {
    DockerEngine,
    makeDockerEngine,
    resolveDockerClient,
} from '@deployer/docker'
import { createModuleContext } from '@deployer/nest-effect'
import { NodeConfigRepository } from '@deployer/node-state'

import { DoctorCommandService } from '../commands/local/doctor.service'
import { StatusCommandService } from '../commands/local/status.service'
import { LocalSessionBridge } from '../session/local-session-bridge'
import { TunnelSocketService } from '../tunnel/tunnel-socket.service'
import { TunnelService } from '../tunnel/tunnel.service'

import { BackupGate } from './backup-gate'
import { ComposeStack } from './compose-stack'
import { LifecycleService } from './lifecycle.service'
import { LazyNodeConfigRepository } from './local-state'
import { OrchestratorClient } from './orchestrator-client'
import {
    lifecycleSettings,
    resolveComposeSettings,
    resolveProductRoot,
} from './project-paths'
import { ReleaseService } from './release.service'
import { SetupSessionClient } from './setup-session-client'

import type { DeployerConfig } from '../runtime/config'

/** Provider surface for the local read paths; commands are registered elsewhere. */
export function localServicesModule(config: DeployerConfig) {
    return class LocalServicesModule extends createModuleContext({
        providers: [
            {
                provide: NodeConfigRepository,
                useFactory: () => {
                    const repository = new LazyNodeConfigRepository(
                        config.databasePath
                    )
                    process.once('exit', () => {
                        repository.close()
                    })
                    return repository
                },
            },
            {
                provide: DockerEngine,
                useFactory: () => {
                    const resolved = resolveDockerClient({
                        host: config.dockerHost,
                        port: config.dockerPort,
                    })
                    return makeDockerEngine(resolved.client)
                },
            },
            {
                provide: OrchestratorClient,
                useFactory: () =>
                    new OrchestratorClient.live(
                        config.endpoints.orchestratorUrl
                    ),
            },
            {
                provide: ComposeStack,
                useFactory: () => {
                    const settings = resolveComposeSettings({
                        env: config.rawEnv,
                        productRoot: resolveProductRoot({
                            env: config.rawEnv,
                        }),
                        stateDir: config.stateDir,
                        localStack: config.localStack,
                        orchestratorUrl: config.endpoints.orchestratorUrl,
                    })
                    return new ComposeStack.live({
                        ...settings,
                        env: config.rawEnv,
                        timeoutMs: lifecycleSettings(config.rawEnv)
                            .composeTimeoutMs,
                    })
                },
            },
            {
                provide: BackupGate,
                useFactory: () => {
                    const settings = resolveComposeSettings({
                        env: config.rawEnv,
                        productRoot: resolveProductRoot({
                            env: config.rawEnv,
                        }),
                        stateDir: config.stateDir,
                        localStack: config.localStack,
                        orchestratorUrl: config.endpoints.orchestratorUrl,
                    })
                    return new BackupGate.live({
                        ...settings,
                        env: config.rawEnv,
                        timeoutMs: lifecycleSettings(config.rawEnv)
                            .backupTimeoutMs,
                    })
                },
            },
            {
                provide: SetupSessionClient,
                useFactory: () =>
                    new SetupSessionClient.live({
                        origin: config.endpoints.orchestratorUrl,
                    }),
            },
            {
                provide: LocalSessionBridge,
                useFactory: () =>
                    new LocalSessionBridge.live({
                        bind:
                            config.rawEnv.DEPLOYER_SESSION_BIND ??
                            '127.0.0.1:3010',
                        orchestratorUrl: config.endpoints.orchestratorUrl,
                    }),
            },
            {
                provide: ReleaseService,
                useClass: ReleaseService.live,
            },
            {
                provide: TunnelService,
                useClass: TunnelService.live,
            },
            {
                provide: TunnelSocketService,
                useClass: TunnelSocketService.live,
            },
            {
                provide: LifecycleService,
                useClass: LifecycleService.live,
            },
            {
                provide: StatusCommandService,
                useClass: StatusCommandService.live,
            },
            {
                provide: DoctorCommandService,
                useClass: DoctorCommandService.live,
            },
        ],
        exports: [
            NodeConfigRepository,
            DockerEngine,
            OrchestratorClient,
            ComposeStack,
            BackupGate,
            ReleaseService,
            TunnelService,
            TunnelSocketService,
            LifecycleService,
            LocalSessionBridge,
            SetupSessionClient,
            StatusCommandService,
            DoctorCommandService,
        ],
    }) {}
}
