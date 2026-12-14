import { createModuleContext } from '@deployer/nest-effect'

import {
    ConfigurationDefinitionService,
    type ConfigurationDefinitionServiceShape,
} from './services/configuration-definition.service'
import {
    ConfigurationResolverService,
    type ConfigurationResolverServiceShape,
} from './services/configuration-resolver/configuration-resolver.service'
import { ConfigurationStateMachineBuilderService } from './services/configuration-state-machine-builder/configuration-state-machine-builder.service'
import { RuntimeConfigurationAccessorService } from './services/runtime-configuration-accessor/runtime-configuration-accessor.service'

export class ConfigurationCoreModule extends createModuleContext({
    providers: [
        {
            provide: ConfigurationDefinitionService,
            useClass: ConfigurationDefinitionService.live,
        },
        {
            provide: ConfigurationResolverService,
            useFactory: (definitions: ConfigurationDefinitionServiceShape) =>
                new ConfigurationResolverService.live(definitions),
            inject: [ConfigurationDefinitionService],
        },
        {
            provide: ConfigurationStateMachineBuilderService,
            useClass: ConfigurationStateMachineBuilderService.live,
        },
        {
            provide: RuntimeConfigurationAccessorService,
            useFactory: (resolver: ConfigurationResolverServiceShape) =>
                new RuntimeConfigurationAccessorService.live(resolver),
            inject: [ConfigurationResolverService],
        },
    ],
    exports: [
        ConfigurationDefinitionService,
        ConfigurationResolverService,
        ConfigurationStateMachineBuilderService,
        RuntimeConfigurationAccessorService,
    ],
}) {}
