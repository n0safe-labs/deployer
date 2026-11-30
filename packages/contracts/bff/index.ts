import { oc } from '@orpc/contract'

import { boardContract } from './modules/board'
import { groupsContract } from './modules/groups'
import { servicesContract } from './modules/services'
import { releasesContract } from './modules/releases'
import { fleetContract } from './modules/fleet'
import { ingressContract } from './modules/ingress'
import { networkContract } from './modules/network'
import { accessContract } from './modules/access'
import { settingsContract } from './modules/settings'
import { inboxContract } from './modules/inbox'
import { integrationsContract } from './modules/integrations'
import { projectsContract } from './modules/projects'
import { uploadsContract } from './modules/uploads'
import { usageContract } from './modules/usage'
import { registriesContract } from './modules/registries'
import { containersContract } from './modules/containers'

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
export const bffContract = oc.router({
    board: boardContract,
    groups: groupsContract,
    services: servicesContract,
    releases: releasesContract,
    fleet: fleetContract,
    ingress: ingressContract,
    network: networkContract,
    access: accessContract,
    settings: settingsContract,
    inbox: inboxContract,
    integrations: integrationsContract,
    projects: projectsContract,
    uploads: uploadsContract,
    usage: usageContract,
    registries: registriesContract,
    containers: containersContract,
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
export * from './modules/ingress'
export * from './modules/network'
export * from './modules/access'
export * from './modules/settings'
export * from './modules/inbox'
export * from './modules/integrations'
export * from './modules/projects'
export * from './modules/uploads'
// The BFF owns these outright (no service behind them): the wizard's client surface and the
// preflight report it renders. They came from the retired v1 package at cutover.
export * from './modules/setup'
export * from './modules/template'
export * from './modules/usage'
export * from './modules/containers'
export * from './modules/registries'
