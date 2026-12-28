/* eslint-disable @typescript-eslint/no-unsafe-declaration-merging -- the interface/class merge below is how the flattened procedures get their types */

import { fleetServiceContract } from '@deployer/fleet-contracts'
import {
    BaseClient,
    type EffectServiceClient,
    type FlatLeaves,
} from '@deployer/service-client'
import { ServiceClientRegistry } from '@deployer/shared/server'

/** The fleet service, with its procedure names callable at the ROOT and namespaced via `raw`. */
// An interface, not a type alias, ON PURPOSE: only an interface merges with the class below, which is how
// the flattened procedures reach the class's type. Do not turn it into a `type` alias: the merge
// breaks with `Duplicate identifier`.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface FleetClient extends FlatLeaves<
    EffectServiceClient<typeof fleetServiceContract>['raw']
> {}

export class FleetClient extends BaseClient<
    typeof fleetServiceContract,
    'fleet'
> {
    constructor(binder: ServiceClientRegistry) {
        super(binder, {
            service: 'fleet',
            contract: fleetServiceContract,
        })
    }
}
