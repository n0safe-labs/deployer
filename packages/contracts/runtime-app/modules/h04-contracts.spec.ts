import { createHmac } from 'node:crypto'

import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import * as contracts from '../index'
import {
    GATEWAY_NODE_ASSERTION_HEADER,
    GATEWAY_NODE_ASSERTION_KEY_PURPOSE,
    RUNTIME_SCOPE_CATALOGUE,
    RUNTIME_SERVED_FEATURES,
    gatewayNodeAssertionClaimsSchema,
    runtimeAppHostnameAddInputSchema,
    runtimeAppHostnameParamsSchema,
    runtimeAppPortAllocateInputSchema,
    runtimeAppPortExposeInputSchema,
    runtimeAppPortPublicationParamsSchema,
    runtimeAppPortPublicationSchema,
    runtimeAppPortsListSchema,
    runtimeAppUrlSchema,
    runtimeAppUrlsSchema,
    runtimeCdnPurgeCreateInputSchema,
    runtimeCdnPurgeListQuerySchema,
    runtimeCdnPurgeRequestSchema,
    runtimeCdnContract,
    runtimeDomainAppContract,
    runtimeFeatureSchema,
    runtimeGatewayAppInstanceVerifyContract,
    runtimeGatewayAppInstanceVerifySchema,
    runtimeGatewayContract,
    runtimeGatewayRevokeInputSchema,
    runtimeGatewayRevokeSchema,
    runtimeGatewaySessionContract,
    runtimeGatewaySessionSchema,
    runtimeGatewayTokenExchangeContract,
    runtimeGatewayTokenExchangeInputSchema,
    runtimeGatewayTokenExchangeSchema,
    runtimeNetworkContract,
    runtimeProcedureFeature,
    runtimeProcedureForPath,
    runtimeProcedureRegistry,
    runtimeScopeSchema,
    runtimeSidecarCreateInputSchema,
    runtimeSidecarLogsQuerySchema,
    runtimeSidecarParamsSchema,
    runtimeSidecarSchema,
    runtimeSidecarSpecSchema,
    runtimeSidecarsContract,
    runtimeWebhookEndpointCreateInputSchema,
    runtimeWebhookEndpointParamsSchema,
    runtimeWebhookEndpointRotateSecretInputSchema,
    runtimeWebhookEndpointSchema,
    runtimeWebhookInboundDeliveriesQuerySchema,
    runtimeWebhookOutboundDeliveriesQuerySchema,
    runtimeWebhookOutboundDeliverySchema,
    runtimeWebhookSubscriptionCreateInputSchema,
    runtimeWebhookSubscriptionSchema,
    runtimeWebhooksContract,
    signGatewayNodeAssertion,
    verifyGatewayNodeAssertion,
} from '../index'

const NOW = '2026-01-01T00:00:00.000Z'
const UUID = '00000000-0000-4000-8000-000000000001'
const UUID_2 = '00000000-0000-4000-8000-000000000002'
const DIGEST = `ghcr.io/deployer/sidecar@sha256:${'a'.repeat(64)}`

const NEW_FEATURES = [
    'gateway',
    'network',
    'webhooks',
    'cdn',
    'sidecars',
] as const

const NEW_SCOPES = [
    'gateway.exchange',
    'gateway.read',
    'gateway.revoke',
    'network.read',
    'network.manage',
    'webhooks.read',
    'webhooks.manage',
    'cdn.read',
    'cdn.write',
    'sidecars.read',
    'sidecars.manage',
] as const

