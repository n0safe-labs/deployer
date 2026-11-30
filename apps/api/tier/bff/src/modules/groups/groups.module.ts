import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'

import { ProjectsModule } from '../projects/projects.module'

import { GroupsController } from './groups.controller'

/** The tree of groups: the project service owns the rows; the BFF only composes the screen. */
export class GroupsModule extends createModuleContext({
    imports: [ProjectsModule],
    controllers: [GroupsController],
    providers: [effectHostProvider()],
}) {}
