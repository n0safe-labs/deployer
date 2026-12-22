import { Context, Effect } from 'effect'

import type { FleetDb } from '@/core/database/fleet-db'

import { RegistriesStore } from '../providers/registry/repositories/registries.repository'

/** The credential facts resolved internally from `registries`; never accepted from mutation input. */
export type RegistryMutationRegistryRow = {
    readonly id: string
    readonly host: string
    readonly username: string
    readonly password: string
    readonly isActive: boolean
}

export type RegistryMutationCredentialRequirements = FleetDb | RegistriesStore

export class RegistryMutationCredentialsPort extends Context.Service<
    RegistryMutationCredentialsPort,
    {
        readonly findById: (
            id: string
        ) => Effect.Effect<
            RegistryMutationRegistryRow | null,
            unknown,
            RegistryMutationCredentialRequirements
        >
    }
>()('fleet/RegistryMutationCredentialsPort') {
    static readonly live = class RegistryMutationCredentialsPortImpl {
        findById(id: string) {
            return Effect.gen(function* () {
                const store = yield* RegistriesStore
                const row = yield* store.findById(id)
                if (row === null) return null
                return {
                    id: row.id,
                    host: row.host,
                    username: row.username,
                    password: row.password,
                    isActive: row.isActive,
                }
            })
        }
    }
}

/**
 * Production adapter over the existing `RegistriesStore`. Tests provide a fake
 * port with the same `findById` shape; the service never touches the registry
 * table directly except through this port.
 */