const NEW_PROCEDURES = [
    [
        'gateway.tokenExchange',
        'POST',
        '/v1/gateway/token',
        'gateway',
        'gateway.exchange',
        'agent',
        true,
    ],
    [
        'gateway.session',
        'GET',
        '/v1/gateway/session',
        'gateway',
        'gateway.read',
        'agent',
        false,
    ],
    [
        'gateway.revoke',
        'POST',
        '/v1/gateway/revoke',
        'gateway',
        'gateway.revoke',
        'agent',
        true,
    ],
    [
        'network.urls.list',
        'GET',
        '/v1/network/urls',
        'network',
        'network.read',
        'runtime',
        false,
    ],
    [
        'network.hostnames.add',
        'POST',
        '/v1/network/hostnames',
        'network',
        'network.manage',
        'runtime',
        true,
    ],
    [
        'network.hostnames.verify',
        'POST',
        '/v1/network/hostnames/{requestId}/verify',
        'network',
        'network.manage',
        'runtime',
        true,
    ],
    [
        'network.hostnames.remove',
        'DELETE',
        '/v1/network/hostnames/{requestId}',
        'network',
        'network.manage',
        'runtime',
        true,
    ],
    [
        'network.ports.list',
        'GET',
        '/v1/network/ports',
        'network',
        'network.read',
        'runtime',
        false,
    ],
    [
        'network.ports.allocate',
        'POST',
        '/v1/network/ports',
        'network',
        'network.manage',
        'runtime',
        true,
    ],
    [
        'network.ports.expose',
        'POST',
        '/v1/network/ports/{publicationId}/expose',
        'network',
        'network.manage',
        'runtime',
        true,
    ],
    [
        'network.ports.release',
        'POST',
        '/v1/network/ports/{publicationId}/release',
        'network',
        'network.manage',
        'runtime',
        true,
    ],
    [
        'webhooks.inbound.list',
        'GET',
        '/v1/webhooks/inbound',
        'webhooks',
        'webhooks.read',
        'runtime',
        false,
    ],
    [
        'webhooks.inbound.create',
        'POST',
        '/v1/webhooks/inbound',
        'webhooks',
        'webhooks.manage',
        'runtime',
        true,
    ],
    [
        'webhooks.inbound.rotateSecret',
        'POST',
        '/v1/webhooks/inbound/{endpointId}/rotate-secret',
        'webhooks',
        'webhooks.manage',
        'runtime',
        true,
    ],
    [
        'webhooks.inbound.delete',
        'DELETE',
        '/v1/webhooks/inbound/{endpointId}',
        'webhooks',
        'webhooks.manage',
        'runtime',
        true,
    ],
    [
        'webhooks.inbound.deliveries',
        'GET',
        '/v1/webhooks/inbound/deliveries',
        'webhooks',
        'webhooks.read',
        'runtime',
        false,
    ],
    [
        'webhooks.outbound.list',
        'GET',
        '/v1/webhooks/outbound',
        'webhooks',
        'webhooks.read',
        'runtime',
        false,
    ],
    [
        'webhooks.outbound.create',
        'POST',
        '/v1/webhooks/outbound',
        'webhooks',
        'webhooks.manage',
        'runtime',
        true,
    ],
    [
        'webhooks.outbound.delete',
        'DELETE',
        '/v1/webhooks/outbound/{subscriptionId}',
        'webhooks',
        'webhooks.manage',
        'runtime',
        true,
    ],
    [
        'webhooks.outbound.deliveries',
        'GET',
        '/v1/webhooks/outbound/deliveries',
        'webhooks',
        'webhooks.read',
        'runtime',
        false,
    ],
    [
        'cdn.purges.create',
        'POST',
        '/v1/cdn/purges',
        'cdn',
        'cdn.write',
        'runtime',
        true,
    ],
    [
        'cdn.purges.list',
        'GET',
        '/v1/cdn/purges',
        'cdn',
        'cdn.read',
        'runtime',
        false,
    ],
    [
        'cdn.purges.get',
        'GET',
        '/v1/cdn/purges/{purgeId}',
        'cdn',
        'cdn.read',
        'runtime',
        false,
    ],
    [
        'sidecars.list',
        'GET',
        '/v1/sidecars',
        'sidecars',
        'sidecars.read',
        'runtime',
        false,
    ],
    [
        'sidecars.create',
        'POST',
        '/v1/sidecars',
        'sidecars',
        'sidecars.manage',
        'runtime',
        true,
    ],
    [
        'sidecars.get',
        'GET',
        '/v1/sidecars/{sidecarId}',
        'sidecars',
        'sidecars.read',
        'runtime',
        false,
    ],
    [
        'sidecars.start',
        'POST',
        '/v1/sidecars/{sidecarId}/start',
        'sidecars',
        'sidecars.manage',
        'runtime',
        true,
    ],
    [
        'sidecars.stop',
        'POST',
        '/v1/sidecars/{sidecarId}/stop',
        'sidecars',
        'sidecars.manage',
        'runtime',
        true,
    ],
    [
        'sidecars.logs',
        'GET',
        '/v1/sidecars/{sidecarId}/logs',
        'sidecars',
        'sidecars.read',
        'runtime',
        false,
    ],
    [
        'sidecars.remove',
        'DELETE',
        '/v1/sidecars/{sidecarId}',
        'sidecars',
        'sidecars.manage',
        'runtime',
        true,
    ],
] as const

const DOMAIN_ROUTES = [
    ['networkUrlsList', '/app/v1/runtime/network/urls', 'get'],
    ['networkHostnameAdd', '/app/v1/runtime/network/hostnames', 'post'],
    [
        'networkHostnameVerify',
        '/app/v1/runtime/network/hostnames/{requestId}/verify',
        'post',
    ],
    [
        'networkHostnameRemove',
        '/app/v1/runtime/network/hostnames/{requestId}',
        'delete',
    ],
    ['networkPortsList', '/app/v1/runtime/network/ports', 'get'],
    ['networkPortAllocate', '/app/v1/runtime/network/ports', 'post'],
    [
        'networkPortExpose',
        '/app/v1/runtime/network/ports/{publicationId}/expose',
        'post',
    ],
    [
        'networkPortRelease',
        '/app/v1/runtime/network/ports/{publicationId}/release',
        'post',
    ],
    ['webhooksInboundList', '/app/v1/runtime/webhooks/inbound', 'get'],
    ['webhooksInboundCreate', '/app/v1/runtime/webhooks/inbound', 'post'],
    [
        'webhooksInboundRotateSecret',
        '/app/v1/runtime/webhooks/inbound/{endpointId}/rotate-secret',
        'post',
    ],
    [
        'webhooksInboundDelete',
        '/app/v1/runtime/webhooks/inbound/{endpointId}',
        'delete',
    ],
    [
        'webhooksInboundDeliveries',
        '/app/v1/runtime/webhooks/inbound/deliveries',
        'get',
    ],
    ['webhooksOutboundList', '/app/v1/runtime/webhooks/outbound', 'get'],
    ['webhooksOutboundCreate', '/app/v1/runtime/webhooks/outbound', 'post'],
    [
        'webhooksOutboundDelete',
        '/app/v1/runtime/webhooks/outbound/{subscriptionId}',
        'delete',
    ],
    [
        'webhooksOutboundDeliveries',
        '/app/v1/runtime/webhooks/outbound/deliveries',
        'get',
    ],
    ['cdnPurgeCreate', '/app/v1/runtime/cdn/purges', 'post'],
    ['cdnPurgeList', '/app/v1/runtime/cdn/purges', 'get'],
    ['cdnPurgeGet', '/app/v1/runtime/cdn/purges/{purgeId}', 'get'],
    ['sidecarsList', '/app/v1/runtime/sidecars', 'get'],
    ['sidecarsCreate', '/app/v1/runtime/sidecars', 'post'],
    ['sidecarsGet', '/app/v1/runtime/sidecars/{sidecarId}', 'get'],
    ['sidecarsStart', '/app/v1/runtime/sidecars/{sidecarId}/start', 'post'],
    ['sidecarsStop', '/app/v1/runtime/sidecars/{sidecarId}/stop', 'post'],
    ['sidecarsLogs', '/app/v1/runtime/sidecars/{sidecarId}/logs', 'get'],
    ['sidecarsRemove', '/app/v1/runtime/sidecars/{sidecarId}', 'delete'],
] as const

