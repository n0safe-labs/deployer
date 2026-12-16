import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { recordDockerNetworkAudit } from '../docker-networks-audit'
import { type TlsAuditActor } from '../network-tls-audit'
import { NetworkReadService } from '../services/network-read.service'
import { NetworkWriteService } from '../services/network-write.service'
import { recordSwarmAudit, type SwarmAuditActor } from '../swarm'

/**
 * Access is delegated for every procedure here: the fleet service owns reachability, DNS
 * accounts and tunnels, and it decides what this caller may read or change. The BFF forwards
 * the caller's credentials and never takes an identity from the request body.
 */
const DELEGATED =
    'the fleet service decides what the caller may read or change; the BFF forwards the credentials'

/** The runtime gates cluster data at these roles; the edge re-checks before forwarding. */
const SWARM_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

const SWARM_DATA_DELEGATED =
    'the runtime owns the cluster secrets and configs and decides what this caller may list or change; the BFF forwards the credentials and records what changed'

/** The actor an audit row names, resolved from the same session the procedure required. */
function swarmActor(
    context: {
        auth: {
            requireAuth: () => {
                user: { id: string; name: string; email: string }
            }
        }
    },
    path: string
): SwarmAuditActor {
    const { user } = context.auth.requireAuth()
    return {
        actorUserId: user.id,
        actorLabel: user.name.trim() || user.email || user.id,
        path,
    }
}

/** The TLS audit actor uses the same session identity as the swarm audit rows. */
function tlsActor(
    context: Parameters<typeof swarmActor>[0],
    path: string
): TlsAuditActor {
    return swarmActor(context, path)
}

/**
 * The Network section's procedures. The contract carries every path, so each decorator names
 * the procedure and nothing else.
 */
@Controller()
export class NetworkController {
    // ─── Reads ────────────────────────────────────────────────────────────

