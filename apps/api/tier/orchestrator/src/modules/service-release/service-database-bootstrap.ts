import { Logger, type OnApplicationBootstrap } from '@nestjs/common'
import { Effect, Result } from 'effect'

import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'


import { deployedEnvSeed } from './deployed-release'

import type { ServiceDatabaseProvisioner } from './service-database'
import type { UpgradeRepository } from '../upgrade/upgrade.repository'

/**
 * Service database convergence at boot, BEFORE the gate can open.
 *
 * Boot order: install/global migrations -> service database convergence (this
 * provider, from `onApplicationBootstrap`) -> the setup gate opens -> the tier is
 * scheduled. It is a plain Nest provider on purpose: an Effect lifecycle tag
 * would run after `listen()`, and the gate would be observable while a service's
 * own schema is still empty. A convergence failure throws and fails the boot
 * (fail-closed).
 *
 * A configured node also records its initial `deployed_release` snapshot here,
 * so the first upgrade has a "from" release; that seed is best-effort and never
 * overwrites an existing row.
 *
 * It never logs a connection string or a password; only service names.
 */

export type ServiceDatabaseBootstrapCode =
    | 'NODE_NOT_CONFIGURED'
    | 'NO_SERVICE_DB_SPLIT'
    | 'ADMIN_DATABASE_URL_MISSING'

export type ServiceDatabaseBootstrapDecision =
    | { readonly run: true }
    | {
          readonly run: false
          readonly code: ServiceDatabaseBootstrapCode
          /**
           * A fatal skip means the node is configured for split databases but
           * cannot converge them; booting anyway would let the gate open and
           * schedule services against schemas that do not exist.
           */
          readonly fatal?: boolean
          readonly reason: string
      }

export type ShouldBootstrapServiceDatabasesInput = {
    readonly setupState: string | null
    readonly mode: 'shared' | 'split'
    readonly selectedServices: readonly string[]
    readonly adminDatabaseUrl: string | null
}

/**
 * Whether this boot may converge service databases. Rules apply in order: an
 * unconfigured node first (the wizard owns the first provisioning and a boot
 * must not crash-loop), then a shared-database install with nothing selected,
 * then a configured split install with no admin URL to create roles and
 * databases with.
 */
export const shouldBootstrapServiceDatabases = (
    input: ShouldBootstrapServiceDatabasesInput
): ServiceDatabaseBootstrapDecision => {
    if (input.setupState !== 'setup_done')
        return {
            run: false,
            code: 'NODE_NOT_CONFIGURED',
            reason: `service database bootstrap skipped: node not configured yet (setupState: ${input.setupState ?? 'missing'}); setup owns the first database provisioning`,
        }
    if (input.selectedServices.length === 0)
        return {
            run: false,
            code: 'NO_SERVICE_DB_SPLIT',
            reason: `service database bootstrap skipped: no service selected for split mode (${input.mode}); service databases are not in use`,
        }
    if (
        input.adminDatabaseUrl === null ||
        input.adminDatabaseUrl.trim().length === 0
    )
        return {
            run: false,
            fatal: true,
            code: 'ADMIN_DATABASE_URL_MISSING',
            reason: `service database bootstrap failed: setup is complete and services [${input.selectedServices.join(', ')}] are selected for split mode, but no admin database URL is configured (MANAGED_GLOBAL_DB_* or SETUP_DATABASE_URL)`,
        }
    return { run: true }
}

export class ServiceDatabaseBootstrap implements OnApplicationBootstrap {
    private readonly logger = new Logger('ServiceDatabaseBootstrap')

    constructor(
        private readonly provisioner: ServiceDatabaseProvisioner['Service'],
        private readonly nodeConfig: LocalNodeConfig['Service'],
        private readonly repository: UpgradeRepository['Service']
    ) {}

    async onApplicationBootstrap(): Promise<void> {
        // The graph spec boots without Postgres or the engine.
        if (process.env.ORCHESTRATOR_RUNS_PLATFORM === 'false') return

        const selected = await Effect.runPromise(this.provisioner.selected())
        // A failed read is "no answer", not a boot failure: the decision below
        // treats that exactly like a fresh install.
        const found = await Effect.runPromise(
            Effect.result(this.nodeConfig.find())
        )
        const setupState = Result.isFailure(found)
            ? null
            : (found.success?.setupState ?? null)

        if (setupState === 'setup_done') await this.seedDeployedRelease()

        const adminDatabaseUrl = await Effect.runPromise(
            this.provisioner.adminDatabaseUrl()
        )
        const decision = shouldBootstrapServiceDatabases({
            setupState,
            mode: selected.length > 0 ? 'split' : 'shared',
            selectedServices: selected,
            adminDatabaseUrl,
        })
        if (!decision.run) {
            if (decision.fatal === true) throw new Error(decision.reason)
            this.logger.log(decision.reason)
            return
        }

        const result = await Effect.runPromise(
            Effect.result(this.provisioner.bootstrap())
        )
        if (Result.isFailure(result)) {
            const error = result.failure
            throw new Error(
                `Service database bootstrap failed (${error.code}${error.service === undefined ? '' : ` for ${error.service}`}): ${error.message}`
            )
        }
        this.logger.log(
            result.success.skipped
                ? 'Service databases ready: skipped'
                : `Service databases ready: ${result.success.services.join(', ') || 'none'}`
        )
    }

    /**
     * Record the release the environment already runs, once. A read failure is
     * "nothing recorded"; a failed write warns and leaves boot to continue,
     * because the next upgrade or setup write records the real row.
     */
    private async seedDeployedRelease(): Promise<void> {
        const existing = await Effect.runPromise(
            this.repository.deployedRelease()
        )
        if (existing !== null) return

        const seed = deployedEnvSeed()
        if (seed.releaseVersion === null || seed.releaseVersion.length === 0)
            return
        if (seed.services.length === 0) return

        const saved = await Effect.runPromise(
            this.repository.saveDeployedRelease({
                releaseVersion: seed.releaseVersion,
                services: seed.services,
            })
        )
        if (saved === null)
            this.logger.warn(
                'deployed release seed was not recorded; the next upgrade or write records it'
            )
    }
}