const generator = new OpenAPIGenerator({
    converters: [new ZodToJsonSchemaConverter()],
})
const openApiBase = {
    base: { info: { title: 'Deployer runtime', version: '1' } },
}

describe('H04 registry additions', () => {
    it('registers all 30 procedures with exact metadata', () => {
        expect(NEW_PROCEDURES).toHaveLength(30)
        for (const [
            id,
            method,
            path,
            feature,
            scope,
            servedBy,
            mutation,
        ] of NEW_PROCEDURES) {
            const entry = runtimeProcedureRegistry.find(
                (candidate) => candidate.id === id
            )
            expect(entry, id).toBeDefined()
            expect(entry).toMatchObject({
                id,
                action: id,
                method,
                path,
                feature,
                scope,
                servedBy,
            })
            expect(
                entry !== undefined && 'mutation' in entry
                    ? entry.mutation
                    : undefined
            ).toBe(mutation ? true : undefined)
            expect(runtimeProcedureForPath(path, method)?.id).toBe(id)
            expect(runtimeProcedureForPath(`/api${path}`, method)?.id).toBe(id)
        }
        expect(runtimeProcedureRegistry).toHaveLength(134)
    })

    it('keeps ids and method/path routes unique while preserving existing rows', () => {
        const ids = runtimeProcedureRegistry.map((entry) => entry.id)
        expect(new Set(ids).size).toBe(ids.length)
        const routes = runtimeProcedureRegistry.map(
            (entry) => `${entry.method} ${entry.path}`
        )
        expect(new Set(routes).size).toBe(routes.length)
        for (const [id] of NEW_PROCEDURES) {
            expect(ids.filter((candidate) => candidate === id).length, id).toBe(
                1
            )
        }
    })

    it('appends the new served features and scopes in order', () => {
        expect(runtimeFeatureSchema.options.slice(-5)).toEqual(NEW_FEATURES)
        expect(RUNTIME_SERVED_FEATURES.slice(-5)).toEqual(NEW_FEATURES)
        expect(RUNTIME_SCOPE_CATALOGUE.slice(-11)).toEqual(NEW_SCOPES)
        expect(runtimeScopeSchema.options).toEqual([...RUNTIME_SCOPE_CATALOGUE])
        for (const feature of NEW_FEATURES) {
            expect(runtimeProcedureFeature(`/v1/${feature}/anything`)).toBe(
                feature
            )
        }
    })

    it('maps every new runtime procedure to a distinct domain route and OpenAPI path', async () => {
        expect(Object.keys(runtimeDomainAppContract)).toEqual(
            expect.arrayContaining(DOMAIN_ROUTES.map(([key]) => key))
        )
        const expectedPairs = new Set(
            DOMAIN_ROUTES.map(([, path, method]) => `${method} ${path}`)
        )
        const registryPairs = new Set(
            NEW_PROCEDURES.filter(
                ([, , , , , servedBy]) => servedBy === 'runtime'
            ).map(
                ([, method, path]) =>
                    `${method.toLowerCase()} /app/v1/runtime${path.replace(/^\/v1/, '')}`
            )
        )
        expect(registryPairs).toEqual(expectedPairs)

        const domainOpenApi = (await generator.generate(
            oc.router({ runtime: runtimeDomainAppContract }),
            openApiBase
        )) as unknown as Record<string, any>
        for (const [, path, method] of DOMAIN_ROUTES) {
            expect(
                domainOpenApi.paths?.[path]?.[method],
                `${method} ${path}`
            ).toBeDefined()
        }
    })
})

