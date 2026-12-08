import { Deferred, Effect, Fiber } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, Correlation, CurrentActor } from '@n0safe-labs/effect-core'

import { DatabasePort } from '@identity/core/database/database.port'

import { PushInvalid, PushSubscriptionNotFound } from '../domain/push.errors'
import {
    PushRepository,
    type PushRepositoryShape,
} from '../repositories/push.repository'

import {
    PushService,
    type PushFailure,
    type PushServiceShape,
} from './push.service'
import {
    PushTransportError,
    WebPushTransport,
    type WebPushTransportShape,
} from './push.transport'

import type {
    StoredSubscription,
    VapidKeys,
} from '../repositories/push.repository.types'

// The transport is the one thing these specs must NOT exercise: every send is faked
// so an assertion is about OUR decision (sent? pruned?), not about Google's uptime.
vi.mock('web-push', () => ({
    default: {
        sendNotification: vi.fn(),
        generateRequestDetails: vi.fn(() => ({
            method: 'POST',
            headers: {},
            body: null,
            endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
        })),
    },
    generateVAPIDKeys: vi.fn(() => ({
        publicKey: 'generated-public',
        privateKey: 'generated-private',
    })),
}))

/** A public answer for every name, so subscribe validation never touches real DNS. */
const publicResolver = () =>
    Promise.resolve([{ address: '93.184.216.34', family: 4 }])

const transportAnswering = (statusCode: number): WebPushTransportShape =>
    new WebPushTransport.live({
        resolve: publicResolver,
        request: () => Promise.resolve({ statusCode }),
    })

/**
 * The push domain's RULES.
 *
 * The repository is faked with plain Effects, which is the point: these tests are
 * about policy — which endpoints are refused, who may unsubscribe what, and what
 * the statistics mean — not about SQL. If any of them needed a database, the
 * layering would be wrong.
 */
type Acting = { userId: string; role: string }
const owner: Acting = { userId: 'user-owner', role: 'user' }
const other: Acting = { userId: 'user-other', role: 'user' }

/** A valid HTTPS endpoint, as a browser would produce. */
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc123'

/** Base64url key material of a plausible length, since that is what is validated. */
const P256DH = 'B'.repeat(80)
const AUTH = 'a'.repeat(20)

type ActingService = {
    [K in keyof PushServiceShape]: PushServiceShape[K] extends (
        ...args: infer P
    ) => Effect.Effect<infer A, infer E, any>
        ? (actor: Acting, ...args: P) => Effect.Effect<A, E, PushRepository>
        : never
}

/**
 * The service instance a test builds over its fake. `PushService.live` takes the repository as a
 * constructor argument now, so the actor-naming proxy reads whichever fake the current test set.
 */
let currentRepository: PushRepositoryShape | null = null
let currentTransport: WebPushTransportShape | null = null
const service = new Proxy({} as ActingService, {
    get:
        (_target, key: keyof PushServiceShape) =>
        (actor: Acting, ...args: unknown[]) =>
            (
                new PushService.live(currentRepository!, currentTransport!)[
                    key
                ] as (
                    ...a: unknown[]
                ) => Effect.Effect<
                    unknown,
                    PushFailure,
                    CurrentActor | Correlation
                >
            )(...args).pipe(
                Effect.provideService(
                    CurrentActor,
                    Actor.user(actor.userId, actor.role)
                ),
                Effect.provideService(Correlation, { id: 'test' })
            ),
})

/** A stored row; only the fields a test cares about are overridden. */
function subscription(
    overrides: Partial<StoredSubscription> = {}
): StoredSubscription {
    return {
        id: 'sub-1',
        userId: owner.userId,
        endpoint: ENDPOINT,
        p256dh: P256DH,
        auth: AUTH,
        deviceName: 'Phone',
        userAgent: null,
        isActive: true,
        createdAt: new Date('2026-10-01T00:00:00Z'),
        updatedAt: new Date('2026-10-01T00:00:00Z'),
        lastUsedAt: null,
        ...overrides,
    }
}

