import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it, vi, type Mock } from 'vitest'

import type { StatusDomainAddInput } from '@deployer/bff-contracts/modules/status-domains/status-domains'
import type { GroupTreeView } from '@deployer/project-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    StatusDomainAcmeSolverUnavailableError,
    StatusDomainCertificateFailedError,
    StatusDomainCertificateInvalidError,
    StatusDomainDnsUnavailableError,
    StatusDomainHostnameInvalidError,
    StatusDomainHostnameTakenError,
    StatusDomainNotFoundError,
    StatusDomainNotVerifiedError,
    StatusDomainPageInactiveError,
    StatusDomainRecordRefusedError,
    StatusDomainRenewalNotDueError,
    StatusDomainRollbackImpossibleError,
    StatusDomainRootNotFoundError,
    StatusDomainRoutePublishError,
} from '../status-domains.errors'
import {
    AcmeCertificateSolverPort,
    DomainResolverPort,
    StatusDomainRepositoryPort,
    StatusDomainRoutePort,
    type AcmeCertificateSolverInput,
    type AcmeCertificateSolverResult,
    type AcmeCertificateSolverShape,
    type ActivateStatusDomainCertificateVersionInput,
    type DomainResolverLookup,
    type DomainResolverShape,
    type NewStatusDomainCertificateVersionInput,
    type NewStatusDomainInput,
    type StatusDomainCertificateVersionRecord,
    type StatusDomainPageRecord,
    type StatusDomainPageState,
    type StatusDomainPatch,
    type StatusDomainRecord,
    type StatusDomainRepositoryShape,
    type StatusDomainRouteBindingInput,
    type StatusDomainRouteBindingRecord,
    type StatusDomainRoutePortShape,
    type StatusDomainRoutePublishInput,
    type StatusDomainRoutePublishResult,
    type StatusDomainRouteWithdrawInput,
    type StatusDomainRouteWithdrawResult,
    type StatusDomainVerificationRecord,
} from '../status-domains.port'

import {
    StatusDomainsService,
    type StatusDomainActor,
} from './status-domains.service'

const ORG = 'org-a'
const OTHER_ORG = 'org-b'
const ROOT = '11111111-1111-4111-8111-111111111111'
const FOREIGN_ROOT = '22222222-2222-4222-8222-222222222222'
const ACTOR: StatusDomainActor = { userId: 'user-1', label: 'Ada' }
const NOW = new Date('2026-12-16T12:00:00.000Z')
const TOKEN_HEX = 'abc123'

const LEAF_CERT = `-----BEGIN CERTIFICATE-----
MIIBnTCCAUWgAwIBAgIJAK3lPwX9ldHCMAkGByqGSM49BAEwMzEZMBcGA1UEAwwQ
RGVwbG95ZXIgVGVzdCBDQTEWMBQGA1UECgwNRGVwbG95ZXIgVGVzdDAeFw0yNjEy
MTQyMzAyMDBaFw00NjEyMDkyMzAyMDBaMDMxGTAXBgNVBAMMEGFwaS5leGFtcGxl
LnRlc3QxFjAUBgNVBAoMDURlcGxveWVyIFRlc3QwWTATBgcqhkjOPQIBBggqhkjO
PQMBBwNCAAQMpbmkgMOvB1kxFNAd6tm29JIvXW8G+4swBf7J3LR1/g4ErAkkd8vC
3sPlVE7y/PE3GpHkrEJawPsrVExLR/5Lo0MwQTA/BgNVHREEODA2ghBhcGkuZXhh
bXBsZS50ZXN0gg4qLmV4YW1wbGUudGVzdIISVVBQRVIuRXhhbXBsZS5URVNUMAkG
ByqGSM49BAEDRwAwRAIgNkr5l3/6aKIfZYpl2IXHFtqGVttrvzf1nb33jtz0TM4C
IC3Bc7V9ZLUnylXlQ+/Ic9WGAL3tWeA9b6ZOUcbyDO3f
-----END CERTIFICATE-----`

const PRIVATE_KEY_BLOCK = `-----BEGIN PRIVATE KEY-----
MIIBVQIBADANBgkqhkiG9w0BAQEFAASCAT8wggE7AgEAAkEA000000000000000
-----END PRIVATE KEY-----`

function treeFor(rootId: string, rootName: string): GroupTreeView {
    return {
        version: 1,
        groups: [
            {
                id: rootId,
                parentId: null,
                name: rootName,
                slug: rootName.toLowerCase(),
                path: rootName.toLowerCase(),
                description: null,
                projectId: null,
                reserved: false,
                depth: 1,
                services: 0,
                groups: 0,
                version: 1,
            },
        ],
        services: [],
        settings: [
            {
                id: randomUUID(),
                groupId: rootId,
                key: 'statusPage.slug',
                value: 'acme-status',
                enforced: false,
                envKind: null,
            },
        ],
        allows: [],
        environments: [],
        serviceEnvironments: [],
        blueprints: [],
        ports: [],
        bindings: [],
        policies: [],
    }
}

function applyPatch(
    current: StatusDomainRecord,
    patch: StatusDomainPatch,
    at: Date
): StatusDomainRecord {
    const next: StatusDomainRecord = {
        ...current,
        ...(patch.verificationStatus === undefined
            ? {}
            : { verificationStatus: patch.verificationStatus }),
        ...(patch.lastVerifiedAt === undefined
            ? {}
            : { lastVerifiedAt: patch.lastVerifiedAt }),
        ...(patch.verificationError === undefined
            ? {}
            : { verificationError: patch.verificationError }),
        ...(patch.tlsStatus === undefined
            ? {}
            : { tlsStatus: patch.tlsStatus }),
        ...(patch.certificateSubject === undefined
            ? {}
            : { certificateSubject: patch.certificateSubject }),
        ...(patch.certificateIssuer === undefined
            ? {}
            : { certificateIssuer: patch.certificateIssuer }),
        ...(patch.certificateSerial === undefined
            ? {}
            : { certificateSerial: patch.certificateSerial }),
        ...(patch.certificateFingerprintSha256 === undefined
            ? {}
            : {
                  certificateFingerprintSha256:
                      patch.certificateFingerprintSha256,
              }),
        ...(patch.certificateNotBefore === undefined
            ? {}
            : { certificateNotBefore: patch.certificateNotBefore }),
        ...(patch.certificateNotAfter === undefined
            ? {}
            : { certificateNotAfter: patch.certificateNotAfter }),
        ...(patch.certificateSans === undefined
            ? {}
            : { certificateSans: [...patch.certificateSans] }),
        ...(patch.tlsLastError === undefined
            ? {}
            : { tlsLastError: patch.tlsLastError }),
        ...(patch.tlsRequestedAt === undefined
            ? {}
            : { tlsRequestedAt: patch.tlsRequestedAt }),
        ...(patch.tlsIssuedAt === undefined
            ? {}
            : { tlsIssuedAt: patch.tlsIssuedAt }),
        ...(patch.tlsNextRenewalAt === undefined
            ? {}
            : { tlsNextRenewalAt: patch.tlsNextRenewalAt }),
        ...(patch.updatedBy === undefined
            ? {}
            : { updatedBy: patch.updatedBy }),
        rowVersion: current.rowVersion + 1,
        updatedAt: at,
    }
    return next
}

type SolverMock = {
    readonly shape: AcmeCertificateSolverShape
    readonly requestCertificate: Mock<
        (
            input: AcmeCertificateSolverInput
        ) => Effect.Effect<AcmeCertificateSolverResult>
    >
}

type RoutePortMock = {
    readonly shape: StatusDomainRoutePortShape
    readonly publishRoute: Mock<
        (
            input: StatusDomainRoutePublishInput
        ) => Effect.Effect<StatusDomainRoutePublishResult>
    >
    readonly withdrawRoute: Mock<
        (
            input: StatusDomainRouteWithdrawInput
        ) => Effect.Effect<StatusDomainRouteWithdrawResult>
    >
}

function makeRoutePort(): RoutePortMock {
    const publishRoute = vi.fn(
        (
            input: StatusDomainRoutePublishInput
        ): Effect.Effect<StatusDomainRoutePublishResult> =>
            Effect.succeed({
                ok: true,
                provider: 'platform-routes',
                routeRef: `status-${input.hostname.replace(/[^a-z0-9]+/g, '-')}`,
                target: {
                    kind: 'container',
                    name: 'deployer-managed-web',
                    port: 3000,
                },
                tlsLane: 'public-tls',
                tlsMode: 'acme',
            })
    )
    const withdrawRoute = vi.fn(
        (
            _input: StatusDomainRouteWithdrawInput
        ): Effect.Effect<StatusDomainRouteWithdrawResult> =>
            Effect.succeed({ ok: true })
    )
    return {
        publishRoute,
        withdrawRoute,
        shape: { publishRoute, withdrawRoute },
    }
}