describe('H04 gateway contracts', () => {
    it('validates token exchange and revoke inputs', () => {
        expect(runtimeGatewayTokenExchangeInputSchema.parse({})).toEqual({
            ttlSeconds: 900,
        })
        expect(
            runtimeGatewayTokenExchangeInputSchema.safeParse({
                audience: 'runtime',
                scopes: [],
                ttlSeconds: 60,
                nonce: 'n1',
            }).success
        ).toBe(true)
        expect(
            runtimeGatewayTokenExchangeInputSchema.safeParse({
                scopes: Array.from({ length: 65 }, () => 'gateway.read'),
            }).success
        ).toBe(false)
        expect(
            runtimeGatewayTokenExchangeInputSchema.safeParse({ ttlSeconds: 59 })
                .success
        ).toBe(false)
        expect(
            runtimeGatewayTokenExchangeInputSchema.safeParse({
                ttlSeconds: 3601,
            }).success
        ).toBe(false)
        expect(
            runtimeGatewayTokenExchangeInputSchema.safeParse({ extra: true })
                .success
        ).toBe(false)

        expect(runtimeGatewayRevokeInputSchema.parse({})).toEqual({})
        expect(
            runtimeGatewayRevokeInputSchema.safeParse({ sessionId: UUID })
                .success
        ).toBe(true)
        expect(
            runtimeGatewayRevokeInputSchema.safeParse({ jti: 'x'.repeat(201) })
                .success
        ).toBe(false)
        expect(
            runtimeGatewayRevokeInputSchema.safeParse({ extra: true }).success
        ).toBe(false)
        expect(
            runtimeGatewayRevokeSchema.safeParse({
                revoked: 0,
                revokedAt: NOW,
                sessionIds: [],
            }).success
        ).toBe(true)
    })

    it('allows empty scopes in token exchange and session outputs', () => {
        const base = {
            sessionId: 'sess_1',
            principalKind: 'app_instance',
            workloadId: null,
            serviceId: null,
            deploymentId: null,
            appInstanceId: UUID,
            appInstanceLabel: 'bot',
            organizationId: null,
            nodeId: 'node_a',
            audience: 'runtime',
            scopes: [],
            issuedAt: NOW,
            expiresAt: NOW,
            jti: 'jti_1',
        }
        expect(
            runtimeGatewayTokenExchangeSchema.safeParse({
                ...base,
                token: 'dgs_1',
                tokenType: 'Bearer',
            }).success
        ).toBe(true)
        expect(
            runtimeGatewaySessionSchema.safeParse({
                ...base,
                revokedAt: null,
            }).success
        ).toBe(true)
        expect(
            runtimeGatewayTokenExchangeSchema.safeParse({
                ...base,
                token: 'dgs_1',
                tokenType: 'Bearer',
                scopes: [123],
            }).success
        ).toBe(false)
    })

    it('validates app-instance verify input/output shapes', () => {
        expect(
            runtimeGatewayAppInstanceVerifySchema.safeParse({
                ok: true,
                appInstanceId: UUID,
                label: 'bot',
                kind: 'managed',
                scopes: [],
                tokenGeneration: 1,
                expiresAt: NOW,
            }).success
        ).toBe(true)
        expect(
            runtimeGatewayAppInstanceVerifySchema.safeParse({
                ok: false,
                reason: 'expired',
            }).success
        ).toBe(true)
    })

    it('signs and verifies node assertions with typed failures', () => {
        expect(GATEWAY_NODE_ASSERTION_HEADER).toBe(
            'x-deployer-gateway-node-assertion'
        )
        const secret = 'platform-secret-1'
        const now = 1_800_000_000
        const token = signGatewayNodeAssertion(
            secret,
            { nodeId: 'node_a', requestId: 'req_1', jti: 'jti_1' },
            now
        )
        expect(token.split('.')).toHaveLength(2)
        const ok = verifyGatewayNodeAssertion(token, secret, now)
        expect(ok.ok).toBe(true)
        if (ok.ok) {
            expect(ok.claims).toMatchObject({
                v: 1,
                kind: 'gateway-node-assertion',
                aud: 'runtime',
                nodeId: 'node_a',
                requestId: 'req_1',
                jti: 'jti_1',
                iat: now,
                exp: now + 60,
            })
        }
        expect(
            verifyGatewayNodeAssertion(token, ['other', secret], now).ok
        ).toBe(true)
        expect(verifyGatewayNodeAssertion(token, 'other', now)).toEqual({
            ok: false,
            reason: 'signature_invalid',
        })
        expect(verifyGatewayNodeAssertion('not-a-token', secret, now)).toEqual({
            ok: false,
            reason: 'malformed',
        })
        expect(verifyGatewayNodeAssertion(token, secret, now + 61)).toEqual({
            ok: false,
            reason: 'expired',
        })

        const capped = signGatewayNodeAssertion(
            secret,
            {
                nodeId: 'node_a',
                requestId: 'req_2',
                jti: 'jti_2',
                ttlSeconds: 999,
            },
            now
        )
        const cappedResult = verifyGatewayNodeAssertion(
            capped,
            secret,
            now + 10
        )
        expect(cappedResult.ok).toBe(true)
        if (cappedResult.ok) {
            expect(cappedResult.claims.exp - cappedResult.claims.iat).toBe(120)
        }

        const wrongAudClaims = gatewayNodeAssertionClaimsSchema.parse({
            v: 1,
            kind: 'gateway-node-assertion',
            aud: 'runtime',
            nodeId: 'node_a',
            requestId: 'req_3',
            jti: 'jti_3',
            iat: now,
            exp: now + 60,
        })
        const payload = Buffer.from(
            JSON.stringify({ ...wrongAudClaims, aud: 'other' }),
            'utf8'
        ).toString('base64url')
        const key = createHmac('sha256', secret)
            .update(GATEWAY_NODE_ASSERTION_KEY_PURPOSE)
            .digest()
        const signature = createHmac('sha256', key)
            .update(payload)
            .digest('base64url')
        expect(
            verifyGatewayNodeAssertion(`${payload}.${signature}`, secret, now)
        ).toEqual({ ok: false, reason: 'wrong_audience' })
    })
})

