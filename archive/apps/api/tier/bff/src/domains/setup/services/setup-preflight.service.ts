import { dirname } from 'node:path'

import { Context } from 'effect'

import {
    runPromiseUnwrapped,
    runSyncUnwrapped,
} from '@n0safe-labs/effect-core'

import type { DockerEngineShape } from '@deployer/docker'
import type { NodeConfigRepositoryShape } from '@deployer/node-state'
import {
    runSetupPreflight,
    setupPreflightProbeFrom,
    type SetupPreflightReport,
} from '@deployer/shared/core/modules/setup/setup-preflight'

import type { EnvService } from '@/config/env/env.module'

/**
 * The welcome screen's preflight, read from the node the API is running on.
 *
 * WHY THE BFF SERVES IT TOO
 * The web app's `/setup` route talks to the BFF, not to the setup host; without
 * this the preflight UI there would have to guess or lie. The implementation is
 * the SAME pure judgement (`runSetupPreflight`) the orchestrator's setup host
 * uses, so the two surfaces cannot disagree about this node.
 *
 * The engine is a CONSTRUCTOR argument, not a `yield*`: the BFF mounts the
 * Docker socket in some profiles and not others, and a service that cannot reach
 * it must still return a report (the `docker` row becomes `skipped`, naming the
 * setup host as the authoritative reader).
 */
export type SetupPreflightServiceShape = {
    readonly run: () => Promise<SetupPreflightReport>
}

export class SetupPreflightService extends Context.Service<
    SetupPreflightService,
    SetupPreflightServiceShape
>()('bff/SetupPreflightService') {
    static readonly live = class SetupPreflightServiceImpl implements SetupPreflightServiceShape {
        constructor(
            private readonly docker: DockerEngineShape,
            private readonly nodeConfig: NodeConfigRepositoryShape,
            private readonly env: EnvService
        ) {}

        async run(): Promise<SetupPreflightReport> {
            // A daemon that does not answer is a REPORTED row, not a crashed
            // preflight: with no socket this process still owes the operator the
            // checks it CAN make.
            const info = await runPromiseUnwrapped(this.docker.info()).catch(
                () => null
            )
            const containers = await runPromiseUnwrapped(
                this.docker.containers.list({ all: true })
            ).catch(() => null)

            let alreadyInstalled: boolean | null
            try {
                const config = runSyncUnwrapped(this.nodeConfig.find())
                alreadyInstalled = config?.setupState === 'setup_done'
            } catch {
                alreadyInstalled = null
            }

            return runSetupPreflight(
                setupPreflightProbeFrom({
                    dockerVersion: info?.ServerVersion ?? null,
                    dockerObservable: info !== null,
                    containers,
                    alreadyInstalled,
                    dataPath: dirname(
                        this.env.get('NODE_LOCAL_DB_PATH') ?? '/app/data/local.db'
                    ),
                    now: new Date(),
                })
            )
        }
    }
}
