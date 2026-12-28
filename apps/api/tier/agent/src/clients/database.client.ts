/* eslint-disable @typescript-eslint/no-unsafe-declaration-merging -- the interface/class merge below is how the flattened procedures get their types */

import { databaseContract } from '@deployer/runtime-contracts'
import {
    BaseClient,
    type EffectServiceClient,
    type FlatLeaves,
} from '@deployer/service-client'
import { ServiceClientRegistry } from '@deployer/shared/server'

/** Managed databases are served by the runtime service under its own contract. */
// An interface, not a type alias, ON PURPOSE: only an interface merges with the class below, which is how
// the flattened procedures reach the class's type. Do not turn it into a `type` alias: the merge
// breaks with `Duplicate identifier`.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface DatabaseClient extends FlatLeaves<
    EffectServiceClient<typeof databaseContract>['raw']
> {}

export class DatabaseClient extends BaseClient<
    typeof databaseContract,
    'runtime'
> {
    constructor(binder: ServiceClientRegistry) {
        super(binder, { service: 'runtime', contract: databaseContract })
    }
}