describe('H04 network contracts', () => {
    it('validates URL and TLS read-model schemas', () => {
        const url = {
            id: 'url_1',
            scheme: 'https',
            host: 'api.example.com',
            path: '/',
            url: 'https://api.example.com/',
            targetPort: 8080,
            visibility: 'public',
            lane: null,
            source: 'ingress_route',
            status: 'active',
            verification: {
                status: 'verified',
                method: 'txt_record',
                checkedAt: NOW,
                verifiedAt: NOW,
                reason: null,
            },
            ownership: {
                routeId: UUID,
                projectDomainId: null,
                mappingId: null,
                hostnameRequestId: null,
            },
            tls: {
                enabled: true,
                status: 'valid',
                provider: 'acme',
                issuer: 'ca',
                sans: ['api.example.com'],
                notBefore: NOW,
                notAfter: NOW,
                lastCheckedAt: NOW,
                source: 'assignment',
                reason: null,
            },
        }
        expect(runtimeAppUrlSchema.safeParse(url).success).toBe(true)
        expect(
            runtimeAppUrlsSchema.safeParse({
                serviceId: 'svc_1',
                deploymentId: 'dep_1',
                environment: 'production',
                organizationId: 'org_1',
                urls: [url],
                sources: [
                    {
                        source: 'ingress',
                        status: 'available',
                        dependency: null,
                        manualPath: null,
                        reason: null,
                    },
                ],
                generatedAt: NOW,
            }).success
        ).toBe(true)
    })

    it('validates hostname input host, path and defaults', () => {
        expect(
            runtimeAppHostnameAddInputSchema.parse({ host: 'api.example.com' })
        ).toEqual({
            host: 'api.example.com',
            pathPrefix: '/',
            scheme: 'https',
        })
        expect(
            runtimeAppHostnameAddInputSchema.safeParse({
                host: 'api.example.com',
                pathPrefix: '/app',
                scheme: 'http',
            }).success
        ).toBe(true)
        for (const host of [
            'API.example.com',
            'localhost',
            '127.0.0.1',
            'bad host.example.com',
            '-bad.example.com',
            'api.example.com.',
            'a'.repeat(254),
        ]) {
            expect(
                runtimeAppHostnameAddInputSchema.safeParse({ host }).success,
                host
            ).toBe(false)
        }
        expect(
            runtimeAppHostnameAddInputSchema.safeParse({
                host: 'api.example.com',
                pathPrefix: 'app',
            }).success
        ).toBe(false)
        expect(
            runtimeAppHostnameAddInputSchema.safeParse({
                host: 'api.example.com',
                extra: true,
            }).success
        ).toBe(false)
        expect(
            runtimeAppHostnameParamsSchema.safeParse({ requestId: UUID })
                .success
        ).toBe(true)
        expect(
            runtimeAppHostnameParamsSchema.safeParse({ requestId: 'nope' })
                .success
        ).toBe(false)
    })

    it('validates port allocation, exposure and publication shapes', () => {
        expect(
            runtimeAppPortAllocateInputSchema.parse({ targetPort: 8080 })
        ).toEqual({
            targetPort: 8080,
            protocol: 'tcp',
            ttlSeconds: 3600,
        })
        for (const targetPort of [0, 65536]) {
            expect(
                runtimeAppPortAllocateInputSchema.safeParse({ targetPort })
                    .success
            ).toBe(false)
        }
        expect(
            runtimeAppPortAllocateInputSchema.safeParse({
                targetPort: 8080,
                ttlSeconds: 59,
            }).success
        ).toBe(false)
        expect(
            runtimeAppPortAllocateInputSchema.safeParse({
                targetPort: 8080,
                ttlSeconds: 86401,
            }).success
        ).toBe(false)
        expect(
            runtimeAppPortAllocateInputSchema.safeParse({
                targetPort: 8080,
                extra: true,
            }).success
        ).toBe(false)
        expect(runtimeAppPortExposeInputSchema.parse({})).toEqual({})
        expect(
            runtimeAppPortExposeInputSchema.safeParse({
                publicHost: 'edge.example.com',
            }).success
        ).toBe(true)
        expect(
            runtimeAppPortExposeInputSchema.safeParse({
                publicHost: '',
            }).success
        ).toBe(false)
        expect(
            runtimeAppPortExposeInputSchema.safeParse({ extra: true }).success
        ).toBe(false)
        expect(
            runtimeAppPortPublicationParamsSchema.safeParse({
                publicationId: UUID,
            }).success
        ).toBe(true)
        const publication = {
            id: UUID,
            leaseId: UUID_2,
            targetPort: 8080,
            publicPort: 18080,
            publicHost: 'edge.example.com',
            protocol: 'tcp',
            publicUrl: 'https://edge.example.com',
            status: 'allocated',
            processId: null,
            sidecarId: null,
            ingress: { provider: null, routeId: null, routeName: null },
            refusal: null,
            expiresAt: NOW,
            releasedAt: null,
            createdAt: NOW,
            updatedAt: NOW,
        }
        expect(
            runtimeAppPortPublicationSchema.safeParse(publication).success
        ).toBe(true)
        expect(
            runtimeAppPortsListSchema.safeParse({
                serviceId: 'svc_1',
                deploymentId: 'dep_1',
                environment: 'production',
                publications: [publication],
                quota: { maxActive: 10, active: 1 },
                generatedAt: NOW,
            }).success
        ).toBe(true)
    })
})

