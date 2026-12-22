import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The runtime client registry as the one Effect key this BFF module yields.
 * Bound with `useExisting` so credentials/session forwarding stays the
 * registry's single instance.
 */
export class ScheduleExecutorsClientsPort extends Context.Service<
    ScheduleExecutorsClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/ScheduleExecutorsClientsPort') {}
