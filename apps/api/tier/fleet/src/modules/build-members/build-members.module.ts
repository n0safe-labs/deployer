import { createModuleContext } from '@deployer/nest-effect'

import { BuildMembersController } from './build-members.controller'

/** I07 F5 — builder member enrollment preview over the isolation/placement rules. */
export class BuildMembersModule extends createModuleContext({
    controllers: [BuildMembersController],
}) {}