describe('H04 webhook contracts', () => {
    it('defaults endpoint creation and rejects out-of-bounds fields', () => {
        expect(
            runtimeWebhookEndpointCreateInputSchema.parse({ name: 'hook' })
        ).toEqual({
            name: 'hook',
            enabled: true,
            eventFilters: ['*'],
            maxBodyBytes: 65536,
            rateLimitPerMinute: 60,
            forwardTimeoutMs: 10000,
        })
        expect(
            runtimeWebhookEndpointCreateInputSchema.safeParse({
                name: 'x'.repeat(101),
            }).success
        ).toBe(false)
        for (const patch of [
            { maxBodyBytes: 255 },
            { maxBodyBytes: 1048577 },
            { rateLimitPerMinute: 0 },
            { rateLimitPerMinute: 10001 },
            { forwardTimeoutMs: 99 },
            { forwardTimeoutMs: 60001 },
            { eventFilters: Array.from({ length: 51 }, () => '*') },
            { extra: true },
        ]) {
            expect(
                runtimeWebhookEndpointCreateInputSchema.safeParse({
                    name: 'hook',
                    ...patch,
                }).success
            ).toBe(false)
        }
        expect(runtimeWebhookEndpointRotateSecretInputSchema.parse({})).toEqual(
            { rotateToken: false }
        )
        expect(
            runtimeWebhookEndpointRotateSecretInputSchema.safeParse({
                extra: true,
            }).success
        ).toBe(false)
        expect(
            runtimeWebhookEndpointParamsSchema.safeParse({ endpointId: UUID })
                .success
        ).toBe(true)
    })

    it('validates outbound subscriptions, deliveries and bounds', () => {
        expect(
            runtimeWebhookSubscriptionCreateInputSchema.parse({
                name: 'events',
                url: 'https://example.com/hook',
            })
        ).toEqual({
            name: 'events',
            url: 'https://example.com/hook',
            eventFilters: ['*'],
            enabled: true,
            timeoutMs: 10000,
            maxAttempts: 5,
            backoffBaseMs: 1000,
            backoffMaxMs: 60000,
        })
        expect(
            runtimeWebhookSubscriptionCreateInputSchema.safeParse({
                name: 'events',
                url: 'https://example.com/hook',
                secret: 's'.repeat(32),
                timeoutMs: 30000,
                maxAttempts: 20,
                backoffBaseMs: 60000,
                backoffMaxMs: 3600000,
            }).success
        ).toBe(true)
        for (const patch of [
            { url: 'ftp://example.com/hook' },
            { url: `https://example.com/${'a'.repeat(2040)}` },
            { secret: 's'.repeat(31) },
            { timeoutMs: 99 },
            { timeoutMs: 30001 },
            { maxAttempts: 0 },
            { maxAttempts: 21 },
            { backoffBaseMs: 99 },
            { backoffBaseMs: 60001 },
            { backoffMaxMs: 99 },
            { backoffMaxMs: 3600001 },
            { backoffBaseMs: 2000, backoffMaxMs: 1000 },
            { extra: true },
        ]) {
            expect(
                runtimeWebhookSubscriptionCreateInputSchema.safeParse({
                    name: 'events',
                    url: 'https://example.com/hook',
                    ...patch,
                }).success
            ).toBe(false)
        }
        expect(runtimeWebhookInboundDeliveriesQuerySchema.parse({})).toEqual({
            limit: 50,
        })
        expect(
            runtimeWebhookInboundDeliveriesQuerySchema.parse({ limit: '25' })
        ).toMatchObject({ limit: 25 })
        expect(
            runtimeWebhookInboundDeliveriesQuerySchema.safeParse({ limit: 101 })
                .success
        ).toBe(false)
        expect(
            runtimeWebhookOutboundDeliveriesQuerySchema.parse({
                status: 'dead_letter',
                limit: '100',
            })
        ).toEqual({ status: 'dead_letter', limit: 100 })
        expect(
            runtimeWebhookOutboundDeliveriesQuerySchema.safeParse({
                status: 'unknown',
            }).success
        ).toBe(false)
        expect(
            runtimeWebhookOutboundDeliverySchema.safeParse({
                id: UUID,
                subscriptionId: UUID_2,
                eventId: 'evt_1',
                eventType: 'app.deploy.completed',
                payload: {},
                status: 'pending',
                attempts: 0,
                maxAttempts: 5,
                nextAttemptAt: NOW,
                lastStatusCode: null,
                lastError: null,
                refusal: null,
                deliveredAt: null,
                completedAt: null,
                createdAt: NOW,
                updatedAt: NOW,
            }).success
        ).toBe(true)
    })

    it('accepts endpoint and subscription read views', () => {
        expect(
            runtimeWebhookEndpointSchema.safeParse({
                id: UUID,
                name: 'hook',
                enabled: true,
                eventFilters: ['*'],
                maxBodyBytes: 65536,
                rateLimitPerMinute: 60,
                forwardTimeoutMs: 10000,
                publicPath: null,
                publicBaseUrlConfigured: false,
                signingSecretRotatedAt: null,
                createdAt: NOW,
                updatedAt: NOW,
            }).success
        ).toBe(true)
        expect(
            runtimeWebhookSubscriptionSchema.safeParse({
                id: UUID,
                name: 'events',
                url: 'https://example.com/hook',
                enabled: true,
                eventFilters: ['*'],
                timeoutMs: 10000,
                maxAttempts: 5,
                backoffBaseMs: 1000,
                backoffMaxMs: 60000,
                secretRotatedAt: null,
                createdAt: NOW,
                updatedAt: NOW,
            }).success
        ).toBe(true)
    })
})

