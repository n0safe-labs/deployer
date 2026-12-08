import '@orpc/effect/extensions/effect'

import { oc } from '@orpc/contract'
import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import z from 'zod/v4'

import {
    Correlation,
    CurrentActor,
    HttpRequest,
    domainError,
    type Ambient,
    type DomainError,
    type ErrorKind,
} from '@n0safe-labs/effect-core'

import { mapDomainError } from '@deployer/effect-orpc'

import { AccessDenied, Forbidden, Unauthenticated } from './access'
import {
    ScopeNotFound,
    scopeTags,
    type ScopeResolverShape,
} from './access/scope'
import { procedure, type RequiredBy } from './requirements'

import type { AssertNoLeak } from './testing'

/**
 * Type tests for the Ambient `R` policy (`EFF-185`): a service method may leave only `CurrentActor | Correlation |
 * HttpRequest` open, and every `DomainError` kind must have a contract error. Everything below is checked by
 * `bun check --no-script`; the `it` blocks add the runtime half that a type cannot state.
 */

type Equal<A, B> =
    (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
        ? true
        : false
type Expect<T extends true> = T
type ExpectFalse<T extends false> = T

/** `Ambient` is the ONLY leak allowed: a fourth fact would silently widen every boundary. */
type _AmbientIsClosed = Expect<
    Equal<Ambient, CurrentActor | Correlation | HttpRequest>
>

/** The service shape behind one `Context.Service` class. */
type ShapeOf<Tag> =
    Tag extends Context.Service<any, infer Shape> ? Shape : never

/** Every scope plugin's shape, if one ever gained an infrastructure requirement. */
type ScopeLeaks = {
    readonly [K in keyof typeof scopeTags]: AssertNoLeak<
        ShapeOf<(typeof scopeTags)[K]>
    >
}
type _ScopesLeakNothing = Expect<Equal<ScopeLeaks[keyof ScopeLeaks], true>>

/** A repository a shape must never name: the layer owns it, the caller must not provide it. */
class Port extends Context.Service<
    Port,
    { readonly query: () => Effect.Effect<void> }
>()('ambient/Port') {}

type LeakyShape = {
    readonly list: () => Effect.Effect<readonly string[], never, Port>
    readonly find: (
        id: string
    ) => Effect.Effect<string, never, Port | Correlation>
}

/** The negative control: the helper reports the offending members and what they leak. */
type _LeakIsDetected = ExpectFalse<
    [AssertNoLeak<LeakyShape>] extends [true] ? true : false
>
type _LeakNamesThePort = Expect<
    Equal<
        AssertNoLeak<LeakyShape>,
        { readonly list: Port; readonly find: Port }
    >
>

/** The service keys the policy names. */
const AMBIENT_KEYS = [CurrentActor, Correlation, HttpRequest] as const

/** The failure channel of a shape member or an Effect. */
type ErrorOf<V> =
    V extends Effect.Effect<unknown, infer E, unknown>
        ? E
        : V extends (
                ...args: never[]
            ) => Effect.Effect<unknown, infer E, unknown>
          ? E
          : never

/** A scope lookup fails only with its own domain error, never with the repository it read through. */
type _ScopeErrorsAreClosed = Expect<
    Equal<ErrorOf<ScopeResolverShape['lineage']>, ScopeNotFound>
>

/** A procedure whose handler reads no service carries no requirement at all. */
const _plain = () =>
    procedure(oc.input(z.object({}))).effect(function* () {
        yield* Effect.void
        return undefined
    })
type _PlainHandlerNeedsNothing = Expect<
    Equal<RequiredBy<ReturnType<typeof _plain>>, never>
>

/** Every domain error this package declares is a `DomainError`, so the boundary can map it by kind. */
type PackageDomainErrors =
    | InstanceType<typeof AccessDenied>
    | InstanceType<typeof Unauthenticated>
    | InstanceType<typeof Forbidden>
    | InstanceType<typeof ScopeNotFound>
type _AllAreDomainErrors = Expect<
    Equal<Extract<PackageDomainErrors, DomainError>, PackageDomainErrors>
>
type _KindsAreDeclared = Expect<
    [PackageDomainErrors['kind']] extends [ErrorKind] ? true : false
>

describe('Ambient R', () => {
    it('is the only allowed leak, and each tag is one Context.Service key', () => {
        expect(AMBIENT_KEYS.map((key) => key.key)).toEqual([
            'effect-core/CurrentActor',
            'effect-core/Correlation',
            'http/Request',
        ])
        expect(new Set(AMBIENT_KEYS.map((key) => key.key)).size).toBe(3)
    })

    it('covers every scope tag', () => {
        expect(Object.keys(scopeTags).sort()).toEqual([
            'environment',
            'group',
            'node',
            'project',
            'service',
        ])
    })
})

/** Every kind a `domainError(tag, kind)` may declare, with the contract error it must become. */
const CONTRACT: Record<ErrorKind, string> = {
    not_found: 'NOT_FOUND',
    validation: 'BAD_REQUEST',
    conflict: 'CONFLICT',
    unauthorized: 'UNAUTHORIZED',
    forbidden: 'FORBIDDEN',
    dependency_missing: 'FAILED_DEPENDENCY',
    bad_gateway: 'BAD_GATEWAY',
}

describe('DomainError kinds', () => {
    it('declares a contract error for every kind', () => {
        // `CONTRACT` is a `Record<ErrorKind, …>`: a kind without a row does not compile. The runtime loop pins the
        // value each row maps to, which is what a client sees.
        for (const [kind, code] of Object.entries(CONTRACT)) {
            const ErrorClass = domainError('SpecError', kind as ErrorKind)()
            expect(mapDomainError(new ErrorClass({})).code).toBe(code)
        }
    })
})