    @Implement(bffContract.network.overview)
    overview() {
        return procedure(bffContract.network.overview)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const reads = yield* NetworkReadService
                return yield* reads.overview()
            })
    }

    @Implement(bffContract.network.tunnels)
    tunnels() {
        return procedure(bffContract.network.tunnels)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const reads = yield* NetworkReadService
                return yield* reads.tunnels()
            })
    }

    @Implement(bffContract.network.tunnelDetail)
    tunnelDetail() {
        return procedure(bffContract.network.tunnelDetail)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const reads = yield* NetworkReadService
                return yield* reads.tunnelDetail(input.query)
            })
    }

    @Implement(bffContract.network.dnsProviders)
    dnsProviders() {
        return procedure(bffContract.network.dnsProviders)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const reads = yield* NetworkReadService
                return yield* reads.dnsProviders()
            })
    }

    @Implement(bffContract.network.dockerNetworks)
    dockerNetworks() {
        return procedure(bffContract.network.dockerNetworks)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const reads = yield* NetworkReadService
                return yield* reads.dockerNetworks()
            })
    }

    @Implement(bffContract.network.dnsZones)
    dnsZones() {
        return procedure(bffContract.network.dnsZones)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const reads = yield* NetworkReadService
                return yield* reads.dnsZones(input.query)
            })
    }

    @Implement(bffContract.network.inspectDomain)
    inspectDomain() {
        return procedure(bffContract.network.inspectDomain)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const reads = yield* NetworkReadService
                return yield* reads.inspectDomain(input.query)
            })
    }

    @Implement(bffContract.network.dnsRecords)
    dnsRecords() {
        return procedure(bffContract.network.dnsRecords)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const reads = yield* NetworkReadService
                return yield* reads.dnsRecords(input.query)
            })
    }

    @Implement(bffContract.network.dnsRecordCheck)
    dnsRecordCheck() {
        return procedure(bffContract.network.dnsRecordCheck)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const reads = yield* NetworkReadService
                return yield* reads.dnsRecordCheck(input.query)
            })
    }

    @Implement(bffContract.network.publicIp)
    publicIp() {
        return procedure(bffContract.network.publicIp)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const reads = yield* NetworkReadService
                return yield* reads.publicIp()
            })
    }

    @Implement(bffContract.network.certificates)
    certificates() {
        return procedure(bffContract.network.certificates)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const reads = yield* NetworkReadService
                return yield* reads.certificates()
            })
    }

    @Implement(bffContract.network.managedCertificates)
    managedCertificates() {
        return procedure(bffContract.network.managedCertificates)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const reads = yield* NetworkReadService
                return yield* reads.managedCertificates()
            })
    }

    @Implement(bffContract.network.certificateAssignments)
    certificateAssignments() {
        return procedure(bffContract.network.certificateAssignments)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const reads = yield* NetworkReadService
                return yield* reads.certificateAssignments()
            })
    }

    @Implement(bffContract.network.tlsSettings)
    tlsSettings() {
        return procedure(bffContract.network.tlsSettings)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const reads = yield* NetworkReadService
                return yield* reads.tlsSettings()
            })
    }

    @Implement(bffContract.network.certificateAttempts)
    certificateAttempts() {
        return procedure(bffContract.network.certificateAttempts)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const reads = yield* NetworkReadService
                return yield* reads.certificateAttempts(input.query ?? {})
            })
    }

    // ─── Lane changes ─────────────────────────────────────────────────────

    @Implement(bffContract.network.setPrivateLane)
    setPrivateLane() {
        return procedure(bffContract.network.setPrivateLane)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.setPrivateLane(input)
            })
    }

    @Implement(bffContract.network.setConsoleVisibility)
    setConsoleVisibility() {
        return procedure(bffContract.network.setConsoleVisibility)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.setConsoleVisibility(input)
            })
    }

    @Implement(bffContract.network.prepareDomain)
    prepareDomain() {
        return procedure(bffContract.network.prepareDomain)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.prepareDomain(input)
            })
    }

    @Implement(bffContract.network.servePublicLane)
    servePublicLane() {
        return procedure(bffContract.network.servePublicLane)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.servePublicLane(input)
            })
    }

    @Implement(bffContract.network.pausePublicLane)
    pausePublicLane() {
        return procedure(bffContract.network.pausePublicLane)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const writes = yield* NetworkWriteService
                return yield* writes.pausePublicLane()
            })
    }

    @Implement(bffContract.network.resumePublicLane)
    resumePublicLane() {
        return procedure(bffContract.network.resumePublicLane)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const writes = yield* NetworkWriteService
                return yield* writes.resumePublicLane()
            })
    }

    @Implement(bffContract.network.teardownPublicLane)
    teardownPublicLane() {
        return procedure(bffContract.network.teardownPublicLane)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const writes = yield* NetworkWriteService
                return yield* writes.teardownPublicLane()
            })
    }

    // ─── Checks ───────────────────────────────────────────────────────────

    @Implement(bffContract.network.checkLane)
    checkLane() {
        return procedure(bffContract.network.checkLane)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.checkLane(input)
            })
    }

    @Implement(bffContract.network.checkHostname)
    checkHostname() {
        return procedure(bffContract.network.checkHostname)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.checkHostname(input)
            })
    }

    // ─── Certificates ─────────────────────────────────────────────────────

    @Implement(bffContract.network.refreshCertificates)
    refreshCertificates() {
        return procedure(bffContract.network.refreshCertificates)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const writes = yield* NetworkWriteService
                return yield* writes.refreshCertificates()
            })
    }

    @Implement(bffContract.network.uploadCertificate)
    uploadCertificate() {
        return procedure(bffContract.network.uploadCertificate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                return yield* writes.uploadCertificate(
                    input,
                    tlsActor(context, '/network/certificates/managed/upload')
                )
            })
    }

    @Implement(bffContract.network.assignCertificate)
    assignCertificate() {
        return procedure(bffContract.network.assignCertificate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                return yield* writes.assignCertificate(
                    input,
                    tlsActor(context, '/network/certificates/managed/assign')
                )
            })
    }

    @Implement(bffContract.network.revokeCertificate)
    revokeCertificate() {
        return procedure(bffContract.network.revokeCertificate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                return yield* writes.revokeCertificate(
                    input,
                    tlsActor(context, '/network/certificates/managed/revoke')
                )
            })
    }

    @Implement(bffContract.network.updateTlsSettings)
    updateTlsSettings() {
        return procedure(bffContract.network.updateTlsSettings)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                return yield* writes.updateTlsSettings(
                    input,
                    tlsActor(context, '/network/tls/settings')
                )
            })
    }

    @Implement(bffContract.network.checkCertificateReachability)
    checkCertificateReachability() {
        return procedure(bffContract.network.checkCertificateReachability)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.checkCertificateReachability(input)
            })
    }

    @Implement(bffContract.network.issueCertificate)
    issueCertificate() {
        return procedure(bffContract.network.issueCertificate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                return yield* writes.issueCertificate(
                    input,
                    tlsActor(context, '/network/certificates/issue')
                )
            })
    }

    // ─── Reachability console ─────────────────────────────────────────────

    @Implement(bffContract.network.reachability)
    reachability() {
        return procedure(bffContract.network.reachability)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const reads = yield* NetworkReadService
                return yield* reads.reachability()
            })
    }

    /** A probe, not a change: any operator who may see the state may ask for a fresh one. */
    @Implement(bffContract.network.probeReachability)
    probeReachability() {
        return procedure(bffContract.network.probeReachability)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const reads = yield* NetworkReadService
                return yield* reads.probeReachability()
            })
    }

    @Implement(bffContract.network.setReachabilityConfig)
    setReachabilityConfig() {
        return procedure(bffContract.network.setReachabilityConfig)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.setReachabilityConfig(input)
            })
    }

    // ─── Swarm data ───────────────────────────────────────────────────────

    @Implement(bffContract.network.swarmData)
    swarmData() {
        return procedure(bffContract.network.swarmData)
            .use(requireAuth())
            .use(accessDelegated(SWARM_DATA_DELEGATED))
            .effect(function* () {
                const reads = yield* NetworkReadService
                return yield* reads.swarmData()
            })
    }

    @Implement(bffContract.network.createSwarmData)
    createSwarmData() {
        return procedure(bffContract.network.createSwarmData)
            .use(requireAuth())
            .use(requirePlatformRole([...SWARM_OPERATOR_ROLES]))
            .use(accessDelegated(SWARM_DATA_DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                const created = yield* writes.createSwarmData(input)
                yield* recordSwarmAudit(
                    {
                        kind: created.kind,
                        action: 'create',
                        name: created.name,
                    },
                    swarmActor(context, '/network/swarm/data/create')
                )
                return created
            })
    }

    @Implement(bffContract.network.removeSwarmData)
    removeSwarmData() {
        return procedure(bffContract.network.removeSwarmData)
            .use(requireAuth())
            .use(requirePlatformRole([...SWARM_OPERATOR_ROLES]))
            .use(accessDelegated(SWARM_DATA_DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                const removed = yield* writes.removeSwarmData(input)
                yield* recordSwarmAudit(
                    {
                        kind: input.kind,
                        action: 'remove',
                        name: input.name,
                    },
                    swarmActor(context, '/network/swarm/data/remove')
                )
                return removed
            })
    }

    @Implement(bffContract.network.rotateSwarmData)
    rotateSwarmData() {
        return procedure(bffContract.network.rotateSwarmData)
            .use(requireAuth())
            .use(requirePlatformRole([...SWARM_OPERATOR_ROLES]))
            .use(accessDelegated(SWARM_DATA_DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                const rotated = yield* writes.rotateSwarmData(input)
                yield* recordSwarmAudit(
                    {
                        kind: input.kind,
                        action: 'rotate',
                        name: input.name,
                        updatedServices: rotated.updatedServices,
                        removedOld: rotated.removedOld,
                    },
                    swarmActor(context, '/network/swarm/data/rotate')
                )
                return rotated
            })
    }

    @Implement(bffContract.network.mountSwarmData)
    mountSwarmData() {
        return procedure(bffContract.network.mountSwarmData)
            .use(requireAuth())
            .use(requirePlatformRole([...SWARM_OPERATOR_ROLES]))
            .use(accessDelegated(SWARM_DATA_DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                const mounted = yield* writes.mountSwarmData(input)
                yield* recordSwarmAudit(
                    {
                        kind: input.kind,
                        action: 'mount',
                        name: input.name,
                        serviceName: input.serviceName,
                    },
                    swarmActor(context, '/network/swarm/data/mount')
                )
                return mounted
            })
    }

    @Implement(bffContract.network.unmountSwarmData)
    unmountSwarmData() {
        return procedure(bffContract.network.unmountSwarmData)
            .use(requireAuth())
            .use(requirePlatformRole([...SWARM_OPERATOR_ROLES]))
            .use(accessDelegated(SWARM_DATA_DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                const unmounted = yield* writes.unmountSwarmData(input)
                yield* recordSwarmAudit(
                    {
                        kind: input.kind,
                        action: 'unmount',
                        name: input.name,
                        serviceName: input.serviceName,
                    },
                    swarmActor(context, '/network/swarm/data/unmount')
                )
                return unmounted
            })
    }

    // ─── Docker networks ──────────────────────────────────────────────────

    @Implement(bffContract.network.createDockerNetwork)
    createDockerNetwork() {
        return procedure(bffContract.network.createDockerNetwork)
            .use(requireAuth())
            .use(requirePlatformRole([...SWARM_OPERATOR_ROLES]))
            .use(accessDelegated(SWARM_DATA_DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                const created = yield* writes.createDockerNetwork(input)
                yield* recordDockerNetworkAudit(
                    { action: 'create', networkName: created.name },
                    swarmActor(context, '/network/docker/networks/create')
                )
                return created
            })
    }

    @Implement(bffContract.network.removeDockerNetwork)
    removeDockerNetwork() {
        return procedure(bffContract.network.removeDockerNetwork)
            .use(requireAuth())
            .use(requirePlatformRole([...SWARM_OPERATOR_ROLES]))
            .use(accessDelegated(SWARM_DATA_DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                const removed = yield* writes.removeDockerNetwork(input)
                yield* recordDockerNetworkAudit(
                    {
                        action: 'remove',
                        networkName: input.networkIdOrName,
                    },
                    swarmActor(context, '/network/docker/networks/remove')
                )
                return removed
            })
    }

    @Implement(bffContract.network.connectDockerNetwork)
    connectDockerNetwork() {
        return procedure(bffContract.network.connectDockerNetwork)
            .use(requireAuth())
            .use(requirePlatformRole([...SWARM_OPERATOR_ROLES]))
            .use(accessDelegated(SWARM_DATA_DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                const connected = yield* writes.connectDockerNetwork(input)
                yield* recordDockerNetworkAudit(
                    {
                        action: 'connect',
                        networkName: input.networkIdOrName,
                        containerId: input.containerId,
                    },
                    swarmActor(context, '/network/docker/networks/connect')
                )
                return connected
            })
    }

    @Implement(bffContract.network.disconnectDockerNetwork)
    disconnectDockerNetwork() {
        return procedure(bffContract.network.disconnectDockerNetwork)
            .use(requireAuth())
            .use(requirePlatformRole([...SWARM_OPERATOR_ROLES]))
            .use(accessDelegated(SWARM_DATA_DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* NetworkWriteService
                const disconnected =
                    yield* writes.disconnectDockerNetwork(input)
                yield* recordDockerNetworkAudit(
                    {
                        action: 'disconnect',
                        networkName: input.networkIdOrName,
                        containerId: input.containerId,
                    },
                    swarmActor(context, '/network/docker/networks/disconnect')
                )
                return disconnected
            })
    }

    // ─── DNS accounts ─────────────────────────────────────────────────────

    @Implement(bffContract.network.createDnsProvider)
    createDnsProvider() {
        return procedure(bffContract.network.createDnsProvider)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.createDnsProvider(input)
            })
    }

    @Implement(bffContract.network.updateDnsProvider)
    updateDnsProvider() {
        return procedure(bffContract.network.updateDnsProvider)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.updateDnsProvider(input)
            })
    }

    @Implement(bffContract.network.removeDnsProvider)
    removeDnsProvider() {
        return procedure(bffContract.network.removeDnsProvider)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.removeDnsProvider(input)
            })
    }

    @Implement(bffContract.network.verifyDnsProvider)
    verifyDnsProvider() {
        return procedure(bffContract.network.verifyDnsProvider)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.verifyDnsProvider(input)
            })
    }

    @Implement(bffContract.network.replaceDnsToken)
    replaceDnsToken() {
        return procedure(bffContract.network.replaceDnsToken)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.replaceDnsToken(input)
            })
    }

    // ─── DNS records ──────────────────────────────────────────────────────

    @Implement(bffContract.network.createDnsRecord)
    createDnsRecord() {
        return procedure(bffContract.network.createDnsRecord)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.createDnsRecord(input)
            })
    }

    @Implement(bffContract.network.updateDnsRecord)
    updateDnsRecord() {
        return procedure(bffContract.network.updateDnsRecord)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.updateDnsRecord(input)
            })
    }

    @Implement(bffContract.network.removeDnsRecord)
    removeDnsRecord() {
        return procedure(bffContract.network.removeDnsRecord)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.removeDnsRecord(input)
            })
    }

    // ─── Tunnels ──────────────────────────────────────────────────────────

    @Implement(bffContract.network.createTunnel)
    createTunnel() {
        return procedure(bffContract.network.createTunnel)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.createTunnel(input)
            })
    }

    @Implement(bffContract.network.removeTunnel)
    removeTunnel() {
        return procedure(bffContract.network.removeTunnel)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* (_, input) {
                const writes = yield* NetworkWriteService
                return yield* writes.removeTunnel(input)
            })
    }
}
