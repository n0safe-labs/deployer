import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { DeclarativeController } from './controllers/declarative.controller'
import { DeclarativeClientsPort } from './declarative.clients.port'
import { DeclarativeService } from './services/declarative.service'

/**
 * Declarative — the `deployer.yaml` screen: plan/apply/drift/history, the
 * secret registry, the environment matrix and the environment lifecycle.
 *
 * The project service owns every rule behind these procedures (the document
 * parse, the diff, the stale-hash refusal, the registry bindings, the matrix
 * rows and the environment rows), and the runtime owns promotion. This module
 * is the edge gate and, for `environments.list`, the composition: project list
 * plus a per-project environment read, degraded per project. The clients come
 * from the one global registry through `DeclarativeClientsPort`.
 */
export class DeclarativeModule extends createModuleContext({
    controllers: [DeclarativeController],
    providers: [
        { provide: DeclarativeClientsPort, useExisting: ServiceClientRegistry },
        { provide: DeclarativeService, useClass: DeclarativeService.live },
    ],
}) {}
