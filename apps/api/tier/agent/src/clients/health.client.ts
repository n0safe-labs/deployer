/* eslint-disable @typescript-eslint/no-unsafe-declaration-merging -- the interface/class merge below is how the flattened procedures get their types */

import { healthContract } from '@deployer/health-contracts'
import {
    BaseClient,
    type EffectServiceClient,
    type FlatLeaves,
} from '@deployer/service-client'
import { ServiceClientRegistry } from '@deployer/shared/server'

/** The health service, with its procedure names callable at the ROOT and namespaced via `raw`. */
// An interface, not a type alias, ON PURPOSE: only an interface merges with the class below, which is how
// the flattened procedures reach the class's type. Do not turn it into a `type` alias: the merge
// breaks with `Duplicate identifier`.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface HealthClient extends FlatLeaves<
    EffectServiceClient<typeof healthContract>['raw']
> {}

export class HealthClient extends BaseClient<typeof healthContract, 'health'> {
    constructor(binder: ServiceClientRegistry) {
        super(binder, { service: 'health', contract: healthContract })
    }
}
