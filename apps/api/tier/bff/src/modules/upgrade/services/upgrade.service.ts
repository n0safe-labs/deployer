import { Context, Effect } from 'effect'

import { orchestratorContract } from '@deployer/orchestrator-contracts'

import { UpgradeConfirmationRequired } from '../upgrade.errors'
import { toUpgradePlan, toUpgradeStatus } from '../upgrade.mappers'
import {
    UpgradeClientsPort,
    UpgradeEnvPort,
    UpgradeReleaseSourcePort,
} from '../upgrade.ports'
import { buildUpgradeUpdates } from '../upgrade.updates'
import { fromAbortable } from '@n0safe-labs/effect-core'

function nonEmptyString(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length === 0 ? null : trimmed
}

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
    /**
     * The advisory update check.
     *
     * The orchestrator status is read through the same client as `status`, but a
     * failure is not fatal: the release documents can still answer which versions
     * exist. The running version is then `null`, and the response says update
     * availability is unknown rather than calling the node up to date.
     */
    updates() {
        return Effect.gen(function* () {
            const clients = yield* UpgradeClientsPort
            const source = yield* UpgradeReleaseSourcePort
            const env = yield* UpgradeEnvPort

            const statusVersion = yield* clients
                .effectFor('orchestrator', orchestratorContract)
                .upgradeStatus({})
                .pipe(
                    Effect.match({
                        onFailure: () => null,
                        onSuccess: (status) => status.currentVersion,
                    })
                )
            const currentVersion =
                nonEmptyString(env.get('DEPLOYER_RELEASE_VERSION')) ??
                nonEmptyString(env.get('DEPLOYER_VERSION')) ??
                statusVersion

            // A channel index is small; read every configured source at once so
            // two channels cost one timeout, not two.
            const reads = yield* Effect.forEach(
                source.urls,
                (url) =>
                    fromAbortable(
                        () => source.read(url),
                        (cause) =>
                            cause instanceof Error
                                ? cause.message
                                : 'the request failed'
                    ).pipe(
                        Effect.catch((reason) =>
                            Effect.succeed({ ok: false as const, reason })
                        ),
                        Effect.map((read) => ({ url, read }))
                    ),
                { concurrency: 'unbounded' }
            )

            const documents: { url: string; text: string }[] = []
            const failures: { url: string; reason: string }[] = []
            for (const { url, read } of reads) {
                if (read.ok) {
                    documents.push({ url, text: read.text })
                } else {
                    failures.push({ url, reason: read.reason })
                }
            }

            return buildUpgradeUpdates({
                currentVersion,
                documents,
                failures,
                sourceUrls: source.urls,
                checkedAt: source.now().toISOString(),
            })
        })
    }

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