/** A fake repository whose methods are Effects — no database involved. */
function fakeRepository() {
    return {
        findByEndpoint: vi.fn((_endpoint: string) =>
            Effect.succeed<StoredSubscription | null>(null)
        ),
        listByUser: vi.fn((_userId: string, _onlyActive: boolean) =>
            Effect.succeed<StoredSubscription[]>([])
        ),
        countByUser: vi.fn((_userId: string, _onlyActive: boolean) =>
            Effect.succeed(0)
        ),
        countDeliverable: vi.fn(() => Effect.succeed(0)),
        upsert: vi.fn((_input: unknown) => Effect.succeed(subscription())),
        deleteByEndpointForUser: vi.fn((_userId: string, _endpoint: string) =>
            Effect.succeed(true)
        ),
        markUsed: vi.fn((_id: string) => Effect.succeed(undefined)),
        deactivate: vi.fn((_id: string) => Effect.succeed(undefined)),
        findVapidKeys: vi.fn((_userId: string) =>
            Effect.succeed<VapidKeys | null>(null)
        ),
        insertVapidKeys: vi.fn((keys: VapidKeys) =>
            Effect.succeed({
                ...keys,
                publicKey: 'public-key',
                privateKey: 'private-key',
            })
        ),
    } satisfies PushRepositoryShape
}

/** Run a service Effect with the fake repository and an unused database. */
function run<A, E>(
    effect: Effect.Effect<A, E, PushRepository>,
    repository: PushRepositoryShape
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(Effect.provideService(PushRepository, repository))
    )
}

/** Run a service Effect that MUST fail, resolving with its typed failure. */
function runFailing<E>(
    effect: Effect.Effect<unknown, E, PushRepository>,
    repository: PushRepositoryShape
): Promise<PushFailure> {
    return Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.map((error) => error as PushFailure),
            Effect.provideService(PushRepository, repository)
        )
    )
}