function makeWorld(
    options: {
        readonly solver?: 'none'
        readonly routePort?: 'none' | 'ok'
    } = {}
) {
    let now = new Date(NOW)
    const pages = new Map<string, StatusDomainPageRecord>()
    const disabledPages = new Set<string>()
    const domains = new Map<string, StatusDomainRecord>()
    const verifications: StatusDomainVerificationRecord[] = []
    const bindings = new Map<string, StatusDomainRouteBindingRecord>()
    const certificateVersions = new Map<
        string,
        StatusDomainCertificateVersionRecord[]
    >()
    const auditEvents: Record<string, unknown>[] = []
    let txtLookup: DomainResolverLookup = { ok: true, values: [] }
    let cnameLookup: DomainResolverLookup = { ok: true, values: [] }
    const resolveTxt = vi.fn((_name: string) => Effect.succeed(txtLookup))
    const resolveCname = vi.fn((_name: string) => Effect.succeed(cnameLookup))
    const resolver: DomainResolverShape = { resolveTxt, resolveCname }

    const trees = new Map<string, GroupTreeView>([
        [ORG, treeFor(ROOT, 'Acme')],
        [OTHER_ORG, treeFor(FOREIGN_ROOT, 'Foreign')],
    ])
    const projectReads = {
        effect: {
            group: {
                tree: vi.fn(() =>
                    Effect.succeed(
                        trees.get(currentOrg()) ?? treeFor(ROOT, 'Acme')
                    )
                ),
            },
        },
    }
    let activeOrg = ORG
    const currentOrg = () => activeOrg

    const pageForDomain = (
        statusPageId: string
    ): StatusDomainPageRecord | undefined =>
        [...pages.values()].find((page) => page.id === statusPageId)

    const repository: StatusDomainRepositoryShape = {
        findStatusPageByRootGroupId: (rootGroupId, organizationId) =>
            Effect.succeed(
                [...pages.values()].find(
                    (page) =>
                        page.rootGroupId === rootGroupId &&
                        page.organizationId === organizationId
                ) ?? null
            ),
        ensureStatusPageForRoot: (input) => {
            const existing = [...pages.values()].find(
                (page) =>
                    page.rootGroupId === input.rootGroupId &&
                    page.organizationId === input.organizationId
            )
            if (existing !== undefined) return Effect.succeed(existing)
            const slugTaken = [...pages.values()].some(
                (page) =>
                    page.organizationId === input.organizationId &&
                    page.slug === input.slug
            )
            if (slugTaken) return Effect.succeed(null)
            const page: StatusDomainPageRecord = {
                id: randomUUID(),
                organizationId: input.organizationId,
                rootGroupId: input.rootGroupId,
                slug: input.slug,
            }
            pages.set(page.id, page)
            return Effect.succeed(page)
        },
        findDomainByHostname: (hostname) => {
            const found = [...domains.values()].find(
                (domain) => domain.hostname === hostname
            )
            return Effect.succeed(found === undefined ? null : { id: found.id })
        },
        listDomains: (statusPageId, organizationId) =>
            Effect.succeed(
                [...domains.values()]
                    .filter(
                        (domain) =>
                            domain.statusPageId === statusPageId &&
                            domain.organizationId === organizationId
                    )
                    .sort(
                        (left, right) =>
                            right.createdAt.getTime() - left.createdAt.getTime()
                    )
            ),
        findDomainForRoot: ({ domainId, organizationId, rootGroupId }) => {
            const domain = domains.get(domainId)
            if (domain === undefined) return Effect.succeed(null)
            if (domain.organizationId !== organizationId) {
                return Effect.succeed(null)
            }
            const page = pageForDomain(domain.statusPageId)
            if (page === undefined) return Effect.succeed(null)
            if (
                page.organizationId !== organizationId ||
                page.rootGroupId !== rootGroupId
            ) {
                return Effect.succeed(null)
            }
            return Effect.succeed(domain)
        },
        insertDomain: (input: NewStatusDomainInput) => {
            if (
                [...domains.values()].some(
                    (domain) => domain.hostname === input.hostname
                )
            ) {
                return Effect.succeed(null)
            }
            const record: StatusDomainRecord = {
                id: randomUUID(),
                organizationId: input.organizationId,
                statusPageId: input.statusPageId,
                hostname: input.hostname,
                challengeType: input.challengeType,
                challengeName: input.challengeName,
                challengeToken: input.challengeToken,
                verificationStatus: 'pending',
                lastVerifiedAt: null,
                verificationError: null,
                tlsStatus: 'not_requested',
                certificateSubject: null,
                certificateIssuer: null,
                certificateSerial: null,
                certificateFingerprintSha256: null,
                certificateNotBefore: null,
                certificateNotAfter: null,
                certificateSans: [],
                tlsLastError: null,
                tlsRequestedAt: null,
                tlsIssuedAt: null,
                tlsNextRenewalAt: null,
                isActive: true,
                rowVersion: 1,
                createdBy: input.createdBy,
                updatedBy: input.createdBy,
                createdAt: new Date(now),
                updatedAt: new Date(now),
            }
            domains.set(record.id, record)
            return Effect.succeed(record)
        },
        updateDomain: ({
            domainId,
            organizationId,
            statusPageId,
            expectedRowVersion,
            patch,
        }) => {
            const current = domains.get(domainId)
            if (current === undefined) return Effect.succeed(null)
            if (
                current.organizationId !== organizationId ||
                current.statusPageId !== statusPageId ||
                current.rowVersion !== expectedRowVersion
            ) {
                return Effect.succeed(null)
            }
            const next = applyPatch(current, patch, new Date(now))
            domains.set(domainId, next)
            return Effect.succeed(next)
        },
        deleteDomain: ({
            domainId,
            organizationId,
            statusPageId,
            expectedRowVersion,
        }) => {
            const current = domains.get(domainId)
            if (current === undefined) return Effect.succeed(false)
            if (
                current.organizationId !== organizationId ||
                current.statusPageId !== statusPageId ||
                current.rowVersion !== expectedRowVersion
            ) {
                return Effect.succeed(false)
            }
            domains.delete(domainId)
            bindings.delete(domainId)
            certificateVersions.delete(domainId)
            for (let index = verifications.length - 1; index >= 0; index -= 1) {
                if (verifications[index]?.domainId === domainId) {
                    verifications.splice(index, 1)
                }
            }
            return Effect.succeed(true)
        },
        recordVerification: ({
            domainId,
            organizationId,
            statusPageId,
            expectedRowVersion,
            patch,
            attempt,
        }) => {
            const current = domains.get(domainId)
            if (current === undefined) return Effect.succeed(null)
            if (
                current.organizationId !== organizationId ||
                current.statusPageId !== statusPageId ||
                current.rowVersion !== expectedRowVersion
            ) {
                return Effect.succeed(null)
            }
            const domain = applyPatch(current, patch, new Date(now))
            domains.set(domainId, domain)
            const record: StatusDomainVerificationRecord = {
                id: randomUUID(),
                ...attempt,
            }
            verifications.push(record)
            return Effect.succeed({ domain, attempt: record })
        },
        listVerifications: ({ domainId, limit }) =>
            Effect.succeed(
                verifications
                    .filter((attempt) => attempt.domainId === domainId)
                    .sort((left, right) => {
                        const byTime =
                            right.checkedAt.getTime() - left.checkedAt.getTime()
                        return byTime !== 0
                            ? byTime
                            : right.id.localeCompare(left.id)
                    })
                    .slice(0, limit)
            ),
        findStatusPageState: (statusPageId, organizationId) => {
            const page = pages.get(statusPageId)
            if (page === undefined) return Effect.succeed(null)
            if (page.organizationId !== organizationId) {
                return Effect.succeed(null)
            }
            const state: StatusDomainPageState = {
                id: page.id,
                slug: page.slug,
                isEnabled: !disabledPages.has(page.id),
            }
            return Effect.succeed(state)
        },
        findRouteBinding: (domainId) =>
            Effect.succeed(bindings.get(domainId) ?? null),
        upsertRouteBinding: (input: StatusDomainRouteBindingInput) => {
            const existing = bindings.get(input.domainId)
            const record: StatusDomainRouteBindingRecord = {
                id: existing?.id ?? randomUUID(),
                domainId: input.domainId,
                organizationId: input.organizationId,
                hostname: input.hostname,
                routeName: input.routeName,
                provider: input.provider,
                routeRef: input.routeRef,
                target: input.target,
                tlsLane: input.tlsLane,
                tlsMode: input.tlsMode,
                status: input.status,
                refusal: input.refusal,
                publishedAt: input.publishedAt,
                withdrawnAt: input.withdrawnAt,
                createdAt: existing?.createdAt ?? input.updatedAt,
                updatedAt: input.updatedAt,
            }
            bindings.set(input.domainId, record)
            return Effect.succeed(record)
        },
        listCertificateVersions: (domainId) =>
            Effect.succeed(
                [...(certificateVersions.get(domainId) ?? [])].sort(
                    (left, right) => right.version - left.version
                )
            ),
        recordCertificateVersion: (
            input: NewStatusDomainCertificateVersionInput
        ) => {
            const current = domains.get(input.domainId)
            if (current === undefined) return Effect.succeed(null)
            if (
                current.organizationId !== input.organizationId ||
                current.statusPageId !== input.statusPageId ||
                current.rowVersion !== input.expectedRowVersion
            ) {
                return Effect.succeed(null)
            }
            const domain = applyPatch(current, input.patch, input.at)
            domains.set(input.domainId, domain)
            const versions = certificateVersions.get(input.domainId) ?? []
            const active = versions.find((entry) => entry.status === 'active')
            if (active !== undefined) {
                if (
                    active.fingerprintSha256 ===
                        input.certificate.fingerprintSha256 &&
                    active.serial === input.certificate.serial &&
                    active.notAfter.getTime() ===
                        input.certificate.notAfter.getTime()
                ) {
                    certificateVersions.set(input.domainId, versions)
                    return Effect.succeed({ domain, version: active })
                }
            }
            if (active !== undefined) {
                const superseded: StatusDomainCertificateVersionRecord = {
                    ...active,
                    status: 'superseded',
                    supersededAt: input.at,
                }
                const index = versions.indexOf(active)
                if (index >= 0) versions[index] = superseded
            }
            const nextVersion =
                versions.reduce(
                    (max, entry) => Math.max(max, entry.version),
                    0
                ) + 1
            const inserted: StatusDomainCertificateVersionRecord = {
                id: randomUUID(),
                domainId: input.domainId,
                organizationId: input.organizationId,
                version: nextVersion,
                status: 'active',
                source: input.source,
                subject: input.certificate.subject,
                issuer: input.certificate.issuer,
                serial: input.certificate.serial,
                fingerprintSha256: input.certificate.fingerprintSha256,
                notBefore: input.certificate.notBefore,
                notAfter: input.certificate.notAfter,
                sans: [...input.certificate.sans],
                nextRenewalAt: input.certificate.nextRenewalAt,
                requestedAt: input.requestedAt,
                issuedAt: input.issuedAt,
                createdBy: input.createdBy,
                supersededAt: null,
                createdAt: input.at,
            }
            certificateVersions.set(input.domainId, [...versions, inserted])
            return Effect.succeed({ domain, version: inserted })
        },
        activateCertificateVersion: (
            input: ActivateStatusDomainCertificateVersionInput
        ) => {
            const current = domains.get(input.domainId)
            if (current === undefined) return Effect.succeed(null)
            if (
                current.organizationId !== input.organizationId ||
                current.statusPageId !== input.statusPageId ||
                current.rowVersion !== input.expectedRowVersion
            ) {
                return Effect.succeed(null)
            }
            const versions = certificateVersions.get(input.domainId) ?? []
            const target = versions.find(
                (entry) =>
                    entry.id === input.versionId &&
                    entry.domainId === input.domainId &&
                    entry.organizationId === input.organizationId
            )
            if (target === undefined) return Effect.succeed(null)
            const domain = applyPatch(current, input.patch, input.at)
            domains.set(input.domainId, domain)
            if (target.status !== 'active') {
                for (let index = 0; index < versions.length; index += 1) {
                    const entry = versions[index]
                    if (entry !== undefined) {
                        if (entry.status === 'active') {
                            versions[index] = {
                                ...entry,
                                status: 'superseded',
                                supersededAt: input.at,
                            }
                        }
                    }
                }
                const targetIndex = versions.findIndex(
                    (entry) => entry.id === target.id
                )
                if (targetIndex >= 0) {
                    versions[targetIndex] = {
                        ...target,
                        status: 'active',
                        supersededAt: null,
                    }
                }
            }
            certificateVersions.set(input.domainId, versions)
            const activeTarget =
                versions.find((entry) => entry.id === target.id) ?? target
            return Effect.succeed({ domain, version: activeTarget })
        },
    }

    const audit = {
        recordQuietly: vi.fn((input: Record<string, unknown>) => {
            auditEvents.push(input)
            return Effect.void
        }),
        append: vi.fn(),
        list: vi.fn(),
        verify: vi.fn(),
        export: vi.fn(),
        retention: vi.fn(),
        updateRetention: vi.fn(),
        holds: vi.fn(),
        createHold: vi.fn(),
        approveHold: vi.fn(),
        rejectHold: vi.fn(),
        releaseHold: vi.fn(),
        prune: vi.fn(),
    }

    let solver: SolverMock | null = null
    if (options.solver !== 'none') {
        const requestCertificate = vi.fn(
            (
                _input: AcmeCertificateSolverInput
            ): Effect.Effect<AcmeCertificateSolverResult> =>
                Effect.succeed({
                    status: 'unavailable',
                    dependency: 'unused',
                    manualPath: 'unused',
                })
        )
        solver = {
            requestCertificate,
            shape: { requestCertificate },
        }
    }

    const routePort = options.routePort === 'ok' ? makeRoutePort() : null

    const service = new StatusDomainsService.live({
        now: () => new Date(now),
        token: () => TOKEN_HEX,
    })

    async function run<A, E, R>(
        org: string,
        effect: Effect.Effect<A, E, R>,
        runOptions: {
            readonly withSolver?: boolean
            readonly withRoutePort?: boolean
        } = {}
    ): Promise<A> {
        activeOrg = org
        let piped = effect.pipe(
            Effect.provideService(ProjectReadsPort, projectReads as never),
            Effect.provideService(
                StatusDomainRepositoryPort,
                repository as never
            ),
            Effect.provideService(DomainResolverPort, resolver as never),
            Effect.provideService(PlatformAuditService, audit as never),
            Effect.provideService(DatabasePort, { db: {} } as never)
        ) as Effect.Effect<A, unknown>
        if (solver !== null && runOptions.withSolver !== false) {
            piped = piped.pipe(
                Effect.provideService(
                    AcmeCertificateSolverPort,
                    solver.shape as never
                )
            )
        }
        if (routePort !== null && runOptions.withRoutePort !== false) {
            piped = piped.pipe(
                Effect.provideService(
                    StatusDomainRoutePort,
                    routePort.shape as never
                )
            )
        }
        return runWithTenant(org, () => Effect.runPromise(piped as never))
    }

    async function failure<A, E, R>(
        org: string,
        effect: Effect.Effect<A, E, R>,
        runOptions: {
            readonly withSolver?: boolean
            readonly withRoutePort?: boolean
        } = {}
    ): Promise<E> {
        return run(
            org,
            effect.pipe(Effect.flip) as unknown as Effect.Effect<E, unknown>,
            runOptions
        )
    }

    return {
        service,
        repository,
        resolver,
        resolverCalls: { resolveTxt, resolveCname },
        projectReads,
        audit,
        auditEvents,
        pages,
        disabledPages,
        domains,
        verifications,
        bindings,
        certificateVersions,
        solver,
        routePort,
        run,
        failure,
        setPageEnabled: (pageId: string, enabled: boolean) => {
            if (enabled) disabledPages.delete(pageId)
            else disabledPages.add(pageId)
        },
        setTxtLookup: (next: DomainResolverLookup) => {
            txtLookup = next
        },
        setCnameLookup: (next: DomainResolverLookup) => {
            cnameLookup = next
        },
        setNow: (next: Date) => {
            now = new Date(next)
        },
        now: () => new Date(now),
        addInput: (
            overrides: Partial<StatusDomainAddInput> = {}
        ): StatusDomainAddInput => ({
            rootId: ROOT,
            hostname: 'status.example.test',
            challengeType: 'txt',
            ...overrides,
        }),
    }
}

