import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import { LegacyBackupRoot } from '@deployer/shared/core/modules/node-state/legacy-backup-root'
import {
    PurposeSecrets,
    type PurposeSecretsShape,
} from '@deployer/shared/core/modules/node-state/purpose-secrets'

import { loadBackupKeys } from './backup-keys'

const purposeSecretsFake = (
    rings: Partial<Record<string, readonly string[]>>,
    overrides: Partial<PurposeSecretsShape> = {}
): PurposeSecretsShape => ({
    get: (purpose) => Effect.succeed(rings[purpose]?.[0] ?? null),
    accepted: (purpose) => Effect.succeed(rings[purpose] ?? []),
    ring: (purpose) => {
        const keys = rings[purpose] ?? []
        const current = keys[0]
        return Effect.succeed(
            current === undefined
                ? null
                : {
                      generation: 1,
                      current,
                      previous: keys.slice(1).map((key, index) => ({
                          generation: index,
                          key,
                      })),
                  }
        )
    },
    ...overrides,
})

const runKeys = (
    rings: Partial<Record<string, readonly string[]>>,
    legacyRoots?: readonly string[]
) => {
    const withPurpose = loadBackupKeys().pipe(
        Effect.provideService(PurposeSecrets, purposeSecretsFake(rings))
    )
    return Effect.runPromise(
        legacyRoots === undefined
            ? withPurpose
            : withPurpose.pipe(
                  Effect.provideService(LegacyBackupRoot, {
                      accepted: () => Effect.succeed(legacyRoots),
                  })
              )
    )
}

describe('loadBackupKeys', () => {
    it('uses the backup purpose ring first and only for the current sealing key', async () => {
        const keys = await runKeys(
            {
                backup: ['backup-current', 'backup-previous'],
                claim: ['claim-current'],
            },
            ['legacy-root']
        )

        expect(keys.current).toBe('backup-current')
        expect(keys.accepted).toEqual([
            'backup-current',
            'backup-previous',
            'claim-current',
            'legacy-root',
        ])
    })

    it('accepts the claim purpose ring as the v2 compatibility fallback', async () => {
        const keys = await runKeys({
            claim: ['claim-current', 'claim-previous'],
        })

        expect(keys.current).toBeNull()
        expect(keys.accepted).toEqual(['claim-current', 'claim-previous'])
    })

    it('places legacy root keys after backup and claim rings', async () => {
        const keys = await runKeys(
            {
                backup: ['backup-key'],
                claim: ['claim-key'],
            },
            ['legacy-current', 'legacy-previous']
        )

        expect(keys.accepted).toEqual([
            'backup-key',
            'claim-key',
            'legacy-current',
            'legacy-previous',
        ])
    })

    it('dedupes across all sources while preserving first-seen order', async () => {
        const keys = await runKeys(
            {
                backup: ['shared-key', 'backup-key', 'shared-key'],
                claim: ['backup-key', 'claim-key', 'shared-key'],
            },
            ['claim-key', 'legacy-key', 'legacy-key']
        )

        expect(keys.current).toBe('shared-key')
        expect(keys.accepted).toEqual([
            'shared-key',
            'backup-key',
            'claim-key',
            'legacy-key',
        ])
    })

    it('does not fail when LegacyBackupRoot is absent', async () => {
        const keys = await runKeys({ backup: ['backup-key'] })

        expect(keys.current).toBe('backup-key')
        expect(keys.accepted).toEqual(['backup-key'])
    })

    it('returns no keys without throwing when every ring is empty', async () => {
        const keys = await runKeys({})

        expect(keys.current).toBeNull()
        expect(keys.accepted).toEqual([])
    })

    it('never includes key values in a failure path', async () => {
        const sentinel = 'sensitive-purpose-key-value'
        const exit = await Effect.runPromiseExit(
            loadBackupKeys().pipe(
                Effect.provideService(
                    PurposeSecrets,
                    purposeSecretsFake(
                        { backup: [sentinel], claim: [sentinel] },
                        {
                            accepted: (purpose) =>
                                purpose === 'backup'
                                    ? Effect.succeed([sentinel])
                                    : Effect.die(
                                          new Error('purpose ring unavailable')
                                      ),
                        }
                    )
                )
            )
        )

        expect(Exit.isFailure(exit)).toBe(true)
        const rendered = Exit.isFailure(exit)
            ? String(Cause.squash(exit.cause))
            : ''
        expect(rendered).not.toContain(sentinel)
    })
})
