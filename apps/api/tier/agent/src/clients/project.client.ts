/* eslint-disable @typescript-eslint/no-unsafe-declaration-merging -- the interface/class merge below is how the flattened procedures get their types */

import { projectServiceContract } from '@deployer/project-contracts'
import {
    BaseClient,
    type EffectServiceClient,
    type FlatLeaves,
} from '@deployer/service-client'
import { ServiceClientRegistry } from '@deployer/shared/server'

/**
 * The project service, with its procedure names callable at the ROOT.
 *
 * The colliding `crud`, `list` and `findById` names are omitted from the root
 * alias and stay reachable by their unambiguous namespaced path through `raw`
 * (`raw.project.findById`, `raw.service.crud.findById`).
 */
// An interface, not a type alias, ON PURPOSE: only an interface merges with the class below, which is how
// the flattened procedures reach the class's type. Do not turn it into a `type` alias: the merge
// breaks with `Duplicate identifier`.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface ProjectClient extends Omit<
    FlatLeaves<EffectServiceClient<typeof projectServiceContract>['raw']>,
    'crud' | 'list' | 'findById'
> {}

export class ProjectClient extends BaseClient<
    typeof projectServiceContract,
    'project'
> {
    constructor(binder: ServiceClientRegistry) {
        super(binder, { service: 'project', contract: projectServiceContract })
    }
}
