import { createModuleContext } from '@deployer/nest-effect'

import { CapabilitiesModule } from '../capabilities/capabilities.module'

import { WorkflowsController } from './controllers/workflows.controller'
import { WorkflowService } from './services/workflow.service'

export class WorkflowsModule extends createModuleContext({
    imports: [CapabilitiesModule],
    controllers: [WorkflowsController],
    providers: [{ provide: WorkflowService, useClass: WorkflowService.live }],
    exports: [WorkflowService],
}) {}