describe('PushService', () => {
    let repository: ReturnType<typeof fakeRepository>

    beforeEach(() => {
        repository = fakeRepository()
        currentRepository = repository
        currentTransport = transportAnswering(201)
    })

    describe('subscribe', () => {
        it('stores the subscription under the CALLER, not a supplied user id', async () => {
            await run(
                service.subscribe(owner, {
                    endpoint: ENDPOINT,
                    keys: { p256dh: P256DH, auth: AUTH },
                    deviceName: 'Phone',
                }),
                repository
            )

            // The actor is the only source of the owner. Accepting a userId from the request
            // would let a caller register a device on somebody else's account and receive
            // their notifications.
            expect(repository.upsert).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: owner.userId,
                    endpoint: ENDPOINT,
                })
            )
        })

        it('ensures a VAPID keypair BEFORE storing the subscription', async () => {
            await run(
                service.subscribe(owner, {
                    endpoint: ENDPOINT,
                    keys: { p256dh: P256DH, auth: AUTH },
                }),
                repository
            )

            // A subscription with no keypair looks live and silently cannot be delivered to,
            // so the keypair is generated first. Ordering is asserted by call sequence.
            expect(repository.insertVapidKeys).toHaveBeenCalled()
            const vapidCall =
                repository.insertVapidKeys.mock.invocationCallOrder[0] ?? 0
            const upsertCall =
                repository.upsert.mock.invocationCallOrder[0] ?? 0
            expect(vapidCall).toBeLessThan(upsertCall)
        })

        it('reuses an existing keypair rather than minting a second one', async () => {
            repository.findVapidKeys.mockReturnValueOnce(
                Effect.succeed({
                    userId: owner.userId,
                    publicKey: 'existing',
                    privateKey: 'existing-private',
                    subject: 's',
                })
            )

            await run(
                service.subscribe(owner, {
                    endpoint: ENDPOINT,
                    keys: { p256dh: P256DH, auth: AUTH },
                }),
                repository
            )

            // A second keypair would make every notification signed with the first
            // undecryptable, so the existing one must win.
            expect(repository.insertVapidKeys).not.toHaveBeenCalled()
        })

        it('refuses a non-HTTPS endpoint', async () => {
            // The server POSTs to this URL, so an unchecked value is an SSRF primitive —
            // the request could be aimed at an internal address.
            const error = await runFailing(
                service.subscribe(owner, {
                    endpoint: 'http://169.254.169.254/latest/meta-data',
                    keys: { p256dh: P256DH, auth: AUTH },
                }),
                repository
            )

            expect(error).toBeInstanceOf(PushInvalid)
            expect(repository.upsert).not.toHaveBeenCalled()
        })

        it.each([
            'https://10.0.0.7/deployer',
            'https://169.254.169.254/latest/meta-data',
            'https://[fe80::1]/deployer',
            'https://metadata.google.internal/computeMetadata/v1',
        ])('refuses the internal endpoint %s', async (endpoint) => {
            const error = await runFailing(
                service.subscribe(owner, {
                    endpoint,
                    keys: { p256dh: P256DH, auth: AUTH },
                }),
                repository
            )

            expect(error).toBeInstanceOf(PushInvalid)
            expect(repository.upsert).not.toHaveBeenCalled()
        })

        it('refuses a hostname that resolves to private space', async () => {
            currentTransport = new WebPushTransport.live({
                resolve: () =>
                    Promise.resolve([{ address: '192.168.1.20', family: 4 }]),
            })
            const error = await runFailing(
                service.subscribe(owner, {
                    endpoint: 'https://push.internal.example/deployer',
                    keys: { p256dh: P256DH, auth: AUTH },
                }),
                repository
            )

            expect(error).toBeInstanceOf(PushInvalid)
            expect(repository.upsert).not.toHaveBeenCalled()
        })

        it('refuses a truncated p256dh key', async () => {
            // A malformed key does not fail here — it fails days later as an opaque 400 from
            // the push service, by which point the cause is unrecoverable.
            const error = await runFailing(
                service.subscribe(owner, {
                    endpoint: ENDPOINT,
                    keys: { p256dh: 'short', auth: AUTH },
                }),
                repository
            )

            expect(error).toBeInstanceOf(PushInvalid)
        })

        it('refuses a non-base64url auth key', async () => {
            const error = await runFailing(
                service.subscribe(owner, {
                    endpoint: ENDPOINT,
                    keys: {
                        p256dh: P256DH,
                        auth: 'not valid base64!!! with spaces',
                    },
                }),
                repository
            )

            expect(error).toBeInstanceOf(PushInvalid)
        })

        it('does not persist anything when validation fails', async () => {
            await runFailing(
                service.subscribe(owner, {
                    endpoint: 'ftp://x',
                    keys: { p256dh: P256DH, auth: AUTH },
                }),
                repository
            )

            expect(repository.upsert).not.toHaveBeenCalled()
            expect(repository.insertVapidKeys).not.toHaveBeenCalled()
        })
    })

    describe('unsubscribe', () => {
        it("removes the caller's own subscription", async () => {
            repository.findByEndpoint.mockReturnValueOnce(
                Effect.succeed(subscription())
            )

            await expect(
                run(service.unsubscribe(owner, ENDPOINT), repository)
            ).resolves.toEqual({
                success: true,
            })
            expect(repository.deleteByEndpointForUser).toHaveBeenCalledWith(
                owner.userId,
                ENDPOINT
            )
        })

        it("refuses to remove another user's subscription", async () => {
            repository.findByEndpoint.mockReturnValueOnce(
                Effect.succeed(subscription({ userId: other.userId }))
            )

            const error = await runFailing(
                service.unsubscribe(owner, ENDPOINT),
                repository
            )

            expect(error).toBeInstanceOf(PushSubscriptionNotFound)
            expect(repository.deleteByEndpointForUser).not.toHaveBeenCalled()
        })

        it('reports a NOT FOUND for an unknown endpoint rather than a false success', async () => {
            // The contract declares an error for an unknown endpoint; a success-shaped body
            // with `false` inside would make a typo indistinguishable from a real removal.
            const error = await runFailing(
                service.unsubscribe(owner, ENDPOINT),
                repository
            )

            expect(error).toBeInstanceOf(PushSubscriptionNotFound)
        })

        it("does not distinguish 'not yours' from 'not found'", async () => {
            // Distinguishing them would confirm that an endpoint belongs to somebody else,
            // which is information the caller has no reason to have.
            repository.findByEndpoint.mockReturnValueOnce(
                Effect.succeed(subscription({ userId: other.userId }))
            )
            const notYours = await runFailing(
                service.unsubscribe(owner, ENDPOINT),
                repository
            )

            const empty = fakeRepository()
            const notFound = await runFailing(
                service.unsubscribe(owner, ENDPOINT),
                empty
            )

            expect((notYours as PushSubscriptionNotFound).publicMessage()).toBe(
                (notFound as PushSubscriptionNotFound).publicMessage()
            )
        })

        it('scopes the DELETE to the actor, so a re-owned endpoint cannot be removed by the previous holder', async () => {
            // Checking ownership in one statement and deleting in another leaves a window; the
            // delete therefore carries the userId as well, making check and write one predicate.
            repository.findByEndpoint.mockReturnValueOnce(
                Effect.succeed(subscription())
            )

            await run(service.unsubscribe(owner, ENDPOINT), repository)

            expect(repository.deleteByEndpointForUser).toHaveBeenCalledWith(
                owner.userId,
                ENDPOINT
            )
        })
    })

    describe('stats', () => {
        it('asks the database for each figure separately', async () => {
            repository.countByUser.mockImplementation((_userId, onlyActive) =>
                Effect.succeed(onlyActive ? 2 : 3)
            )

            const stats = await run(service.stats(owner), repository)

            // `total` counts every row while `devices` lists only active ones, so deriving the
            // total from the list would report a number that disagrees with the table.
            expect(repository.countByUser).toHaveBeenCalledWith(
                owner.userId,
                false
            )
            expect(repository.countByUser).toHaveBeenCalledWith(
                owner.userId,
                true
            )
            expect(stats).toMatchObject({
                totalSubscriptions: 3,
                activeSubscriptions: 2,
            })
        })

        it('falls back to the registration time for a device never used', async () => {
            const createdAt = new Date('2026-09-01T10:00:00Z')
            repository.listByUser.mockReturnValueOnce(
                Effect.succeed([
                    subscription({
                        deviceName: null,
                        lastUsedAt: null,
                        createdAt,
                    }),
                ])
            )

            const stats = await run(service.stats(owner), repository)

            // `createdAt` and NOT `now()`: "never used" genuinely means "not used since
            // registration", and substituting the current time would make an unused device look
            // like the most recently active one.
            expect(stats.devices[0]).toEqual({
                deviceName: 'Unknown Device',
                lastUsed: createdAt,
            })
        })

        it('defaults an unnamed device rather than rendering an empty label', async () => {
            repository.listByUser.mockReturnValueOnce(
                Effect.succeed([subscription({ deviceName: null })])
            )

            const stats = await run(service.stats(owner), repository)
            expect(stats.devices[0]?.deviceName).toBe('Unknown Device')
        })
    })

    describe('publicKey', () => {
        it('generates and stores a keypair on first use', async () => {
            await run(service.publicKey(owner), repository)
            expect(repository.insertVapidKeys).toHaveBeenCalledTimes(1)
        })

        it('returns the existing public key without minting another', async () => {
            repository.findVapidKeys.mockReturnValueOnce(
                Effect.succeed({
                    userId: owner.userId,
                    publicKey: 'existing-public',
                    privateKey: 'p',
                    subject: 's',
                })
            )

            await expect(
                run(service.publicKey(owner), repository)
            ).resolves.toEqual({
                publicKey: 'existing-public',
            })
            expect(repository.insertVapidKeys).not.toHaveBeenCalled()
        })
    })

    describe('recordDelivery', () => {
        it('records a successful delivery as usage', async () => {
            await run(
                service.recordDelivery(owner, 'sub-1', {
                    delivered: true,
                    gone: false,
                }),
                repository
            )

            expect(repository.markUsed).toHaveBeenCalledWith('sub-1')
            expect(repository.deactivate).not.toHaveBeenCalled()
        })

        it('retires an endpoint the push service rejected', async () => {
            // A 404/410 endpoint will never work again, so retrying it forever wastes every
            // future send. Marking it inactive keeps the row (a re-subscribe can re-activate it)
            // while removing it from the delivery set.
            await run(
                service.recordDelivery(owner, 'sub-1', {
                    delivered: false,
                    gone: true,
                }),
                repository
            )

            expect(repository.deactivate).toHaveBeenCalledWith('sub-1')
            expect(repository.markUsed).not.toHaveBeenCalled()
        })

        it('does nothing for a transient failure', async () => {
            // A 500 or a timeout is worth retrying, so neither the usage stamp nor the
            // retirement should happen.
            await run(
                service.recordDelivery(owner, 'sub-1', {
                    delivered: false,
                    gone: false,
                }),
                repository
            )

            expect(repository.markUsed).not.toHaveBeenCalled()
            expect(repository.deactivate).not.toHaveBeenCalled()
        })
    })

    describe('deliverableCount', () => {
        it('delegates to the CROSS-TABLE count, which excludes banned owners', async () => {
            // Activity is necessary and not sufficient: a ban does not flip the device rows, so
            // the count of `is_active = true` rows alone would include accounts that must not be
            // notified.
            repository.countDeliverable.mockReturnValueOnce(Effect.succeed(7))

            await expect(
                run(service.deliverableCount(owner), repository)
            ).resolves.toBe(7)
            expect(repository.countDeliverable).toHaveBeenCalled()
        })
    })

    describe('list', () => {
        it('lets a repository failure through unmapped', async () => {
            repository.listByUser.mockReturnValueOnce(
                Effect.fail({
                    _tag: 'PushRepositoryFailure',
                    cause: new Error('db down'),
                }) as never
            )

            const error = await runFailing(service.list(owner), repository)

            expect(error).toMatchObject({ _tag: 'PushRepositoryFailure' })
            expect((error as { cause: unknown }).cause).toBeInstanceOf(Error)
        })
    })

    describe('sendToUsers (OBS-006 / OBS-008)', () => {
        const vapid: VapidKeys = {
            userId: owner.userId,
            publicKey: 'pub',
            privateKey: 'priv',
            subject: 'mailto:ops@example.com',
        }

        const send = (
            userIds: readonly string[],
            transport: WebPushTransportShape = currentTransport!
        ) =>
            Effect.runPromise(
                new PushService.live(repository, transport)
                    .sendToUsers(userIds, {
                        title: 'Service down',
                        body: 'api is down',
                    })
                    .pipe(
                        Effect.provideService(PushRepository, repository),
                        // The requirement exists in the shape; the fake never queries it.
                        Effect.provideService(DatabasePort, {
                            db: {} as never,
                        })
                    )
            )

        const responding = (statusCode: number) => {
            const request = vi.fn(() => Promise.resolve({ statusCode }))
            return {
                request,
                transport: new WebPushTransport.live({
                    resolve: publicResolver,
                    request,
                }),
            }
        }

        it('sends through the transport and reports real counts', async () => {
            repository.findVapidKeys.mockReturnValue(Effect.succeed(vapid))
            repository.listByUser.mockReturnValue(
                Effect.succeed([subscription()])
            )
            const { transport, request } = responding(201)

            const report = await send([owner.userId], transport)

            expect(request).toHaveBeenCalledTimes(1)
            expect(report).toMatchObject({
                success: 1,
                failed: 0,
                total: 1,
                configured: true,
            })
            expect(repository.markUsed).toHaveBeenCalledWith('sub-1')
        })

        it('retires a 410 endpoint and reports the failure', async () => {
            repository.findVapidKeys.mockReturnValue(Effect.succeed(vapid))
            repository.listByUser.mockReturnValue(
                Effect.succeed([subscription()])
            )
            const { transport } = responding(410)

            const report = await send([owner.userId], transport)

            expect(report).toMatchObject({ success: 0, failed: 1, total: 1 })
            expect(repository.deactivate).toHaveBeenCalledWith('sub-1')
            expect(report.reason).toContain('410')
        })

        it('never echoes the push service body into the report', async () => {
            repository.findVapidKeys.mockReturnValue(Effect.succeed(vapid))
            repository.listByUser.mockReturnValue(
                Effect.succeed([subscription()])
            )
            const { transport } = responding(403)

            const report = await send([owner.userId], transport)

            expect(report).toMatchObject({ success: 0, failed: 1 })
            expect(report.reason).toContain('403')
            expect(report.reason).not.toContain(
                'VAPID public key does not match'
            )
            expect(report.reason).not.toContain('SUPERSECRET')
            expect(repository.deactivate).not.toHaveBeenCalled()
        })

        it('never echoes a transport error carrying a secret body into the report', async () => {
            repository.findVapidKeys.mockReturnValue(Effect.succeed(vapid))
            repository.listByUser.mockReturnValue(
                Effect.succeed([subscription()])
            )
            const transport: WebPushTransportShape = {
                validate: () => Effect.void,
                // A transport that hands back the provider's own Error instead of the
                // documented PushTransportError; the service must still not copy it.
                send: () =>
                    Effect.fail(
                        new Error(
                            'SUPERSECRET push service body'
                        ) as PushTransportError
                    ),
            }

            const report = await send([owner.userId], transport)

            expect(report).toMatchObject({ success: 0, failed: 1 })
            expect(report.reason).toBe('push delivery failed')
            expect(report.reason).not.toContain('SUPERSECRET')
        })

        it('delivers to at most four devices at a time, in parallel', async () => {
            repository.findVapidKeys.mockReturnValue(Effect.succeed(vapid))
            repository.listByUser.mockReturnValue(
                Effect.succeed(
                    Array.from({ length: 9 }, (_, index) =>
                        subscription({
                            id: `sub-${String(index)}`,
                            endpoint: `https://fcm.googleapis.com/fcm/send/${String(index)}`,
                        })
                    )
                )
            )

            const fourParked = Effect.runSync(Deferred.make<undefined>())
            const release = Effect.runSync(Deferred.make<undefined>())
            let inFlight = 0
            let peakInFlight = 0

            const transport: WebPushTransportShape = {
                validate: () => Effect.void,
                send: () =>
                    Effect.gen(function* () {
                        inFlight += 1
                        peakInFlight = Math.max(peakInFlight, inFlight)
                        if (inFlight === 4)
                            yield* Deferred.succeed(fourParked, undefined)
                        yield* Deferred.await(release)
                        inFlight -= 1
                        return { statusCode: 201 }
                    }),
            }

            const report = await Effect.runPromise(
                Effect.gen(function* () {
                    const fiber = yield* Effect.forkChild(
                        new PushService.live(repository, transport).sendToUsers(
                            [owner.userId],
                            { title: 'Service down', body: 'api is down' }
                        )
                    )
                    // Bounded so a sequential fan-out fails here instead of hanging
                    // until the suite timeout; the passing path never waits.
                    yield* Deferred.await(fourParked).pipe(
                        Effect.timeoutOrElse({
                            duration: 2_000,
                            orElse: () => Effect.succeed(undefined),
                        })
                    )
                    // Four sends are parked inside the transport, so the remaining
                    // five cannot have started: the fan-out is bounded, not a burst.
                    expect(inFlight).toBe(4)
                    yield* Deferred.succeed(release, undefined)
                    return yield* Fiber.join(fiber)
                }).pipe(
                    Effect.provideService(PushRepository, repository),
                    Effect.provideService(DatabasePort, { db: {} as never })
                )
            )

            expect(peakInFlight).toBeLessThanOrEqual(4)
            expect(peakInFlight).toBeGreaterThan(1)
            expect(report).toMatchObject({ success: 9, failed: 0, total: 9 })
        })

        it('revalidates the stored endpoint before every send', async () => {
            repository.findVapidKeys.mockReturnValue(Effect.succeed(vapid))
            repository.listByUser.mockReturnValue(
                Effect.succeed([subscription()])
            )
            const request = vi.fn(() => Promise.resolve({ statusCode: 201 }))
            const transport = new WebPushTransport.live({
                // The endpoint resolved public when it was stored; now it does not.
                resolve: () =>
                    Promise.resolve([{ address: '10.0.0.5', family: 4 }]),
                request,
            })

            const report = await send([owner.userId], transport)

            expect(request).not.toHaveBeenCalled()
            expect(report).toMatchObject({ success: 0, failed: 1, total: 1 })
            expect(report.reason).toContain('non-public')
        })

        it('says nothing was attempted when the account has no keypair', async () => {
            repository.findVapidKeys.mockReturnValue(Effect.succeed(null))

            const report = await send([owner.userId])

            expect(report).toMatchObject({
                success: 0,
                failed: 0,
                total: 0,
                configured: false,
                reason: expect.stringContaining('VAPID') as unknown,
            })
        })
    })
})