describe('H04 CDN contracts', () => {
    it('validates target kind and bounds', () => {
        expect(runtimeCdnPurgeCreateInputSchema.parse({ kind: 'all' })).toEqual(
            { kind: 'all', dryRun: false }
        )
        expect(
            runtimeCdnPurgeCreateInputSchema.safeParse({
                kind: 'urls',
                urls: ['https://api.example.com/app.js'],
            }).success
        ).toBe(true)
        expect(
            runtimeCdnPurgeCreateInputSchema.safeParse({
                kind: 'tags',
                tags: ['v1'],
            }).success
        ).toBe(true)
        expect(
            runtimeCdnPurgeCreateInputSchema.safeParse({
                kind: 'prefix',
                prefixes: ['/app'],
            }).success
        ).toBe(true)
        for (const input of [
            { kind: 'all', urls: ['https://api.example.com/app.js'] },
            { kind: 'urls' },
            { kind: 'urls', urls: [] },
            { kind: 'urls', tags: ['v1'] },
            { kind: 'tags' },
            { kind: 'prefix' },
            { kind: 'prefix', prefixes: ['app'] },
            { kind: 'all', urls: Array.from({ length: 101 }, () => 'a') },
            { kind: 'all', extra: true },
        ]) {
            expect(
                runtimeCdnPurgeCreateInputSchema.safeParse(input).success,
                JSON.stringify(input)
            ).toBe(false)
        }
        expect(runtimeCdnPurgeListQuerySchema.parse({})).toEqual({ limit: 50 })
        expect(
            runtimeCdnPurgeListQuerySchema.parse({
                limit: '10',
                status: 'partial',
            })
        ).toEqual({ limit: 10, status: 'partial' })
        expect(
            runtimeCdnPurgeListQuerySchema.safeParse({ limit: 101 }).success
        ).toBe(false)
        expect(
            runtimeCdnPurgeRequestSchema.safeParse({
                id: UUID,
                kind: 'all',
                targets: {},
                hosts: ['api.example.com'],
                configIds: [UUID_2],
                status: 'succeeded',
                hostResults: [
                    {
                        host: 'api.example.com',
                        configId: UUID_2,
                        provider: 'cloudflare',
                        status: 'purged',
                        reasonCode: null,
                        detail: {},
                    },
                ],
                refusal: null,
                idempotencyKey: null,
                requestFingerprint: 'fp_1',
                createdAt: NOW,
                updatedAt: NOW,
                completedAt: NOW,
            }).success
        ).toBe(true)
    })
})

describe('H04 sidecar contracts', () => {
    it('validates strict sidecar creation, hardening fields and digest', () => {
        expect(
            runtimeSidecarCreateInputSchema.parse({
                image: DIGEST,
                command: ['node', 'worker.js'],
            })
        ).toMatchObject({
            image: DIGEST,
            command: ['node', 'worker.js'],
            restartPolicy: 'no',
            ttlSeconds: 3600,
        })
        expect(
            runtimeSidecarCreateInputSchema.safeParse({
                name: 'worker',
                parentProcessId: UUID,
                image: DIGEST,
                command: ['node', 'worker.js'],
                env: { NODE_ENV: 'production' },
                envRefs: [{ name: 'API_KEY', secretRef: 'secret://api-key' }],
                ports: [{ port: 8080, protocol: 'tcp' }],
                volumes: [
                    { name: 'data', mountPath: '/data', sizeBytes: 1024 },
                ],
                resources: { memoryBytes: 1024, nanoCpus: 1_000_000 },
                hardening: {
                    runAsUid: 1000,
                    runAsGid: 1000,
                    privileged: false,
                    capabilitiesDrop: ['ALL'],
                    capabilitiesAdd: [],
                    readonlyRootfs: true,
                    noNewPrivileges: true,
                    seccompProfile: 'RuntimeDefault',
                },
                readiness: {
                    httpGet: { path: '/health', port: 8080 },
                    initialDelaySeconds: 1,
                    timeoutSeconds: 2,
                    failureThreshold: 3,
                },
                restartPolicy: 'on_failure',
                ttlSeconds: 60,
            }).success
        ).toBe(true)
        for (const input of [
            { image: 'ghcr.io/deployer/sidecar:latest', command: ['true'] },
            {
                image: `ghcr.io/deployer/sidecar@sha256:${'A'.repeat(64)}`,
                command: ['true'],
            },
            { image: DIGEST, command: [] },
            { image: DIGEST, command: ['true'], ttlSeconds: 59 },
            { image: DIGEST, command: ['true'], ttlSeconds: 86401 },
            {
                image: DIGEST,
                command: ['true'],
                dockerSocket: '/var/run/docker.sock',
            },
            { image: DIGEST, command: ['true'], privileged: true },
            {
                image: DIGEST,
                command: ['true'],
                envRefs: Array.from({ length: 33 }, () => ({
                    name: 'A',
                    secretRef: 's',
                })),
            },
            {
                image: DIGEST,
                command: ['true'],
                ports: Array.from({ length: 17 }, () => ({
                    port: 80,
                    protocol: 'tcp',
                })),
            },
            {
                image: DIGEST,
                command: ['true'],
                volumes: Array.from({ length: 9 }, () => ({
                    name: 'v',
                    mountPath: '/v',
                })),
            },
            {
                image: DIGEST,
                command: ['true'],
                hardening: { hostNetwork: true },
            },
        ]) {
            expect(
                runtimeSidecarCreateInputSchema.safeParse(input).success,
                JSON.stringify(input)
            ).toBe(false)
        }
        expect(
            runtimeSidecarSpecSchema.safeParse({
                env: { A: '1' },
                extra: true,
            }).success
        ).toBe(false)
    })

    it('validates sidecar read model and log snapshots', () => {
        const sidecar = {
            id: UUID,
            serviceId: 'svc_1',
            deploymentId: 'dep_1',
            environment: 'production',
            workloadId: 'wl_1',
            nodeId: 'node_a',
            parentProcessId: null,
            name: 'worker',
            image: DIGEST,
            imageDigest: `sha256:${'a'.repeat(64)}`,
            command: ['node', 'worker.js'],
            status: 'running',
            containerId: 'ctr_1',
            exitCode: null,
            restartCount: 0,
            pidsLimit: 100,
            memoryBytes: 1024,
            nanoCpus: 1_000_000,
            diskBytes: 1024,
            spec: runtimeSidecarSpecSchema.parse({}),
            ownershipLabels: { app: 'svc_1' },
            expiresAt: NOW,
            stoppedAt: null,
            removedAt: null,
            lastError: null,
            health: {
                status: 'healthy',
                source: 'engine',
                reason: null,
            },
            createdAt: NOW,
            updatedAt: NOW,
        }
        expect(runtimeSidecarSchema.safeParse(sidecar).success).toBe(true)
        expect(
            runtimeSidecarParamsSchema.safeParse({ sidecarId: UUID }).success
        ).toBe(true)
        expect(runtimeSidecarLogsQuerySchema.parse({})).toEqual({
            tail: 100,
            limit: 100,
        })
        expect(
            runtimeSidecarLogsQuerySchema.parse({
                after: 'log_1',
                tail: '0',
                limit: '500',
            })
        ).toEqual({ after: 'log_1', tail: 0, limit: 500 })
        expect(
            runtimeSidecarLogsQuerySchema.safeParse({ limit: '501' }).success
        ).toBe(false)
    })
})

