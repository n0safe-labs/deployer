/* eslint-disable deployer-effect/noNestExceptionFilter -- SCIM is a plain SCIM 2.0 HTTP API, not an oRPC procedure; its contract is the SCIM error schema, so Nest HTTP exceptions are the transport it deliberately serves. */
import {
    BadRequestException,
    ConflictException,
    Controller,
    Delete,
    Get,
    Headers,
    HttpCode,
    Inject,
    InternalServerErrorException,
    NotFoundException,
    Patch,
    Post,
    Put,
    Query,
    Body,
    Param,
    UnauthorizedException,
} from '@nestjs/common'
import { Effect } from 'effect'

import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'

import {
    ScimConflict,
    ScimForbidden,
    ScimInvalid,
    ScimNotFound,
    ScimRepositoryFailure,
    ScimUnauthorized,
} from './scim.errors'
import {
    SCIM_MAX_RESULTS,
    ScimService,
    type ScimActor,
    type ScimListQuery,
} from './scim.service'

/** Turn the domain failures into the SCIM client's status codes, once. */
function publicMessageOf(error: unknown): string {
    return typeof error === 'object' &&
        error !== null &&
        'publicMessage' in error &&
        typeof error.publicMessage === 'function'
        ? String((error as { publicMessage: () => unknown }).publicMessage())
        : 'provisioning failed'
}

/** Turn the domain failures into the SCIM client's status codes, once. */
function scimFailure(error: unknown): never {
    if (error instanceof ScimUnauthorized || error instanceof ScimForbidden) {
        throw new UnauthorizedException({
            schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'],
            detail: publicMessageOf(error),
            status: '401',
        })
    }
    if (error instanceof ScimNotFound) {
        throw new NotFoundException({
            schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'],
            detail: publicMessageOf(error),
            status: '404',
        })
    }
    if (error instanceof ScimConflict) {
        throw new ConflictException({
            schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'],
            detail: publicMessageOf(error),
            status: '409',
            scimType: 'uniqueness',
        })
    }
    if (error instanceof ScimInvalid) {
        throw new BadRequestException({
            schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'],
            detail: publicMessageOf(error),
            status: '400',
            scimType: error.scimType ?? 'invalidValue',
        })
    }
    if (error instanceof ScimRepositoryFailure) {
        throw new InternalServerErrorException({
            schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'],
            detail: 'the provisioning store could not complete the request',
            status: '500',
        })
    }
    throw new InternalServerErrorException({
        schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'],
        detail: 'provisioning failed',
        status: '500',
    })
}

/** Normalise SCIM ListResponse paging query parameters (`startIndex` 1-based, `count` capped at maxResults). */
export function parseScimListQuery(
    startIndex?: string,
    count?: string,
    filter?: string
): ScimListQuery {
    const rawStart = Number(startIndex ?? 1)
    const normalizedStart = Number.isFinite(rawStart) ? Math.trunc(rawStart) : 1
    const rawCount =
        count === undefined || count.trim() === '' ? 100 : Number(count)
    const normalizedCount = Number.isFinite(rawCount)
        ? Math.trunc(rawCount)
        : 100
    return {
        startIndex: Math.max(normalizedStart, 1),
        count: Math.max(0, Math.min(normalizedCount, SCIM_MAX_RESULTS)),
        filter,
    }
}

/**
 * SCIM 2.0 provisioning (`SEC-081`).
 *
 * ── WHY THIS IS A PLAIN HTTP CONTROLLER ─────────────────────────────────────
 * SCIM is a standard wire protocol with fixed paths and a bearer credential that is NOT a platform session. Expressing it
 * as oRPC procedures would mean inventing a second authorization vocabulary (no actor, no cookie) and a client that does
 * not speak the protocol. The controller is the adapter; the service is the policy.
 *
 * Every request authenticates its bearer token before touching a row, and the service hashes it. The routes are mounted
 * by the identity app's HTTP edge; they are not part of the dashboard's BFF contract.
 */
@Controller('scim/v2')
export class ScimController {
    constructor(@Inject(EffectHost) private readonly host: EffectHostShape) {}

    private run<A>(effect: Effect.Effect<A, unknown>): Promise<A> {
        return this.host
            .runUnwrapped(effect)
            .catch((error: unknown) => scimFailure(error))
    }

    private withActor(
        authorization: string | undefined,
        use: (actor: ScimActor) => Effect.Effect<unknown, unknown, unknown>
    ): Promise<unknown> {
        const token = authorization?.replace(/^Bearer\s+/i, '')
        const context = this.host.contextFor(ScimController)
        const program = Effect.gen(function* () {
            const scim = yield* ScimService
            const actor = yield* scim.authorize(token)
            return yield* use(actor)
        }).pipe(Effect.provide(context))
        return this.run(program)
    }

