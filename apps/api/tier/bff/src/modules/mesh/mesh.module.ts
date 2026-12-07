import { createModuleContext } from '@deployer/nest-effect'

import { MeshController } from './controllers/mesh.controller'

/** The public mesh onboarding answer. The fleet client comes from the global registry. */
export class MeshModule extends createModuleContext({
    controllers: [MeshController],
}) {}