type World = ReturnType<typeof makeWorld>

async function addDomain(
    world: World,
    overrides: Partial<StatusDomainAddInput> = {},
    org: string = ORG,
    actor: StatusDomainActor = ACTOR
) {
    return world.run(org, world.service.add(world.addInput(overrides), actor))
}

async function addVerified(
    world: World,
    overrides: Partial<StatusDomainAddInput> = {},
    org: string = ORG
) {
    const domain = await addDomain(world, overrides, org)
    if (overrides.challengeType === 'cname') {
        world.setCnameLookup({ ok: true, values: [domain.challengeToken] })
    } else {
        world.setTxtLookup({ ok: true, values: [domain.challengeToken] })
    }
    await world.run(
        org,
        world.service.verify(
            { rootId: overrides.rootId ?? ROOT, domainId: domain.id },
            ACTOR
        )
    )
    return domain
}

const validMetadata = (overrides: Record<string, unknown> = {}) => ({
    subject: 'CN=status.example.test',
    issuer: 'CN=Example CA',
    serial: 'ABC123',
    fingerprintSha256: 'b'.repeat(64),
    notBefore: '2026-12-01T00:00:00.000Z',
    notAfter: '2027-12-01T00:00:00.000Z',
    sans: ['status.example.test'],
    ...overrides,
})

