import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, accessPublic, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { NetworkReadService } from '../services/network-read.service'
import { NetworkWriteService } from '../services/network-write.service'

/**
 * Access is delegated for every procedure here: the fleet service owns reachability, DNS
 * accounts and tunnels, and it decides what this caller may read or change. The BFF forwards
 * the caller's credentials and never takes an identity from the request body.
 */
const DELEGATED =
    'the fleet service decides what the caller may read or change; the BFF forwards the credentials'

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
