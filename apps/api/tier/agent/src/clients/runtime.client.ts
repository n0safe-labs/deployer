/* eslint-disable @typescript-eslint/no-unsafe-declaration-merging -- the interface/class merge below is how the flattened procedures get their types */

import { runtimeContract } from '@deployer/runtime-contracts'
import {
    BaseClient,
    type EffectServiceClient,
    type FlatLeaves,
} from '@deployer/service-client'
import { ServiceClientRegistry } from '@deployer/shared/server'

/**
 * The runtime service, with its procedure names callable at the ROOT.
 *
 * The colliding `list` name is omitted from the root alias and stays reachable
 * by its namespaced path through `raw` (`raw.deployment.list`).
 */
// An interface, not a type alias, ON PURPOSE: only an interface merges with the class below, which is how
// the flattened procedures reach the class's type. Do not turn it into a `type` alias: the merge
// breaks with `Duplicate identifier`.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface RuntimeClient extends Omit<
    FlatLeaves<EffectServiceClient<typeof runtimeContract>['raw']>,
    'list'
> {}

export class RuntimeClient extends BaseClient<
    typeof runtimeContract,
    'runtime'
> {
    constructor(binder: ServiceClientRegistry) {
        super(binder, { service: 'runtime', contract: runtimeContract })
    }
}
