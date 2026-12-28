import { Context, Effect } from 'effect'

import type { SettingSecrets } from '@deployer/bff-contracts'
import { secretContract } from '@deployer/fleet-contracts'

import { toSecrets, toStored } from '../mappers'
import { attempt, newOutcomes } from '../read-outcome'
import { SettingsClientsPort } from '../settings.clients.port'

/**
 * The platform's secrets as the operator sees them: which node holds which, by fingerprint.
 *
 * ── WHY NO VALUE EVER CROSSES ───────────────────────────────────────────────
 * Fleet's inventory carries fingerprints, generations and consumers only. Revealing a value is
 * a separate, step-up-gated act that this screen does not offer.
 *
 * ── WHY ROTATE AND RETIRE FORWARD AND NOTHING ELSE ──────────────────────────
 * Fleet refuses a retirement while a reachable node is behind, and checks the step-up proof.
 * Re-implementing either here would be a second copy of a rule that drifts.
 */
class SecretsServiceImpl {
    overview() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const secrets = clients.bindEffect('fleet', secretContract)
            const outcomes = newOutcomes<'inventory'>()

            const inventory = yield* attempt(
                outcomes,
                'inventory',
                secrets.inventory({})
            )

            const view: SettingSecrets = {
                secrets: inventory === null ? [] : toSecrets(inventory),
                notChecked: outcomes.notChecked,
                denied: outcomes.denied,
                generatedAt: new Date().toISOString(),
            }
            return view
        })
    }

    stored() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const stored = yield* clients
                .bindEffect('fleet', secretContract)
                .stored({})
            return toStored(stored)
        })
    }

    rotate() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const result = yield* clients
                .bindEffect('fleet', secretContract)
                .rotate({})
            return { generation: result.generation }
        })
    }

    retire(generation: number) {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const result = yield* clients
                .bindEffect('fleet', secretContract)
                .retire({ generation })
            return {
                generation: result.generation,
                reached: [...result.reached],
                unreachable: [...result.unreachable],
            }
        })
    }
}

export type SecretsServiceShape = SecretsServiceImpl

export class SecretsService extends Context.Service<
    SecretsService,
    SecretsServiceShape
>()('bff/SettingsSecretsService') {
    static readonly live = SecretsServiceImpl
}
