import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { KubernetesController } from './controllers/kubernetes.controller'
import { KubernetesClientsPort } from './kubernetes.clients.port'
import { KubernetesService } from './services/kubernetes.service'

/**
 * Kubernetes — Settings → Kubernetes.
 *
 * The runtime owns the cluster registry, the sealed credentials and the probe;
 * this module is the edge's forwarding surface. The clients port is bound to the
 * one `@Global()` registry with `useExisting`.
 */
export class KubernetesModule extends createModuleContext({
    controllers: [KubernetesController],
    providers: [
        { provide: KubernetesClientsPort, useExisting: ServiceClientRegistry },
        { provide: KubernetesService, useClass: KubernetesService.live },
    ],
}) {}
