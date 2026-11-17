import { Effect, Exit, Redacted } from 'effect'
import { describe, expect, it } from 'vitest'

import { Signer } from './signer'

type Generations = Parameters<typeof Signer.test>[0]

const run = <A, E>(
    effect: Effect.Effect<A, E, Signer>,
    generations?: Generations
) => Effect.runPromise(effect.pipe(Effect.provide(Signer.test(generations))))

const failureTag = <A, E>(exit: Exit.Exit<A, E>): string | undefined => {
    if (!Exit.isFailure(exit)) return undefined
    const reason = exit.cause.reasons.find((r) => r._tag === 'Fail')
    return reason === undefined
        ? undefined
        : (reason.error as { _tag?: string })._tag
}

const runExit = <A, E>(
    effect: Effect.Effect<A, E, Signer>,
    generations?: Generations
) =>
    Effect.runPromiseExit(effect.pipe(Effect.provide(Signer.test(generations))))

describe('Signer', () => {
    it('round-trips a payload and carries the key id', async () => {
        const [token, opened] = await run(
            Effect.gen(function* () {
                const signer = yield* Signer
                const signed = yield* signer.sign('{"sub":"u1"}', 'claim')
                return [signed, yield* signer.verify(signed, 'claim')] as const
            })
        )
        expect(token.startsWith('claim:1.')).toBe(true)
        expect(Redacted.value(opened)).toBe('{"sub":"u1"}')
        // eslint-disable-next-line @typescript-eslint/no-base-to-string -- asserting Redacted hides its value
        expect(String(opened)).not.toContain('u1')
    })

    it('rejects a tampered payload, a swapped kid and a truncated token', async () => {
        const token = await run(
            Effect.gen(function* () {
                return yield* (yield* Signer).sign('payload', 'claim')
            })
        )
        const [kid, body, signature] = token.split('.') as [
            string,
            string,
            string,
        ]
        const flip = (text: string) =>
            text.startsWith('A') ? `B${text.slice(1)}` : `A${text.slice(1)}`
        for (const bad of [
            `${kid}.${flip(body)}.${signature}`,
            `claim:2.${body}.${signature}`,
            `${kid}.${flip(body)}.${signature}`,
            `${kid}.${body}`,
        ]) {
            const exit = await runExit(
                Effect.gen(function* () {
                    return yield* (yield* Signer).verify(bad, 'claim')
                })
            )
            expect(['SignatureInvalid', 'UnknownKeyId']).toContain(
                failureTag(exit)
            )
        }
    })

    it("refuses another purpose's key", async () => {
        const token = await run(
            Effect.gen(function* () {
                return yield* (yield* Signer).sign('token', 'ingress')
            })
        )
        const exit = await runExit(
            Effect.gen(function* () {
                return yield* (yield* Signer).verify(token, 'claim')
            })
        )
        expect(failureTag(exit)).toBe('SignatureInvalid')
    })

    it('verifies under an accepted generation and rejects a retired one', async () => {
        const signed = await run(
            Effect.gen(function* () {
                return yield* (yield* Signer).sign('claim', 'claim')
            }),
            { claim: { current: 1, accepted: [1] } }
        )
        expect(signed.startsWith('claim:1.')).toBe(true)

        const stillOk = await run(
            Effect.gen(function* () {
                return yield* (yield* Signer).verify(signed, 'claim')
            }),
            { claim: { current: 2, accepted: [1, 2] } }
        )
        expect(Redacted.value(stillOk)).toBe('claim')

        const retired = await runExit(
            Effect.gen(function* () {
                return yield* (yield* Signer).verify(signed, 'claim')
            }),
            { claim: { current: 2, accepted: [2] } }
        )
        expect(failureTag(retired)).toBe('UnknownKeyId')

        const current = await run(
            Effect.gen(function* () {
                const signer = yield* Signer
                return yield* signer.sign('claim', 'claim')
            }),
            { claim: { current: 2, accepted: [2] } }
        )
        expect(current.startsWith('claim:2.')).toBe(true)
    })
})
