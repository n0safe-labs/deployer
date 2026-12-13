'use client'

import { orpc } from '@/lib/orpc'

/**
 * The service-runtime procedures, flat by operation.
 *
 * The variable writes are `services.*` procedures (the project service owns
 * the rows); `applyEnvironmentChanges` is the one `serviceRuntime.*` write
 * this domain makes. The runtime tab's own `serviceRuntime.*` reads and
 * writes live in the service-config domain's aggregate record.
 */
export const serviceRuntimeEndpoints = {
    variables: orpc.services.variables,
    applyEnvironmentChanges: orpc.serviceRuntime.applyEnvironmentChanges,
    createVariable: orpc.services.createVariable,
    updateVariable: orpc.services.updateVariable,
    rotateVariable: orpc.services.rotateVariable,
    removeVariable: orpc.services.removeVariable,
} as const

export type ServiceRuntimeEndpoints = typeof serviceRuntimeEndpoints
