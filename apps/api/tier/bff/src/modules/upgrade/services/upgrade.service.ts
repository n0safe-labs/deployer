import { Context, Effect } from 'effect'

import { orchestratorContract } from '@deployer/orchestrator-contracts'

import { UpgradeConfirmationRequired } from '../upgrade.errors'
import { toUpgradePlan, toUpgradeStatus } from '../upgrade.mappers'
import { UpgradeClientsPort } from '../upgrade.ports'

function requireConfirmation(
    confirm: boolean,
    action: 'plan' | 'begin' | 'apply' | 'rollback'
): Effect.Effect<void, UpgradeConfirmationRequired> {
    return confirm
        ? Effect.void
        : Effect.fail(new UpgradeConfirmationRequired({ action }))
}

/**
 * The `/upgrade` screen's one composition point.
 *
 * ── WHY THIS IS A THIN COMPOSER, NOT A SECOND COORDINATOR ──────────────────
 * The orchestrator owns the journal, the plan/operation ids, image presence,
 * version matching, the health gate and terminal states. The BFF adds only the
 * confirmation rule and the screen's ordered steps/warnings. In particular it
 * does not resolve a release, invent a target version, or decide that a run is
 * done: every mutation forwards the id the coordinator issued, and every read
 * is the coordinator's answer.
 *
 * `begin` deliberately does not send `backupVerified`: the console has no proof
 * a backup was taken, and claiming it would be false. The run therefore stays
 * at `planned` until the external release path verifies one.
 */
class UpgradeServiceImpl {
    status() {
        return Effect.gen(function* () {
            const clients = yield* UpgradeClientsPort
            const status = yield* clients
                .effectFor('orchestrator', orchestratorContract)
                .upgradeStatus({})
            return toUpgradeStatus(status)
        })
    }

    plan(confirm: boolean) {
        return Effect.gen(function* () {
            yield* requireConfirmation(confirm, 'plan')
            const clients = yield* UpgradeClientsPort
            // No target version or image map from the caller: the orchestrator
            // resolves both from its own release configuration.
            const plan = yield* clients
                .effectFor('orchestrator', orchestratorContract)
                .upgradePlan({})
            return toUpgradePlan(plan)
        })
    }

    begin(planId: string, confirm: boolean) {
        return Effect.gen(function* () {
            yield* requireConfirmation(confirm, 'begin')
            const clients = yield* UpgradeClientsPort
            const status = yield* clients
                .effectFor('orchestrator', orchestratorContract)
                .upgradeBegin({ planId })
            return toUpgradeStatus(status)
        })
    }

    apply(operationId: string, confirm: boolean) {
        return Effect.gen(function* () {
            yield* requireConfirmation(confirm, 'apply')
            const clients = yield* UpgradeClientsPort
            const status = yield* clients
                .effectFor('orchestrator', orchestratorContract)
                .upgradeApply({ operationId })
            return toUpgradeStatus(status)
        })
    }

    rollback(operationId: string, confirm: boolean) {
        return Effect.gen(function* () {
            yield* requireConfirmation(confirm, 'rollback')
            const clients = yield* UpgradeClientsPort
            const status = yield* clients
                .effectFor('orchestrator', orchestratorContract)
                .upgradeRollback({ operationId })
            return toUpgradeStatus(status)
        })
    }
}

export type UpgradeServiceShape = UpgradeServiceImpl

export class UpgradeService extends Context.Service<
    UpgradeService,
    UpgradeServiceShape
>()('bff/UpgradeService') {
    static readonly live = UpgradeServiceImpl
}
