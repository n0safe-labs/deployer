import { createServer, type Server } from 'node:http'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createAuthenticatedSession } from '@deployer/shared/e2e-harness/authenticated-session'
import { collectContractRoutes } from '@deployer/shared/e2e-harness/contract-surface'

import {
    getSharedApiRuntimeContext,
    stopSharedApiRuntime,
    type SharedApiRuntimeContext,
} from '@/e2e/runtime'
import { serviceSurface } from '@/orpc/service-surface'

import type { AddressInfo } from 'node:net'

/** The services behind the delegated surface (see `modules/delegation/generated`). */
const SERVICES = ['fleet', 'health', 'identity', 'project', 'runtime'] as const
const INSTANCE = 'delegated-surface'

/**
 * EVERY delegated procedure, called over real HTTP against the booted BFF.
 *
 * The existing BFF e2e specs probe one namespace each, which is how a namespace could be mounted in the contract and
 * never served: nothing enumerated the surface. This spec walks the SAME `serviceSurface()` the app mounts and asks the
 * running server for each route in turn. A route that is missing from the Nest graph answers `404`, which fails here.
 *
 * ── WHY `400` IS ACCEPTED ───────────────────────────────────────────────────
 * The body/query is deliberately empty: these calls are probes of ROUTING, not of behaviour. oRPC validates input before
 * it reaches a handler, so a required field answers `400` — that still proves the procedure is registered and the route
 * exists. A `404` is the only answer that means "this procedure is not served", and that is the assertion.
 *
 * ── WHY THE AUTH HEADER IS ASSERTED SEPARATELY ──────────────────────────────
 * A delegated handler does not relay the request; it calls a service through a typed client, and the identity travels as
 * the caller's cookie (transitional, `AUTH-060`) or a signed actor claim. A leg that reaches the service with neither is
 * an anonymous call, which the service would refuse in production. Every leg observed here is checked for one of them.
 *
 * The upstream below answers `200 {}` to everything: the BFF's own client, claim minting and output validation are the
 * real ones, and a 2xx/5xx from the BFF still means the route exists.
 */
describe('every delegated procedure is served over HTTP, with the caller’s credentials on the leg', () => {
    let context: SharedApiRuntimeContext
    let upstream: Server
    let previousUrls: string | undefined
    let cookie = ''
    const seen: { path: string; cookie?: string; claim?: string }[] = []

    /** `GET /a/{id}/b` → `GET /a/000…/b`: the route's shape is what is probed, not the id. */
    const concretise = (path: string): string =>
        path.replace(/\{[^}]+\}/g, '00000000-0000-4000-8000-000000000000')

    // The composed router's inferred type is deep enough to trip TS2589 in this app, so the walk reads it as an opaque
    // record: the metadata it needs (`~orpc.meta`) is runtime data, not part of the type.
    const surfaceOf = serviceSurface as unknown as () => Record<string, unknown>
    const routes = Object.entries(surfaceOf()).flatMap(
        ([namespace, contract]) =>
            collectContractRoutes(contract).map((route) => ({
                ...route,
                name: `${namespace}.${route.name}`,
            }))
    )

    beforeAll(async () => {
        upstream = createServer((request, response) => {
            seen.push({
                path: (request.url ?? '').split('?')[0] ?? '',
                cookie: request.headers.cookie,
                claim: request.headers['x-actor-claim'] as string | undefined,
            })
            response
                .writeHead(200, { 'content-type': 'application/json' })
                .end('{}')
        })
        await new Promise<void>((resolve) =>
            upstream.listen(0, '127.0.0.1', resolve)
        )
        const origin = `http://127.0.0.1:${String((upstream.address() as AddressInfo).port)}`

        // Set BEFORE the BFF boots: the registry resolves and caches a service's origin on first use.
        previousUrls = process.env.API_SERVICE_URLS
        process.env.API_SERVICE_URLS = JSON.stringify(
            Object.fromEntries(SERVICES.map((service) => [service, origin]))
        )
        context = await getSharedApiRuntimeContext({ instanceKey: INSTANCE })
        cookie = (await createAuthenticatedSession(context, { role: 'admin' }))
            .cookie
    }, 180_000)

    afterAll(async () => {
        await stopSharedApiRuntime({ instanceKey: INSTANCE })
        if (previousUrls === undefined) delete process.env.API_SERVICE_URLS
        else process.env.API_SERVICE_URLS = previousUrls
        await new Promise<void>((resolve) =>
            upstream.close(() => {
                resolve()
            })
        )
    })

    it('walks a non-trivial surface (the enumeration really found the procedures)', () => {
        expect(routes.length).toBeGreaterThan(250)
    })

    it('answers every delegated route (a 404 means the procedure is not served)', async () => {
        const missing: string[] = []

        for (const route of routes) {
            const path = concretise(route.path)
            const call = context.http[
                route.method.toLowerCase() as 'get' | 'post' | 'put' | 'delete'
            ](path).set('cookie', cookie)
            const response =
                route.method === 'GET' || route.method === 'DELETE'
                    ? await call
                    : await call.send({})

            if (response.status === 404) missing.push(route.name)
        }

        expect(missing).toEqual([])
    }, 300_000)

    it('carries the caller’s cookie or an actor claim on every leg that reached a service', () => {
        expect(seen.length).toBeGreaterThan(0)
        const anonymous = seen.filter(
            (leg) =>
                (leg.cookie === undefined || leg.cookie === '') &&
                (leg.claim === undefined || leg.claim === '')
        )
        expect(anonymous).toEqual([])

        const foreign = seen.filter(
            (leg) => leg.cookie !== undefined && leg.cookie !== cookie
        )
        expect(foreign).toEqual([])
    })
})