describe('status domains service: add/list/get/remove', () => {
    it('normalizes and persists a domain, creates the draft page, and lists it', async () => {
        const world = makeWorld()
        const empty = await world.run(ORG, world.service.list(ROOT))
        expect(empty.items).toEqual([])

        const added = await addDomain(world, {
            hostname: '  Status.Example.TEST. ',
        })
        expect(added.hostname).toBe('status.example.test')
        expect(added.challengeName).toBe('_deployer-verify.status.example.test')
        expect(added.challengeToken).toBe(`deployer-status-verify=${TOKEN_HEX}`)
        expect(added.challengeType).toBe('txt')
        expect(added.verificationStatus).toBe('pending')
        expect(added.tlsStatus).toBe('not_requested')
        expect(added.renewalStatus).toBe('not_applicable')
        expect(added.rowVersion).toBe(1)
        expect(added.createdBy).toBe(ACTOR.userId)

        const page = [...world.pages.values()][0]
        expect(page).toMatchObject({
            organizationId: ORG,
            rootGroupId: ROOT,
            slug: 'acme-status',
        })
        expect([...world.domains.values()][0]).toMatchObject({
            hostname: 'status.example.test',
            challengeToken: `deployer-status-verify=${TOKEN_HEX}`,
            organizationId: ORG,
        })
        expect(world.auditEvents).toHaveLength(1)
        expect(world.auditEvents[0]).toMatchObject({
            action: 'status-domain.add',
            resourceType: 'status_page_domain',
            resourceId: added.id,
            summary: 'Connected custom domain status.example.test',
        })
        expect(JSON.stringify(world.auditEvents)).not.toContain(TOKEN_HEX)

        const list = await world.run(ORG, world.service.list(ROOT))
        expect(list.items.map((item) => item.id)).toEqual([added.id])
        const fetched = await world.run(
            ORG,
            world.service.get({ rootId: ROOT, domainId: added.id })
        )
        expect(fetched).toEqual(added)
        const status = await world.run(
            ORG,
            world.service.status({ rootId: ROOT, domainId: added.id })
        )
        expect(status).toEqual(added)
    })

    it('canonicalizes IDN hostnames to punycode', async () => {
        const world = makeWorld()
        const added = await addDomain(world, { hostname: 'Bücher.Example' })
        expect(added.hostname).toBe('xn--bcher-kva.example')
    })

    it('rejects invalid hostnames without persisting', async () => {
        const world = makeWorld()
        for (const hostname of [
            'https://status.example.test',
            'status.example.test:443',
            '127.0.0.1',
            'localhost',
            '*.example.test',
        ]) {
            const error = await world.failure(
                ORG,
                world.service.add(world.addInput({ hostname }), ACTOR)
            )
            expect(error).toBeInstanceOf(StatusDomainHostnameInvalidError)
        }
        expect(world.domains.size).toBe(0)
        expect(world.auditEvents).toHaveLength(0)
    })

    it('refuses a canonical hostname conflict across tenants without leaking the owner', async () => {
        const world = makeWorld()
        const foreign = await addDomain(
            world,
            { rootId: FOREIGN_ROOT, hostname: 'shared.example.test' },
            OTHER_ORG,
            { userId: 'user-b', label: 'Bea' }
        )
        const error = await world.failure(
            ORG,
            world.service.add(
                world.addInput({ hostname: 'SHARED.Example.Test.' }),
                ACTOR
            )
        )
        expect(error).toBeInstanceOf(StatusDomainHostnameTakenError)
        const refused = error as StatusDomainHostnameTakenError
        expect('slug' in refused).toBe(false)
        expect(refused.publicMessage()).toContain('shared.example.test')
        expect(refused.publicMessage()).not.toContain(OTHER_ORG)
        expect(refused.publicMessage()).not.toContain('Foreign')
        expect(world.domains.size).toBe(1)
        expect(world.domains.get(foreign.id)?.organizationId).toBe(OTHER_ORG)
    })

    it('removes a domain, cascades its verification ledger and audits the removal', async () => {
        const world = makeWorld()
        const domain = await addVerified(world)
        expect(world.verifications).toHaveLength(1)

        const removed = await world.run(
            ORG,
            world.service.remove({ rootId: ROOT, domainId: domain.id }, ACTOR)
        )
        expect(removed).toEqual({ removed: true, domainId: domain.id })
        expect(world.domains.has(domain.id)).toBe(false)
        expect(
            world.verifications.filter((row) => row.domainId === domain.id)
        ).toHaveLength(0)
        expect(world.auditEvents.at(-1)).toMatchObject({
            action: 'status-domain.remove',
            summary: `Disconnected custom domain ${domain.hostname}`,
        })
        const error = await world.failure(
            ORG,
            world.service.get({ rootId: ROOT, domainId: domain.id })
        )
        expect(error).toBeInstanceOf(StatusDomainNotFoundError)
    })
})

describe('status domains service: DNS ownership verification', () => {
    it('verifies a matching TXT challenge and persists the attempt + audit', async () => {
        const world = makeWorld()
        const domain = await addDomain(world)
        world.setTxtLookup({
            ok: true,
            values: [` ${domain.challengeToken} `],
        })
        const result = await world.run(
            ORG,
            world.service.verify({ rootId: ROOT, domainId: domain.id }, ACTOR)
        )
        expect(world.resolverCalls.resolveTxt).toHaveBeenCalledWith(
            '_deployer-verify.status.example.test'
        )
        expect(result.domain.verificationStatus).toBe('verified')
        expect(result.domain.lastVerifiedAt).toBe(NOW.toISOString())
        expect(result.domain.verificationError).toBeNull()
        expect(result.attempt).toMatchObject({
            domainId: domain.id,
            outcome: 'verified',
            dependency: null,
            error: null,
            detail: {
                challengeType: 'txt',
                challengeName: '_deployer-verify.status.example.test',
                observedCount: 1,
            },
        })
        expect(world.domains.get(domain.id)).toMatchObject({
            verificationStatus: 'verified',
            lastVerifiedAt: NOW,
            verificationError: null,
            rowVersion: 2,
            updatedBy: ACTOR.userId,
        })
        expect(world.verifications).toHaveLength(1)
        expect(world.auditEvents.at(-1)).toMatchObject({
            action: 'status-domain.verify',
            summary: 'Verified DNS ownership for status.example.test',
        })
        const history = await world.run(
            ORG,
            world.service.history({ rootId: ROOT, domainId: domain.id })
        )
        expect(history.items).toHaveLength(1)
        expect(history.items[0]?.outcome).toBe('verified')
    })

    it('verifies a matching CNAME challenge canonically', async () => {
        const world = makeWorld()
        const domain = await addDomain(world, {
            challengeType: 'cname',
            hostname: 'status.example.test',
        })
        expect(domain.challengeToken).toBe(
            `${TOKEN_HEX}.status-verify.deployer.invalid`
        )
        world.setCnameLookup({
            ok: true,
            values: [
                `${TOKEN_HEX.toUpperCase()}.Status-Verify.Deployer.Invalid.`,
            ],
        })
        const result = await world.run(
            ORG,
            world.service.verify({ rootId: ROOT, domainId: domain.id }, ACTOR)
        )
        expect(world.resolverCalls.resolveCname).toHaveBeenCalledWith(
            '_deployer-verify.status.example.test'
        )
        expect(result.domain.verificationStatus).toBe('verified')
        expect(result.attempt.outcome).toBe('verified')
    })

    it('persists a mismatch attempt, refuses typed, and keeps append-only history', async () => {
        const world = makeWorld()
        const domain = await addVerified(world)
        world.setNow(new Date(NOW.getTime() + 60_000))
        world.setTxtLookup({ ok: true, values: ['wrong-value'] })
        const error = await world.failure(
            ORG,
            world.service.verify({ rootId: ROOT, domainId: domain.id }, ACTOR)
        )
        expect(error).toBeInstanceOf(StatusDomainRecordRefusedError)
        const refused = error as StatusDomainRecordRefusedError
        expect(refused.publicData()).toMatchObject({
            code: 'record_mismatch',
            dependency: 'dns',
            hostname: 'status.example.test',
        })
        expect(refused.publicMessage()).toContain('record_mismatch')
        expect(refused.publicMessage()).toContain(
            '_deployer-verify.status.example.test'
        )
        expect(world.domains.get(domain.id)).toMatchObject({
            verificationStatus: 'failed',
        })
        expect(world.domains.get(domain.id)?.verificationError).toContain(
            'record_mismatch'
        )
        const history = await world.run(
            ORG,
            world.service.history({ rootId: ROOT, domainId: domain.id })
        )
        expect(history.items.map((item) => item.outcome)).toEqual([
            'mismatch',
            'verified',
        ])
        expect(world.auditEvents.at(-1)).toMatchObject({
            action: 'status-domain.verify',
            summary:
                'DNS ownership verification failed for status.example.test: mismatch',
        })
        expect(JSON.stringify(world.auditEvents)).not.toContain(
            domain.challengeToken
        )
    })

    it('refuses a missing record typed and persists the attempt', async () => {
        const world = makeWorld()
        const domain = await addDomain(world)
        world.setTxtLookup({ ok: true, values: [] })
        const error = await world.failure(
            ORG,
            world.service.verify({ rootId: ROOT, domainId: domain.id }, ACTOR)
        )
        expect(error).toBeInstanceOf(StatusDomainRecordRefusedError)
        expect(
            (error as StatusDomainRecordRefusedError).publicData()
        ).toMatchObject({
            code: 'record_missing',
            dependency: 'dns',
        })
        expect(world.verifications[0]?.outcome).toBe('record_missing')
        expect(world.domains.get(domain.id)?.verificationStatus).toBe('failed')
    })

    it('refuses dns_unavailable naming the dependency and persists the failed attempt', async () => {
        const world = makeWorld()
        const domain = await addDomain(world)
        world.setTxtLookup({
            ok: false,
            code: 'unavailable',
            reason: 'ECONNREFUSED',
        })
        const error = await world.failure(
            ORG,
            world.service.verify({ rootId: ROOT, domainId: domain.id }, ACTOR)
        )
        expect(error).toBeInstanceOf(StatusDomainDnsUnavailableError)
        const refused = error as StatusDomainDnsUnavailableError
        expect(refused.publicData()).toMatchObject({
            code: 'dns_unavailable',
            dependency: 'dns-resolver',
            hostname: 'status.example.test',
        })
        expect(refused.publicMessage()).toContain('manual path:')
        expect(world.verifications[0]).toMatchObject({
            outcome: 'dns_unavailable',
            dependency: 'dns-resolver',
        })
        expect(world.domains.get(domain.id)?.verificationStatus).toBe('failed')
    })
})