describe('H04 route contract exports and OpenAPI', () => {
    const contractNames = [
        'runtimeGatewayTokenExchangeContract',
        'runtimeGatewaySessionContract',
        'runtimeGatewayRevokeContract',
        'runtimeGatewayAppInstanceVerifyContract',
        'runtimeGatewayDomainVerifyContract',
        'runtimeNetworkUrlsListContract',
        'runtimeNetworkHostnameAddContract',
        'runtimeNetworkHostnameVerifyContract',
        'runtimeNetworkHostnameRemoveContract',
        'runtimeNetworkPortsListContract',
        'runtimeNetworkPortAllocateContract',
        'runtimeNetworkPortExposeContract',
        'runtimeNetworkPortReleaseContract',
        'runtimeWebhooksInboundListContract',
        'runtimeWebhooksInboundCreateContract',
        'runtimeWebhooksInboundRotateSecretContract',
        'runtimeWebhooksInboundDeleteContract',
        'runtimeWebhooksInboundDeliveriesContract',
        'runtimeWebhooksOutboundListContract',
        'runtimeWebhooksOutboundCreateContract',
        'runtimeWebhooksOutboundDeleteContract',
        'runtimeWebhooksOutboundDeliveriesContract',
        'runtimeCdnPurgeCreateContract',
        'runtimeCdnPurgeListContract',
        'runtimeCdnPurgeGetContract',
        'runtimeSidecarsListContract',
        'runtimeSidecarCreateContract',
        'runtimeSidecarGetContract',
        'runtimeSidecarStartContract',
        'runtimeSidecarStopContract',
        'runtimeSidecarLogsContract',
        'runtimeSidecarRemoveContract',
        'domainAppNetworkUrlsListContract',
        'domainAppNetworkHostnameAddContract',
        'domainAppNetworkHostnameVerifyContract',
        'domainAppNetworkHostnameRemoveContract',
        'domainAppNetworkPortsListContract',
        'domainAppNetworkPortAllocateContract',
        'domainAppNetworkPortExposeContract',
        'domainAppNetworkPortReleaseContract',
        'domainAppWebhooksInboundListContract',
        'domainAppWebhooksInboundCreateContract',
        'domainAppWebhooksInboundRotateSecretContract',
        'domainAppWebhooksInboundDeleteContract',
        'domainAppWebhooksInboundDeliveriesContract',
        'domainAppWebhooksOutboundListContract',
        'domainAppWebhooksOutboundCreateContract',
        'domainAppWebhooksOutboundDeleteContract',
        'domainAppWebhooksOutboundDeliveriesContract',
        'domainAppCdnPurgeCreateContract',
        'domainAppCdnPurgeListContract',
        'domainAppCdnPurgeGetContract',
        'domainAppSidecarsListContract',
        'domainAppSidecarsCreateContract',
        'domainAppSidecarsGetContract',
        'domainAppSidecarsStartContract',
        'domainAppSidecarsStopContract',
        'domainAppSidecarsLogsContract',
        'domainAppSidecarsRemoveContract',
    ] as const

    it('exports every H04 route contract object', () => {
        for (const name of contractNames) {
            expect(
                (contracts as Record<string, unknown>)[name],
                name
            ).toBeDefined()
        }
        expect(runtimeGatewayContract).toBeDefined()
        expect(runtimeGatewayTokenExchangeContract).toBeDefined()
        expect(runtimeGatewaySessionContract).toBeDefined()
        expect(runtimeNetworkContract).toBeDefined()
        expect(runtimeWebhooksContract).toBeDefined()
        expect(runtimeCdnContract).toBeDefined()
        expect(runtimeSidecarsContract).toBeDefined()
        expect(runtimeGatewayAppInstanceVerifyContract).toBeDefined()
    })

    it('publishes all new runtime and helper paths in OpenAPI', async () => {
        const runtimeOpenApi = (await generator.generate(
            oc.router({
                gateway: runtimeGatewayContract,
                network: runtimeNetworkContract,
                webhooks: runtimeWebhooksContract,
                cdn: runtimeCdnContract,
                sidecars: runtimeSidecarsContract,
                appInstanceVerify: runtimeGatewayAppInstanceVerifyContract,
            }),
            openApiBase
        )) as unknown as Record<string, any>
        for (const [id, method, path] of NEW_PROCEDURES) {
            if (id.startsWith('gateway.')) {
                expect(path).toBeTruthy()
            }
            expect(
                runtimeOpenApi.paths?.[path]?.[method.toLowerCase()],
                `${method} ${path}`
            ).toBeDefined()
        }
        expect(
            runtimeOpenApi.paths?.[
                '/app/v1/runtime/gateway/app-instance/verify'
            ]?.post
        ).toBeDefined()
    })
})
