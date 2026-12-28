import { createModuleContext } from '@deployer/nest-effect'

import { CapabilitiesController } from './controllers/capabilities.controller'
import { CapabilityRegistry } from './registry/capability-registry.service'
import { CapabilityAuditService } from './services/capability-audit.service'
import { CapabilityAuthorizationService } from './services/capability-authorization.service'
import { CapabilityDiscoveryService } from './services/capability-discovery.service'
import { CapabilityDispatcherService } from './services/capability-dispatcher.service'
import { CapabilityValidatorService } from './services/capability-validator.service'
import { CapabilityPlanStore } from './services/plan-store.service'

/**
 * Agent capability discovery, validation, authorization, two-phase plans,
 * execution and audit.
 *
 * The registry, plan store and audit trail are stateful process instances; the
 * authz and service-client dependencies are provided globally by the root.
 */
export class CapabilitiesModule extends createModuleContext({
    controllers: [CapabilitiesController],
    providers: [
        { provide: CapabilityRegistry, useClass: CapabilityRegistry.live },
        {
            provide: CapabilityDiscoveryService,
            useClass: CapabilityDiscoveryService.live,
        },
        {
            provide: CapabilityValidatorService,
            useClass: CapabilityValidatorService.live,
        },
        {
            provide: CapabilityAuthorizationService,
            useClass: CapabilityAuthorizationService.live,
        },
        {
            provide: CapabilityPlanStore,
            useClass: CapabilityPlanStore.live,
        },
        {
            provide: CapabilityAuditService,
            useClass: CapabilityAuditService.live,
        },
        {
            provide: CapabilityDispatcherService,
            useClass: CapabilityDispatcherService.live,
        },
    ],
    exports: [
        CapabilityRegistry,
        CapabilityDiscoveryService,
        CapabilityValidatorService,
        CapabilityAuthorizationService,
        CapabilityPlanStore,
        CapabilityAuditService,
        CapabilityDispatcherService,
    ],
}) {}
