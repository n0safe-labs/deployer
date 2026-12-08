import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'

import { ProjectsModule } from '../projects/projects.module'

import { GroupAccessController } from './group-access.controller'

/** A group's grants and effective access: the project service owns the rows, the BFF only forwards. */
export class GroupAccessModule extends createModuleContext({
    imports: [ProjectsModule],
    controllers: [GroupAccessController],
    providers: [effectHostProvider()],
}) {}
