import { statusDomainsOrpc } from './client'

/** Flat alias record for every `statusDomains.*` procedure the panel calls. */
export const statusDomainsEndpoints = {
    list: statusDomainsOrpc.list,
    get: statusDomainsOrpc.get,
    status: statusDomainsOrpc.status,
    add: statusDomainsOrpc.add,
    remove: statusDomainsOrpc.remove,
    verify: statusDomainsOrpc.verify,
    requestCertificate: statusDomainsOrpc.requestCertificate,
    installCertificate: statusDomainsOrpc.installCertificate,
    history: statusDomainsOrpc.history,
} as const

export type StatusDomainEndpoints = typeof statusDomainsEndpoints