    @Get('ServiceProviderConfig')
    serviceProviderConfig() {
        return {
            schemas: [
                'urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig',
            ],
            patch: { supported: true },
            bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
            filter: { supported: true, maxResults: SCIM_MAX_RESULTS },
            changePassword: { supported: false },
            sort: { supported: false },
            etag: { supported: false },
            authenticationSchemes: [
                {
                    type: 'oauthbearertoken',
                    name: 'Bearer token',
                    description:
                        'A hashed SCIM token minted in Settings → Authentication',
                    primary: true,
                },
            ],
        }
    }

    // ── Users ────────────────────────────────────────────────────────────────

    @Get('Users')
    listUsers(
        @Headers('authorization') authorization: string | undefined,
        @Query('startIndex') startIndex?: string,
        @Query('count') count?: string,
        @Query('filter') filter?: string
    ) {
        const query = parseScimListQuery(startIndex, count, filter)
        return this.withActor(authorization, (actor) =>
            Effect.gen(function* () {
                const scim = yield* ScimService
                return yield* scim.listUsers(query, actor)
            })
        )
    }

    @Get('Users/:id')
    getUser(
        @Headers('authorization') authorization: string | undefined,
        @Param('id') id: string
    ) {
        return this.withActor(authorization, (actor) =>
            Effect.gen(function* () {
                const scim = yield* ScimService
                return yield* scim.getUser(id, actor)
            })
        )
    }

    @Post('Users')
    @HttpCode(201)
    createUser(
        @Headers('authorization') authorization: string | undefined,
        @Body() body: Record<string, unknown>
    ) {
        return this.withActor(authorization, (actor) =>
            Effect.gen(function* () {
                const scim = yield* ScimService
                return yield* scim.createUser(body, actor)
            })
        )
    }

    @Patch('Users/:id')
    patchUser(
        @Headers('authorization') authorization: string | undefined,
        @Param('id') id: string,
        @Body() body: Record<string, unknown>
    ) {
        return this.withActor(authorization, (actor) =>
            Effect.gen(function* () {
                const scim = yield* ScimService
                return yield* scim.patchUser(id, body, actor)
            })
        )
    }

    @Put('Users/:id')
    replaceUser(
        @Headers('authorization') authorization: string | undefined,
        @Param('id') id: string,
        @Body() body: Record<string, unknown>
    ) {
        return this.withActor(authorization, (actor) =>
            Effect.gen(function* () {
                const scim = yield* ScimService
                return yield* scim.replaceUser(id, body, actor)
            })
        )
    }

    @Delete('Users/:id')
    @HttpCode(204)
    async deleteUser(
        @Headers('authorization') authorization: string | undefined,
        @Param('id') id: string
    ) {
        await this.withActor(authorization, (actor) =>
            Effect.gen(function* () {
                const scim = yield* ScimService
                yield* scim.deleteUser(id, actor)
            })
        )
    }

    // ── Groups ───────────────────────────────────────────────────────────────

    @Get('Groups')
    listGroups(
        @Headers('authorization') authorization: string | undefined,
        @Query('startIndex') startIndex?: string,
        @Query('count') count?: string,
        @Query('filter') filter?: string
    ) {
        const query = parseScimListQuery(startIndex, count, filter)
        return this.withActor(authorization, (actor) =>
            Effect.gen(function* () {
                const scim = yield* ScimService
                return yield* scim.listGroups(query, actor)
            })
        )
    }

    @Get('Groups/:id')
    getGroup(
        @Headers('authorization') authorization: string | undefined,
        @Param('id') id: string
    ) {
        return this.withActor(authorization, (actor) =>
            Effect.gen(function* () {
                const scim = yield* ScimService
                return yield* scim.getGroup(id, actor)
            })
        )
    }

    @Post('Groups')
    @HttpCode(201)
    createGroup(
        @Headers('authorization') authorization: string | undefined,
        @Body() body: Record<string, unknown>
    ) {
        return this.withActor(authorization, (actor) =>
            Effect.gen(function* () {
                const scim = yield* ScimService
                return yield* scim.createGroup(body, actor)
            })
        )
    }

    @Patch('Groups/:id')
    patchGroup(
        @Headers('authorization') authorization: string | undefined,
        @Param('id') id: string,
        @Body() body: Record<string, unknown>
    ) {
        return this.withActor(authorization, (actor) =>
            Effect.gen(function* () {
                const scim = yield* ScimService
                return yield* scim.patchGroup(id, body, actor)
            })
        )
    }

    @Put('Groups/:id')
    replaceGroup(
        @Headers('authorization') authorization: string | undefined,
        @Param('id') id: string,
        @Body() body: Record<string, unknown>
    ) {
        return this.withActor(authorization, (actor) =>
            Effect.gen(function* () {
                const scim = yield* ScimService
                return yield* scim.replaceGroup(id, body, actor)
            })
        )
    }

    @Delete('Groups/:id')
    @HttpCode(204)
    async deleteGroup(
        @Headers('authorization') authorization: string | undefined,
        @Param('id') id: string
    ) {
        await this.withActor(authorization, (actor) =>
            Effect.gen(function* () {
                const scim = yield* ScimService
                yield* scim.deleteGroup(id, actor)
            })
        )
    }
}
