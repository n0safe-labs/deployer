import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The one member of the shared service-client registry the
 * schema-compatibility screen module uses. Bound to `ServiceClientRegistry`
 * with `useExisting` in the module, exactly like `FleetClientsPort`.
 */
export class SchemaCompatibilityClientsPort extends Context.Service<
    SchemaCompatibilityClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/SchemaCompatibilityClientsPort') {}