describe('status domains service: TLS certificate state machine', () => {
    it('refuses issuance before ownership verification', async () => {
        const world = makeWorld()
        const domain = await addDomain(world)
        const error = await world.failure(
            ORG,
            world.service.requestCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(error).toBeInstanceOf(StatusDomainNotVerifiedError)
        expect(
            (error as StatusDomainNotVerifiedError).publicData()
        ).toMatchObject({
            code: 'domain_not_verified',
        })
        expect(world.solver?.requestCertificate).not.toHaveBeenCalled()
        expect(world.domains.get(domain.id)?.tlsStatus).toBe('not_requested')
    })

    it('persists the failed state and refuses acme_solver_unavailable when no solver is wired', async () => {
        const world = makeWorld({ solver: 'none' })
        const domain = await addVerified(world)
        const error = await world.failure(
            ORG,
            world.service.requestCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            ),
            { withSolver: false }
        )
        expect(error).toBeInstanceOf(StatusDomainAcmeSolverUnavailableError)
        const refused = error as StatusDomainAcmeSolverUnavailableError
        expect(refused.publicData()).toMatchObject({
            code: 'acme_solver_unavailable',
            dependency: 'acme-http-01-solver',
            hostname: 'status.example.test',
        })
        expect(refused.publicMessage()).toContain('manual path:')
        expect(world.domains.get(domain.id)).toMatchObject({
            tlsStatus: 'failed',
        })
        expect(world.domains.get(domain.id)?.tlsLastError).toContain(
            'acme_solver_unavailable'
        )
        expect(world.domains.get(domain.id)?.tlsIssuedAt).toBeNull()
        expect(world.auditEvents.at(-1)).toMatchObject({
            action: 'status-domain.certificate.request',
            summary:
                'Certificate request refused for status.example.test: acme_solver_unavailable',
        })
        expect(JSON.stringify(world.auditEvents)).not.toContain(
            domain.challengeToken
        )
    })

    it('persists pending and failed solver outcomes honestly', async () => {
        const world = makeWorld()
        const domain = await addVerified(world)
        world.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({ status: 'pending', detail: 'awaiting challenge' })
        )
        const pending = await world.run(
            ORG,
            world.service.requestCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(pending.tlsStatus).toBe('pending')
        expect(pending.tlsLastError).toBe('awaiting challenge')
        expect(pending.certificate).toBeNull()
        expect(pending.tlsRequestedAt).toBe(NOW.toISOString())
        expect(world.domains.get(domain.id)?.tlsStatus).toBe('pending')

        world.setNow(new Date(NOW.getTime() + 60_000))
        world.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({
                status: 'failed',
                detail: 'challenge rejected',
            })
        )
        const error = await world.failure(
            ORG,
            world.service.requestCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(error).toBeInstanceOf(StatusDomainCertificateFailedError)
        expect(
            (error as StatusDomainCertificateFailedError).publicData()
        ).toMatchObject({
            code: 'certificate_failed',
            dependency: 'acme-http-01-solver',
        })
        expect(world.domains.get(domain.id)).toMatchObject({
            tlsStatus: 'failed',
        })
        expect(world.domains.get(domain.id)?.tlsLastError).toContain(
            'challenge rejected'
        )
    })

    it('accepts valid solver metadata, persists public fields only and derives valid/expiring', async () => {
        const world = makeWorld()
        const domain = await addVerified(world)
        world.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({
                status: 'issued',
                certificate: validMetadata(),
            })
        )
        const issued = await world.run(
            ORG,
            world.service.requestCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(issued.tlsStatus).toBe('issued')
        expect(issued.renewalStatus).toBe('valid')
        expect(issued.certificate).toEqual({
            subject: 'CN=status.example.test',
            issuer: 'CN=Example CA',
            serial: 'ABC123',
            fingerprintSha256: 'b'.repeat(64),
            notBefore: '2026-12-01T00:00:00.000Z',
            notAfter: '2027-12-01T00:00:00.000Z',
            sans: ['status.example.test'],
        })
        expect(issued.tlsIssuedAt).toBe(NOW.toISOString())
        expect(issued.tlsRequestedAt).toBe(NOW.toISOString())
        expect(issued.tlsNextRenewalAt).toBe('2027-11-01T00:00:00.000Z')
        expect(issued.tlsLastError).toBeNull()
        expect(world.domains.get(domain.id)).toMatchObject({
            certificateSubject: 'CN=status.example.test',
            certificateIssuer: 'CN=Example CA',
            certificateSerial: 'ABC123',
            certificateFingerprintSha256: 'b'.repeat(64),
            certificateSans: ['status.example.test'],
            tlsStatus: 'issued',
        })
        expect(JSON.stringify(world.domains.get(domain.id))).not.toMatch(
            /PRIVATE KEY|BEGIN CERTIFICATE/
        )
        expect(world.auditEvents.at(-1)).toMatchObject({
            action: 'status-domain.certificate.request',
            summary: 'Issued TLS certificate for status.example.test',
        })

        // Metadata within 30 days of expiry derives expiring without a write.
        const expiringWorld = makeWorld()
        const expiringDomain = await addVerified(expiringWorld)
        expiringWorld.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({
                status: 'issued',
                certificate: validMetadata({
                    notAfter: '2027-01-10T00:00:00.000Z',
                }),
            })
        )
        const expiring = await expiringWorld.run(
            ORG,
            expiringWorld.service.requestCertificate(
                { rootId: ROOT, domainId: expiringDomain.id },
                ACTOR
            )
        )
        expect(expiring.tlsStatus).toBe('expiring')
        expect(expiring.renewalStatus).toBe('expiring')
    })

    it('rejects expired/san-mismatched/invalid solver certificates and private-key PEM', async () => {
        const cases: {
            readonly result: AcmeCertificateSolverResult
            readonly code: string
        }[] = [
            {
                result: {
                    status: 'issued',
                    certificate: validMetadata({
                        notBefore: '2026-11-01T00:00:00.000Z',
                        notAfter: '2026-12-01T00:00:00.000Z',
                    }),
                },
                code: 'certificate_expired',
            },
            {
                result: {
                    status: 'issued',
                    certificate: validMetadata({
                        sans: ['other.example.test'],
                    }),
                },
                code: 'certificate_hostname_mismatch',
            },
            {
                result: {
                    status: 'issued',
                    certificate: validMetadata({
                        fingerprintSha256: 'abc',
                    }),
                },
                code: 'certificate_invalid',
            },
        ]
        for (const entry of cases) {
            const world = makeWorld()
            const domain = await addVerified(world)
            world.solver?.requestCertificate.mockReturnValueOnce(
                Effect.succeed(entry.result)
            )
            const error = await world.failure(
                ORG,
                world.service.requestCertificate(
                    { rootId: ROOT, domainId: domain.id },
                    ACTOR
                )
            )
            expect(error).toBeInstanceOf(StatusDomainCertificateInvalidError)
            expect(
                (error as StatusDomainCertificateInvalidError).publicData()
            ).toMatchObject({ code: entry.code })
            expect(world.domains.get(domain.id)).toMatchObject({
                tlsStatus: 'failed',
            })
            expect(world.domains.get(domain.id)?.tlsLastError).toContain(
                entry.code
            )
        }

        const pemWorld = makeWorld()
        const pemDomain = await addVerified(pemWorld, {
            hostname: 'api.example.test',
        })
        pemWorld.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({ status: 'issued', certificatePem: LEAF_CERT })
        )
        const issued = await pemWorld.run(
            ORG,
            pemWorld.service.requestCertificate(
                { rootId: ROOT, domainId: pemDomain.id },
                ACTOR
            )
        )
        expect(issued.certificate?.fingerprintSha256).toBe(
            '6c9734a2f98afc41916254beebe92a330b6503abc76a58bc871f31f69a758691'
        )
        expect(
            JSON.stringify(pemWorld.domains.get(pemDomain.id))
        ).not.toContain('BEGIN CERTIFICATE')

        const badPemWorld = makeWorld()
        const badPemDomain = await addVerified(badPemWorld, {
            hostname: 'api.example.test',
        })
        badPemWorld.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({
                status: 'issued',
                certificatePem: PRIVATE_KEY_BLOCK,
            })
        )
        const error = await badPemWorld.failure(
            ORG,
            badPemWorld.service.requestCertificate(
                { rootId: ROOT, domainId: badPemDomain.id },
                ACTOR
            )
        )
        expect(error).toBeInstanceOf(StatusDomainCertificateInvalidError)
        expect(
            (error as StatusDomainCertificateInvalidError).publicData()
        ).toMatchObject({ code: 'private_key_rejected' })
        expect(
            JSON.stringify(badPemWorld.domains.get(badPemDomain.id))
        ).not.toContain(PRIVATE_KEY_BLOCK)
    })

    it('installs a manual public PEM chain as metadata only and rejects bad material', async () => {
        const world = makeWorld()
        const domain = await addVerified(world, {
            hostname: 'api.example.test',
        })
        const installed = await world.run(
            ORG,
            world.service.installCertificate(
                {
                    rootId: ROOT,
                    domainId: domain.id,
                    certificatePem: `${LEAF_CERT}\n`,
                },
                ACTOR
            )
        )
        expect(installed.tlsStatus).toBe('issued')
        expect(installed.certificate?.fingerprintSha256).toBe(
            '6c9734a2f98afc41916254beebe92a330b6503abc76a58bc871f31f69a758691'
        )
        expect(installed.certificate?.sans).toEqual([
            'api.example.test',
            '*.example.test',
            'upper.example.test',
        ])
        expect(installed.tlsIssuedAt).toBe(NOW.toISOString())
        expect(installed.tlsNextRenewalAt).toBe('2046-11-09T23:02:00.000Z')
        const stored = world.domains.get(domain.id)
        expect(stored).toMatchObject({
            tlsStatus: 'issued',
            certificateFingerprintSha256:
                '6c9734a2f98afc41916254beebe92a330b6503abc76a58bc871f31f69a758691',
            tlsLastError: null,
        })
        expect(JSON.stringify(stored)).not.toMatch(
            /BEGIN CERTIFICATE|PRIVATE KEY|MIIBnTCC/
        )
        expect(world.auditEvents.at(-1)).toMatchObject({
            action: 'status-domain.certificate.install',
            summary: 'Installed manual TLS certificate for api.example.test',
        })

        const rejects: {
            readonly pem: string
            readonly code: string
            readonly hostname: string
        }[] = [
            {
                pem: `${LEAF_CERT}\n${PRIVATE_KEY_BLOCK}`,
                code: 'private_key_rejected',
                hostname: 'api.example.test',
            },
            {
                pem: 'not a certificate',
                code: 'certificate_invalid',
                hostname: 'api.example.test',
            },
            {
                pem: LEAF_CERT,
                code: 'certificate_hostname_mismatch',
                hostname: 'elsewhere.test',
            },
        ]
        for (const entry of rejects) {
            const rejectWorld = makeWorld()
            const rejectDomain = await addVerified(rejectWorld, {
                hostname: entry.hostname,
            })
            const error = await rejectWorld.failure(
                ORG,
                rejectWorld.service.installCertificate(
                    {
                        rootId: ROOT,
                        domainId: rejectDomain.id,
                        certificatePem: entry.pem,
                    },
                    ACTOR
                )
            )
            expect(error).toBeInstanceOf(StatusDomainCertificateInvalidError)
            expect(
                (error as StatusDomainCertificateInvalidError).publicData()
            ).toMatchObject({ code: entry.code })
            expect(rejectWorld.domains.get(rejectDomain.id)).toMatchObject({
                tlsStatus: 'failed',
            })
            expect(
                rejectWorld.domains.get(rejectDomain.id)?.tlsLastError
            ).toContain(entry.code)
            expect(
                JSON.stringify(rejectWorld.domains.get(rejectDomain.id))
            ).not.toContain('BEGIN CERTIFICATE')
        }

        // Expired PEM (the fixture expires 2046-12-09).
        const expiredWorld = makeWorld()
        const expiredDomain = await addVerified(expiredWorld, {
            hostname: 'api.example.test',
        })
        expiredWorld.setNow(new Date('2050-01-01T00:00:00.000Z'))
        const expiredError = await expiredWorld.failure(
            ORG,
            expiredWorld.service.installCertificate(
                {
                    rootId: ROOT,
                    domainId: expiredDomain.id,
                    certificatePem: LEAF_CERT,
                },
                ACTOR
            )
        )
        expect(expiredError).toBeInstanceOf(StatusDomainCertificateInvalidError)
        expect(
            (expiredError as StatusDomainCertificateInvalidError).publicData()
        ).toMatchObject({ code: 'certificate_expired' })
    })

    it('derives expiring and expired TLS state from the persisted certificate over time', async () => {
        const world = makeWorld()
        const domain = await addVerified(world, {
            hostname: 'api.example.test',
        })
        await world.run(
            ORG,
            world.service.installCertificate(
                {
                    rootId: ROOT,
                    domainId: domain.id,
                    certificatePem: LEAF_CERT,
                },
                ACTOR
            )
        )
        world.setNow(new Date('2046-11-20T00:00:00.000Z'))
        const expiring = await world.run(
            ORG,
            world.service.get({ rootId: ROOT, domainId: domain.id })
        )
        expect(expiring.tlsStatus).toBe('expiring')
        expect(expiring.renewalStatus).toBe('expiring')

        world.setNow(new Date('2046-12-10T00:00:00.000Z'))
        const expired = await world.run(
            ORG,
            world.service.get({ rootId: ROOT, domainId: domain.id })
        )
        expect(expired.tlsStatus).toBe('expired')
        expect(expired.renewalStatus).toBe('expired')
    })

    it('refuses manual install for an unverified domain', async () => {
        const world = makeWorld()
        const domain = await addDomain(world, { hostname: 'api.example.test' })
        const error = await world.failure(
            ORG,
            world.service.installCertificate(
                {
                    rootId: ROOT,
                    domainId: domain.id,
                    certificatePem: LEAF_CERT,
                },
                ACTOR
            )
        )
        expect(error).toBeInstanceOf(StatusDomainNotVerifiedError)
        expect(world.domains.get(domain.id)?.tlsStatus).toBe('not_requested')
    })
})

