export { ManagedServicesModule } from './managed-services.module'
export {
    MANAGED_SERVICE_ENV_VAR,
    ManagedServices,
    type ManagedRuntime,
    type ManagedServicesShape,
} from './managed-services.service'
export {
    deactivatedSupervisor,
    selectManaged,
    selectManagedSupervisor,
    type ManagedImplementations,
    type ManagedSupervisorRegistrations,
} from './select-managed'
