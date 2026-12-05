import { oc } from '@orpc/contract'

import { accessContract } from './modules/access'
import { backupsContract } from './modules/backups'
import { boardContract } from './modules/board'
import { containersContract } from './modules/containers'
import { emailContract } from './modules/email'
import { fleetContract } from './modules/fleet'
import { groupsContract } from './modules/groups'
import { inboxContract } from './modules/inbox'
import { ingressContract } from './modules/ingress'
import { integrationsContract } from './modules/integrations'
import { logDrainsContract } from './modules/log-drains'
import { bffMeteringContract } from './modules/metering'
import { metricsContract } from './modules/platform-metrics'
import { networkContract } from './modules/network'
import { onCallContract } from './modules/on-call'
import { platformAuditContract } from './modules/platform-audit'
import { provisioningContract } from './modules/provisioning'
import { projectsContract } from './modules/projects'
import { registriesContract } from './modules/registries'
import { releasesContract } from './modules/releases'
import { serviceBuildContract } from './modules/service-build'
import { serviceHealthContract } from './modules/service-health'
import { serviceObservabilityContract } from './modules/service-observability'
import { serviceRuntimeContract } from './modules/service-runtime'
import { servicesContract } from './modules/services'
import { settingsContract } from './modules/settings'
import { uploadsContract } from './modules/uploads'
import { usageContract } from './modules/usage'

/**
 * The API the new dashboard calls — served by `bff`.
 *
 * Every procedure is SCREEN-shaped: it composes the services that own the data and
 * returns what one screen renders. None forwards a service's response, and none
 * exposes a service namespace — the dashboard never learns the service topology.
 *
 * Routes carry no version prefix: this package IS the new surface, and the old one
 * is deleted at cutover (docs/architecture/bff-migration.md, phase 6).
 */
/**
 * Explicit shape of the composed router.
 *
 * `oc.router` infers the full augmented type, and TypeScript cannot serialize
 * that anonymous graph into a `.d.ts` once the surface grows (TS7056). Naming
 * each member as `typeof <moduleContract>` keeps the declaration emit to a set
 * of references instead of inlining every procedure, while the runtime value is
 * still the real router and every controller keeps `bffContract.<namespace>`.
 */
type BffContractShape = {
    board: typeof boardContract
    groups: typeof groupsContract
    services: typeof servicesContract
    releases: typeof releasesContract
    fleet: typeof fleetContract
    email: typeof emailContract
    ingress: typeof ingressContract
    network: typeof networkContract
    metrics: typeof metricsContract
    access: typeof accessContract
    backups: typeof backupsContract
    audit: typeof platformAuditContract
    settings: typeof settingsContract
    inbox: typeof inboxContract
    integrations: typeof integrationsContract
    onCall: typeof onCallContract
    logDrains: typeof logDrainsContract
    projects: typeof projectsContract
    provisioning: typeof provisioningContract
    uploads: typeof uploadsContract
    usage: typeof usageContract
    metering: typeof bffMeteringContract
    registries: typeof registriesContract
    containers: typeof containersContract
    serviceBuild: typeof serviceBuildContract
    serviceRuntime: typeof serviceRuntimeContract
    serviceObservability: typeof serviceObservabilityContract
    serviceHealth: typeof serviceHealthContract
}

export const bffContract: BffContractShape = oc.router({
    board: boardContract,
    groups: groupsContract,
    services: servicesContract,
    releases: releasesContract,
    fleet: fleetContract,
    email: emailContract,
    ingress: ingressContract,
    network: networkContract,
    metrics: metricsContract,
    access: accessContract,
    backups: backupsContract,
    audit: platformAuditContract,
    settings: settingsContract,
    inbox: inboxContract,
    integrations: integrationsContract,
    onCall: onCallContract,
    logDrains: logDrainsContract,
    projects: projectsContract,
    provisioning: provisioningContract,
    uploads: uploadsContract,
    usage: usageContract,
    metering: bffMeteringContract,
    registries: registriesContract,
    containers: containersContract,
    serviceBuild: serviceBuildContract,
    serviceRuntime: serviceRuntimeContract,
    serviceObservability: serviceObservabilityContract,
    serviceHealth: serviceHealthContract,
})

export type BffContract = typeof bffContract

export * from './modules/attention'
export * from './modules/board'
export * from './modules/groups'
export * from './modules/services'
export * from './modules/schedules'
export * from './modules/service-schemas'
export * from './modules/releases'
export * from './modules/fleet'
export * from './modules/email'
export * from './modules/ingress'
export * from './modules/network'
export * from './modules/platform-metrics'
export * from './modules/access'
export * from './modules/backups'
export * from './modules/platform-audit'
export * from './modules/settings'
export * from './modules/inbox'
export * from './modules/integrations'
export * from './modules/on-call'
export * from './modules/log-drains'
export * from './modules/projects'
export * from './modules/provisioning'
export * from './modules/uploads'
// The BFF owns these outright (no service behind them): the wizard's client surface and the
// preflight report it renders. They came from the retired v1 package at cutover.
export * from './modules/setup'
export * from './modules/template'
export * from './modules/usage'
export * from './modules/metering'
export * from './modules/containers'
export * from './modules/registries'
export * from './modules/service-build'
export * from './modules/service-runtime'
export * from './modules/service-observability'
export * from './modules/service-health'