describe('status domains service: cross-tenant negatives on every procedure', () => {
    it('hides foreign roots and domains from list/add/get/status/history/verify/request/install/remove', async () => {
        const world = makeWorld()
        const foreign = await addDomain(
            world,
            { rootId: FOREIGN_ROOT, hostname: 'foreign.example.test' },
            OTHER_ORG,
            { userId: 'user-b', label: 'Bea' }
        )
        const foreignRootError = await world.failure(
            ORG,
            world.service.list(FOREIGN_ROOT)
        )
        expect(foreignRootError).toBeInstanceOf(StatusDomainRootNotFoundError)
        const foreignAddError = await world.failure(
            ORG,
            world.service.add(
                world.addInput({
                    rootId: FOREIGN_ROOT,
                    hostname: 'new.example.test',
                }),
                ACTOR
            )
        )
        expect(foreignAddError).toBeInstanceOf(StatusDomainRootNotFoundError)

        const target = { rootId: ROOT, domainId: foreign.id }
        const calls: [string, Effect.Effect<unknown, unknown>][] = [
            ['get', world.service.get(target) as never],
            ['status', world.service.status(target) as never],
            ['history', world.service.history(target) as never],
            ['verify', world.service.verify(target, ACTOR) as never],
            [
                'requestCertificate',
                world.service.requestCertificate(target, ACTOR) as never,
            ],
            [
                'installCertificate',
                world.service.installCertificate(
                    { ...target, certificatePem: LEAF_CERT },
                    ACTOR
                ) as never,
            ],
            ['remove', world.service.remove(target, ACTOR) as never],
            ['routeBinding', world.service.routeBinding(target) as never],
            [
                'publishRoute',
                world.service.publishRoute(target, ACTOR) as never,
            ],
            [
                'renewCertificate',
                world.service.renewCertificate(target, ACTOR) as never,
            ],
            [
                'rollbackCertificate',
                world.service.rollbackCertificate(target, ACTOR) as never,
            ],
        ]
        for (const [name, effect] of calls) {
            const error = await world.failure(ORG, effect)
            expect(error, name).toBeInstanceOf(StatusDomainNotFoundError)
        }
        expect(world.domains.get(foreign.id)).toMatchObject({
            id: foreign.id,
            hostname: 'foreign.example.test',
            organizationId: OTHER_ORG,
            rowVersion: 1,
        })
        expect(world.verifications).toHaveLength(0)
    })
})

