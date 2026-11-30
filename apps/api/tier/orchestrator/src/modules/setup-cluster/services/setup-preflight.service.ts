import { hostname } from 'node:os'
import { dirname } from 'node:path'

import { Logger } from '@nestjs/common'
import { Context } from 'effect'

import {
    runPromiseUnwrapped,
    runSyncUnwrapped,
} from '@n0safe-labs/effect-core'

import type { DockerEngineShape } from '@deployer/docker'
import type { NodeConfigRepositoryShape } from '@deployer/node-state'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import {
    runSetupPreflight,
    setupPreflightProbeFrom,
    type SetupPreflightReport,
} from '@deployer/shared/core/modules/setup/setup-preflight'

/**
 * The welcome screen's preflight, answered by the process that owns the node.
 *
 * Same pure judgement as the BFF's (`runSetupPreflight`); only the probe
 * differs, because setup runs before the API exists and must read the node's
 * OWN row (`LocalNodeConfig`), not the agent-first repository.
 */
class SetupPreflightServiceImpl {
    private readonly logger = new Logger('SetupPreflightService')

    constructor(
        private readonly docker: DockerEngineShape,
        private readonly nodeConfig: NodeConfigRepositoryShape,
        private readonly env: EnvService
    ) {}

    async run(): Promise<SetupPreflightReport> {
        // A daemon that does not answer is the FIRST row the operator must see,
        // not a thrown error that hides the other checks.
        const info = await runPromiseUnwrapped(this.docker.info()).catch(
            (error: unknown) => {
                this.logger.warn(
                    `Docker daemon did not answer (${error instanceof Error ? error.message : String(error)})`
                )
                return null
            }
        )
        const containers = await runPromiseUnwrapped(
            this.docker.containers.list({ all: true })
        ).catch(() => null)

        let alreadyInstalled: boolean | null
        try {
            const config = runSyncUnwrapped(this.nodeConfig.find())
            alreadyInstalled = config?.setupState === 'setup_done'
        } catch (error: unknown) {
            this.logger.warn(
                `Node config unreadable (${error instanceof Error ? error.message : String(error)})`
            )
            alreadyInstalled = null
        }

        return runSetupPreflight(
            setupPreflightProbeFrom({
                dockerVersion: info?.ServerVersion ?? null,
                dockerObservable: true,
                containers,
                alreadyInstalled,
                // Inside a container the hostname is its short id: it lets the
                // probe tell this stack's own containers from strangers.
                selfContainerId: hostname(),
                dataPath: dirname(
                    this.env.get('NODE_LOCAL_DB_PATH') ?? '/app/data/local.db'
                ),
                now: new Date(),
            })
        )
    }
}

export class SetupPreflightService extends Context.Service<
    SetupPreflightService,
    SetupPreflightServiceImpl
>()('orchestrator/SetupPreflightService') {
    static readonly live = SetupPreflightServiceImpl
}
