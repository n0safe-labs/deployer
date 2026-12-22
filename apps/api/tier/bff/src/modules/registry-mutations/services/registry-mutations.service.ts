import { Context, Effect } from 'effect'

import type {
    RegistryMutationCopyInput,
    RegistryMutationDeleteManifestInput,
    RegistryMutationDeleteTagInput,
    RegistryMutationManifestDocument,
    RegistryMutationManifests,
    RegistryMutationOperation,
    RegistryMutationRetagInput,
    RegistryMutationTagPolicy,
    RegistryMutationTagPolicyCreate,
    RegistryMutationTagPolicyUpdate,
    RegistryMutationTags,
} from '@deployer/fleet-contracts/modules/registry-mutations/index'
import { registryMutationsContract } from '@deployer/fleet-contracts/modules/registry-mutations/index'

import { RegistryMutationsClientsPort } from '../registry-mutations.clients.port'

/**
 * Registry mutations at the BFF edge — forwards to fleet and changes nothing.
 *
 * Fleet owns access, operator role ceiling, protected-tag policies, digest
 * verification, idempotency, the persisted operation ledger and redaction. This
 * service calls `effectFor('fleet', registryMutationsContract)` so the caller's
 * credentials and tenant header ride the normal service client, and returns the
 * fleet answer/refusal untouched (never reshaping failed/refused into success).
 * No credential is accepted or returned.
 */
class RegistryMutationsServiceImpl {
    private mutations() {
        return Effect.gen(function* () {
            const clients = yield* RegistryMutationsClientsPort
            return clients.effectFor('fleet', registryMutationsContract)
        })
    }

    listTags(input: {
        readonly id: string
        readonly repository: string
        readonly cursor?: string | undefined
        readonly limit?: number | undefined
    }) {
        return Effect.gen({ self: this }, function* () {
            const mutations = yield* this.mutations()
            const result: RegistryMutationTags = yield* mutations.listTags({
                query: input,
            })
            return result
        })
    }

    listManifests(input: {
        readonly id: string
        readonly repository: string
        readonly cursor?: string | undefined
        readonly limit?: number | undefined
    }) {
        return Effect.gen({ self: this }, function* () {
            const mutations = yield* this.mutations()
            const result: RegistryMutationManifests =
                yield* mutations.listManifests({ query: input })
            return result
        })
    }

    getManifest(input: {
        readonly id: string
        readonly repository: string
        readonly reference: string
    }) {
        return Effect.gen({ self: this }, function* () {
            const mutations = yield* this.mutations()
            const result: RegistryMutationManifestDocument =
                yield* mutations.getManifest({ query: input })
            return result
        })
    }

    deleteTag(input: RegistryMutationDeleteTagInput) {
        return Effect.gen({ self: this }, function* () {
            const mutations = yield* this.mutations()
            const result: RegistryMutationOperation =
                yield* mutations.deleteTag(input)
            return result
        })
    }

    deleteManifest(input: RegistryMutationDeleteManifestInput) {
        return Effect.gen({ self: this }, function* () {
            const mutations = yield* this.mutations()
            const result: RegistryMutationOperation =
                yield* mutations.deleteManifest(input)
            return result
        })
    }

    retag(input: RegistryMutationRetagInput) {
        return Effect.gen({ self: this }, function* () {
            const mutations = yield* this.mutations()
            const result: RegistryMutationOperation =
                yield* mutations.retag(input)
            return result
        })
    }

    copy(input: RegistryMutationCopyInput) {
        return Effect.gen({ self: this }, function* () {
            const mutations = yield* this.mutations()
            const result: RegistryMutationOperation =
                yield* mutations.copy(input)
            return result
        })
    }

    listOperations(input: {
        readonly registryId?: string | undefined
        readonly repository?: string | undefined
        readonly status?:
            | 'pending'
            | 'succeeded'
            | 'failed'
            | 'refused'
            | 'partial'
            | undefined
        readonly action?:
            'delete_tag' | 'delete_manifest' | 'retag' | 'copy' | undefined
        readonly limit?: number | undefined
    }) {
        return Effect.gen({ self: this }, function* () {
            const mutations = yield* this.mutations()
            return yield* mutations.listOperations({ query: input })
        })
    }

    getOperation(id: string) {
        return Effect.gen({ self: this }, function* () {
            const mutations = yield* this.mutations()
            const result: RegistryMutationOperation =
                yield* mutations.getOperation({ params: { id } })
            return result
        })
    }

    listPolicies(input: { readonly registryId?: string | undefined }) {
        return Effect.gen({ self: this }, function* () {
            const mutations = yield* this.mutations()
            return yield* mutations.listPolicies({ query: input })
        })
    }

    createPolicy(input: RegistryMutationTagPolicyCreate) {
        return Effect.gen({ self: this }, function* () {
            const mutations = yield* this.mutations()
            const result: RegistryMutationTagPolicy =
                yield* mutations.createPolicy(input)
            return result
        })
    }

    updatePolicy(id: string, input: RegistryMutationTagPolicyUpdate) {
        return Effect.gen({ self: this }, function* () {
            const mutations = yield* this.mutations()
            const result: RegistryMutationTagPolicy =
                yield* mutations.updatePolicy({
                    params: { id },
                    body: input,
                })
            return result
        })
    }

    deletePolicy(id: string) {
        return Effect.gen({ self: this }, function* () {
            const mutations = yield* this.mutations()
            return yield* mutations.deletePolicy({ params: { id } })
        })
    }
}

export type RegistryMutationsServiceShape = RegistryMutationsServiceImpl

export class RegistryMutationsService extends Context.Service<
    RegistryMutationsService,
    RegistryMutationsServiceShape
>()('bff/RegistryMutationsService') {
    static readonly live = RegistryMutationsServiceImpl
}