describe('status domains service: route publication and TLS lane binding', () => {
    it('publishes a verified domain route binding with TLS lane and auto-publishes on verify', async () => {
        const world = makeWorld({ routePort: 'ok' })
        const domain = await addVerified(world)
        const binding = world.bindings.get(domain.id)
        expect(binding).toMatchObject({
            domainId: domain.id,
            hostname: 'status.example.test',
            routeName: 'status-status-example-test',
            provider: 'platform-routes',
            status: 'published',
            target: {
                kind: 'container',
                name: 'deployer-managed-web',
                port: 3000,
            },
            tlsLane: 'public-tls',
            tlsMode: 'acme',
            refusal: null,
        })
        expect(
            world.auditEvents.some(
                (event) =>
                    (event as { action?: string }).action ===
                    'status-domain.route.publish'
            )
        ).toBe(true)

        const read = await world.run(
            ORG,
            world.service.routeBinding({ rootId: ROOT, domainId: domain.id })
        )
        expect(read.binding).toMatchObject({
            domainId: domain.id,
            status: 'published',
            tlsLane: 'public-tls',
            tlsMode: 'acme',
        })

        const republished = await world.run(
            ORG,
            world.service.publishRoute(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(republished.status).toBe('published')
        expect(world.bindings.size).toBe(1)
    })

    it('refuses route publish with a typed dependency error and persists the refusal', async () => {
        const world = makeWorld({ routePort: 'ok' })
        const domain = await addVerified(world)
        world.routePort?.publishRoute.mockReturnValueOnce(
            Effect.succeed({
                ok: false,
                code: 'route_publish_failed',
                dependency: 'ingress-lanes',
                manualPath: 'Enable the public lane, then retry.',
                message: 'The public ingress lane is paused.',
            })
        )
        const error = await world.failure(
            ORG,
            world.service.publishRoute(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(error).toBeInstanceOf(StatusDomainRoutePublishError)
        expect(
            (error as StatusDomainRoutePublishError).publicData()
        ).toMatchObject({
            code: 'route_publish_failed',
            dependency: 'ingress-lanes',
            hostname: 'status.example.test',
        })
        expect(world.bindings.get(domain.id)).toMatchObject({
            status: 'refused',
            target: null,
            tlsLane: null,
            tlsMode: null,
            refusal: {
                code: 'route_publish_failed',
                dependency: 'ingress-lanes',
                manualPath: 'Enable the public lane, then retry.',
            },
        })
    })

    it('refuses route publish when no route publisher is wired or the page is inactive', async () => {
        const missing = makeWorld({ routePort: 'none' })
        const missingDomain = await addVerified(missing)
        const missingError = await missing.failure(
            ORG,
            missing.service.publishRoute(
                { rootId: ROOT, domainId: missingDomain.id },
                ACTOR
            ),
            { withRoutePort: false }
        )
        expect(missingError).toBeInstanceOf(StatusDomainRoutePublishError)
        const missingData = (
            missingError as StatusDomainRoutePublishError
        ).publicData()
        expect(missingData).toMatchObject({
            code: 'route_publish_failed',
            dependency: 'status-domain-route-publisher',
        })
        expect(missingData.manualPath).toEqual(
            expect.stringContaining('Enable the public lane')
        )

        const inactive = makeWorld({ routePort: 'ok' })
        const inactiveDomain = await addVerified(inactive)
        inactive.setPageEnabled(inactiveDomain.id, false)
        const pageId = [...inactive.pages.keys()][0]
        if (pageId !== undefined) inactive.setPageEnabled(pageId, false)
        const inactiveError = await inactive.failure(
            ORG,
            inactive.service.publishRoute(
                { rootId: ROOT, domainId: inactiveDomain.id },
                ACTOR
            )
        )
        expect(inactiveError).toBeInstanceOf(StatusDomainPageInactiveError)
        expect(
            (inactiveError as StatusDomainPageInactiveError).publicData()
        ).toMatchObject({
            code: 'status_page_inactive',
            hostname: 'status.example.test',
        })
        expect(inactive.bindings.get(inactiveDomain.id)).toMatchObject({
            status: 'refused',
            refusal: { code: 'status_page_inactive' },
        })
    })

    it('refuses route publish for an unverified domain and hides route binding from another tenant', async () => {
        const world = makeWorld({ routePort: 'ok' })
        const domain = await addDomain(world)
        const unverified = await world.failure(
            ORG,
            world.service.publishRoute(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(unverified).toBeInstanceOf(StatusDomainNotVerifiedError)
        expect(world.bindings.get(domain.id)).toMatchObject({
            status: 'refused',
            refusal: { code: 'domain_not_verified' },
        })

        const foreign = await addDomain(
            world,
            { rootId: FOREIGN_ROOT, hostname: 'foreign.example.test' },
            OTHER_ORG,
            { userId: 'user-b', label: 'Bea' }
        )
        const foreignRead = await world.failure(
            ORG,
            world.service.routeBinding({
                rootId: ROOT,
                domainId: foreign.id,
            })
        )
        expect(foreignRead).toBeInstanceOf(StatusDomainNotFoundError)
        const foreignPublish = await world.failure(
            ORG,
            world.service.publishRoute(
                { rootId: ROOT, domainId: foreign.id },
                ACTOR
            )
        )
        expect(foreignPublish).toBeInstanceOf(StatusDomainNotFoundError)
    })

    it('withdraws the route binding when verification fails or the domain is removed', async () => {
        const world = makeWorld({ routePort: 'ok' })
        const domain = await addVerified(world)
        expect(world.bindings.get(domain.id)?.status).toBe('published')
        world.setTxtLookup({ ok: true, values: ['wrong-value'] })
        const refused = await world.failure(
            ORG,
            world.service.verify({ rootId: ROOT, domainId: domain.id }, ACTOR)
        )
        expect(refused).toBeInstanceOf(StatusDomainRecordRefusedError)
        expect(world.bindings.get(domain.id)?.status).toBe('withdrawn')
        expect(world.routePort?.withdrawRoute).toHaveBeenCalled()

        const second = makeWorld({ routePort: 'ok' })
        const secondDomain = await addVerified(second, {
            hostname: 'second.example.test',
        })
        expect(second.bindings.get(secondDomain.id)?.status).toBe('published')
        await second.run(
            ORG,
            second.service.remove(
                { rootId: ROOT, domainId: secondDomain.id },
                ACTOR
            )
        )
        expect(second.bindings.has(secondDomain.id)).toBe(false)
        expect(second.routePort?.withdrawRoute).toHaveBeenCalled()
    })
})

describe('status domains service: renewal and rollback', () => {
    const expiringMetadata = (overrides: Record<string, unknown> = {}) =>
        validMetadata({
            notBefore: '2026-12-01T00:00:00.000Z',
            notAfter: '2027-01-10T00:00:00.000Z',
            serial: 'OLD-SERIAL',
            fingerprintSha256: 'c'.repeat(64),
            ...overrides,
        })

    it('renews an expiring certificate, keeps history, and restores the previous metadata on rollback', async () => {
        const world = makeWorld()
        const domain = await addVerified(world)
        world.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({
                status: 'issued',
                certificate: expiringMetadata(),
            })
        )
        const first = await world.run(
            ORG,
            world.service.requestCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(first.tlsStatus).toBe('expiring')
        expect(first.certificate?.serial).toBe('OLD-SERIAL')
        const oldVersion = world.certificateVersions.get(domain.id)?.[0]
        expect(oldVersion?.version).toBe(1)

        world.setNow(new Date('2026-12-20T00:00:00.000Z'))
        world.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({
                status: 'issued',
                certificate: validMetadata({
                    serial: 'NEW-SERIAL',
                    fingerprintSha256: 'd'.repeat(64),
                    notBefore: '2026-12-20T00:00:00.000Z',
                    notAfter: '2027-12-20T00:00:00.000Z',
                }),
            })
        )
        const renewed = await world.run(
            ORG,
            world.service.renewCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(renewed.tlsStatus).toBe('issued')
        expect(renewed.certificate?.serial).toBe('NEW-SERIAL')
        expect(
            world.certificateVersions
                .get(domain.id)
                ?.map((v) => [v.version, v.status, v.serial])
        ).toEqual([
            [1, 'superseded', 'OLD-SERIAL'],
            [2, 'active', 'NEW-SERIAL'],
        ])
        const renewAudit = world.auditEvents.at(-1)
        expect(renewAudit).toMatchObject({
            action: 'status-domain.certificate.renew',
        })
        expect(renewAudit?.summary).toEqual(
            expect.stringContaining('Renewed TLS certificate')
        )

        const rolledBack = await world.run(
            ORG,
            world.service.rollbackCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(rolledBack.tlsStatus).toBe('expiring')
        expect(rolledBack.renewalStatus).toBe('expiring')
        expect(rolledBack.certificate?.serial).toBe('OLD-SERIAL')
        expect(rolledBack.certificate?.fingerprintSha256).toBe('c'.repeat(64))
        expect(
            world.certificateVersions
                .get(domain.id)
                ?.map((v) => [v.version, v.status])
        ).toEqual([
            [1, 'active'],
            [2, 'superseded'],
        ])
        const rollbackAudit = world.auditEvents.at(-1)
        expect(rollbackAudit).toMatchObject({
            action: 'status-domain.certificate.rollback',
        })
        expect(rollbackAudit?.summary).toEqual(
            expect.stringContaining('Rolled back TLS certificate')
        )

        // Explicit retry of the same rollback target is idempotent.
        const retried = await world.run(
            ORG,
            world.service.rollbackCertificate(
                {
                    rootId: ROOT,
                    domainId: domain.id,
                    toVersionId: oldVersion?.id,
                },
                ACTOR
            )
        )
        expect(retried.certificate?.serial).toBe('OLD-SERIAL')
        expect(world.certificateVersions.get(domain.id)?.length).toBe(2)
    })

    it('renews an expired certificate and transitions through the derived expired state', async () => {
        const world = makeWorld()
        const domain = await addVerified(world)
        world.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({
                status: 'issued',
                certificate: expiringMetadata(),
            })
        )
        await world.run(
            ORG,
            world.service.requestCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        world.setNow(new Date('2027-01-15T00:00:00.000Z'))
        const expired = await world.run(
            ORG,
            world.service.get({ rootId: ROOT, domainId: domain.id })
        )
        expect(expired.tlsStatus).toBe('expired')
        expect(expired.renewalStatus).toBe('expired')

        world.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({
                status: 'issued',
                certificate: validMetadata({
                    notBefore: '2027-01-15T00:00:00.000Z',
                    notAfter: '2028-01-15T00:00:00.000Z',
                    serial: 'RENEWED-AFTER-EXPIRY',
                    fingerprintSha256: 'e'.repeat(64),
                }),
            })
        )
        const renewed = await world.run(
            ORG,
            world.service.renewCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(renewed.tlsStatus).toBe('issued')
        expect(renewed.renewalStatus).toBe('valid')
        expect(renewed.certificate?.serial).toBe('RENEWED-AFTER-EXPIRY')
        expect(world.certificateVersions.get(domain.id)).toHaveLength(2)
    })

    it('refuses renewal when it is not due and when no certificate exists', async () => {
        const fresh = makeWorld()
        const noCert = await addVerified(fresh)
        const noCertError = await fresh.failure(
            ORG,
            fresh.service.renewCertificate(
                { rootId: ROOT, domainId: noCert.id },
                ACTOR
            )
        )
        expect(noCertError).toBeInstanceOf(StatusDomainRenewalNotDueError)
        expect(
            (noCertError as StatusDomainRenewalNotDueError).publicData()
        ).toMatchObject({
            code: 'renewal_not_due',
            hostname: 'status.example.test',
        })
        expect(fresh.solver?.requestCertificate).not.toHaveBeenCalled()

        const world = makeWorld()
        const domain = await addVerified(world)
        world.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({
                status: 'issued',
                certificate: validMetadata(),
            })
        )
        await world.run(
            ORG,
            world.service.requestCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        const error = await world.failure(
            ORG,
            world.service.renewCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(error).toBeInstanceOf(StatusDomainRenewalNotDueError)
        const refused = error as StatusDomainRenewalNotDueError
        expect(refused.publicData()).toMatchObject({
            code: 'renewal_not_due',
            nextRenewalAt: '2027-11-01T00:00:00.000Z',
        })
        const refusedAudit = world.auditEvents.at(-1)
        expect(refusedAudit).toMatchObject({
            action: 'status-domain.certificate.renew',
        })
        expect(refusedAudit?.summary).toEqual(
            expect.stringContaining('renewal_not_due')
        )
    })

    it('persists pending renewal retry without duplicate certificate versions and maps missing solver honestly', async () => {
        const world = makeWorld()
        const domain = await addVerified(world)
        world.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({
                status: 'issued',
                certificate: expiringMetadata(),
            })
        )
        await world.run(
            ORG,
            world.service.requestCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        world.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({ status: 'pending', detail: 'awaiting challenge' })
        )
        const pending = await world.run(
            ORG,
            world.service.renewCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(pending.tlsStatus).toBe('pending')
        expect(world.certificateVersions.get(domain.id)).toHaveLength(1)

        world.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({
                status: 'issued',
                certificate: expiringMetadata(),
            })
        )
        const idempotent = await world.run(
            ORG,
            world.service.renewCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(idempotent.tlsStatus).toBe('expiring')
        expect(world.certificateVersions.get(domain.id)).toHaveLength(1)

        const noSolverWorld = makeWorld({ solver: 'none' })
        const noSolverDomain = await addVerified(noSolverWorld)
        noSolverWorld.setNow(new Date('2026-12-20T00:00:00.000Z'))
        await noSolverWorld.run(
            ORG,
            noSolverWorld.service.installCertificate(
                {
                    rootId: ROOT,
                    domainId: noSolverDomain.id,
                    certificatePem: LEAF_CERT,
                },
                ACTOR
            )
        )
        noSolverWorld.setNow(new Date('2046-11-20T00:00:00.000Z'))
        const missingError = await noSolverWorld.failure(
            ORG,
            noSolverWorld.service.renewCertificate(
                { rootId: ROOT, domainId: noSolverDomain.id },
                ACTOR
            ),
            { withSolver: false }
        )
        expect(missingError).toBeInstanceOf(
            StatusDomainAcmeSolverUnavailableError
        )
        const noSolverRow = noSolverWorld.domains.get(noSolverDomain.id)
        expect(noSolverRow).toMatchObject({
            tlsStatus: 'failed',
        })
        expect(noSolverRow?.certificateSerial).toEqual(expect.any(String))
    })

    it('refuses rollback when no previous metadata exists or it is expired, and hides foreign domains', async () => {
        const world = makeWorld()
        const domain = await addVerified(world)
        world.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({
                status: 'issued',
                certificate: expiringMetadata(),
            })
        )
        await world.run(
            ORG,
            world.service.requestCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        const noPrevious = await world.failure(
            ORG,
            world.service.rollbackCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(noPrevious).toBeInstanceOf(StatusDomainRollbackImpossibleError)
        expect(
            (noPrevious as StatusDomainRollbackImpossibleError).publicData()
        ).toMatchObject({
            code: 'rollback_impossible',
            reason: 'no_previous_certificate',
        })

        // Add a newer cert, then move past the old cert's expiry.
        world.solver?.requestCertificate.mockReturnValueOnce(
            Effect.succeed({
                status: 'issued',
                certificate: validMetadata({
                    notBefore: '2026-12-20T00:00:00.000Z',
                    notAfter: '2027-12-20T00:00:00.000Z',
                    serial: 'NEW-SERIAL',
                    fingerprintSha256: 'd'.repeat(64),
                }),
            })
        )
        world.setNow(new Date('2026-12-20T00:00:00.000Z'))
        await world.run(
            ORG,
            world.service.renewCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        world.setNow(new Date('2027-02-01T00:00:00.000Z'))
        const expired = await world.failure(
            ORG,
            world.service.rollbackCertificate(
                { rootId: ROOT, domainId: domain.id },
                ACTOR
            )
        )
        expect(expired).toBeInstanceOf(StatusDomainRollbackImpossibleError)
        expect(
            (expired as StatusDomainRollbackImpossibleError).publicData()
        ).toMatchObject({
            reason: 'previous_certificate_expired',
        })

        const foreign = await addDomain(
            world,
            { rootId: FOREIGN_ROOT, hostname: 'foreign.example.test' },
            OTHER_ORG,
            { userId: 'user-b', label: 'Bea' }
        )
        const foreignRollback = await world.failure(
            ORG,
            world.service.rollbackCertificate(
                { rootId: ROOT, domainId: foreign.id },
                ACTOR
            )
        )
        expect(foreignRollback).toBeInstanceOf(StatusDomainNotFoundError)
    })
})
