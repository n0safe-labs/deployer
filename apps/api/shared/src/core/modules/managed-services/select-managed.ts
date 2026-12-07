import { Effect } from 'effect'

import type { ManagedServiceName } from '@deployer/env'

import type { SupervisorRegistration } from '../supervision'
import type {
    ManagedRuntime,
    ManagedServicesShape,
} from './managed-services.service'

/** One implementation per ownership mode. Both branches are explicit. */
export type ManagedImplementations<T> = Readonly<
    Record<ManagedRuntime, () => T>
>

/**
 * Resolve an implementation by the ownership mode of one managed service.
 *
 * This is a lookup, not a boolean branch: the record is exhaustive over
 * `ManagedRuntime`, so adding a mode is a type error until every service names
 * its implementation.
 */
export function selectManaged<T>(
    managed: ManagedServicesShape,
    service: ManagedServiceName,
    implementations: ManagedImplementations<T>
): T {
    return implementations[managed.runtimeFor(service)]()
}

/** One supervisor registration per ownership mode. */
export type ManagedSupervisorRegistrations = Readonly<
    Record<ManagedRuntime, SupervisorRegistration>
>

export function selectManagedSupervisor(
    managed: ManagedServicesShape,
    service: ManagedServiceName,
    registrations: ManagedSupervisorRegistrations
): SupervisorRegistration {
    return registrations[managed.runtimeFor(service)]
}

/**
 * The deployment-managed shape of a supervisor that must not register.
 *
 * The supervisor object stays valid (the registry may inspect it), but
 * `activate` returns null, so the registrar never adds it to the orchestrator.
 */
export function deactivatedSupervisor(
    registration: SupervisorRegistration
): SupervisorRegistration {
    return { ...registration, activate: Effect.succeed(null) }
}
