import { describe, expect, it } from 'vitest'

import { checkCompatible, semverSatisfies } from './compat'
import { parseExtensionManifest } from './manifest'

const baseManifest = () =>
    parseExtensionManifest({
        manifestVersion: 1,
        id: 'deployer.ntfy',
        name: 'ntfy notifications',
        version: '1.0.0',
        publisher: { id: 'deployer', displayName: 'Deployer' },
        description: 'Notify.',
        license: 'Apache-2.0',
        engines: { platform: '^1.4.0', protocol: 1 },
        kinds: ['notification-channel'],
        runs: { class: 'declarative' },
        access: {},
        config: { version: 1 },
        contributions: {},
    })

describe('semverSatisfies', () => {
    it.each([
        ['1.4.0', '1.4.0', true],
        ['1.4.1', '1.4.0', false],
        ['1.4.0', '^1.4.0', true],
        ['1.9.9', '^1.4.0', true],
        ['1.3.9', '^1.4.0', false],
        ['2.0.0', '^1.4.0', false],
        ['0.2.9', '^0.2.3', true],
        ['0.3.0', '^0.2.3', false],
        ['0.0.3', '^0.0.3', true],
        ['0.0.4', '^0.0.3', false],
        ['1.4.9', '~1.4.3', true],
        ['1.5.0', '~1.4.3', false],
        ['1.4.0', '>=1.4.0', true],
        ['1.3.9', '>=1.4.0', false],
        ['1.4.1', '>1.4.0', true],
        ['1.4.0', '>1.4.0', false],
        ['1.4.0', '<=1.4.0', true],
        ['1.4.1', '<=1.4.0', false],
        ['1.3.9', '<1.4.0', true],
        ['1.4.0', '<1.4.0', false],
        ['1.3.0', '1.2.0 - 1.4.0', true],
        ['1.4.0', '1.2.0 - 1.4.0', true],
        ['1.5.0', '1.2.0 - 1.4.0', false],
        ['1.5.0', '>=1.4.0 <2.0.0', true],
        ['2.0.0', '>=1.4.0 <2.0.0', false],
        ['1.5.0', '^1.4.0 || ^2.0.0', true],
        ['2.1.0', '^1.4.0 || ^2.0.0', true],
        ['3.0.0', '^1.4.0 || ^2.0.0', false],
        ['1.5.0-beta.1', '^1.4.0', false],
        ['not-a-version', '^1.4.0', false],
        ['1.4.0', 'not-a-range', false],
    ])('semverSatisfies(%s, %s) is %s', (version, range, expected) => {
        expect(semverSatisfies(version, range)).toBe(expected)
    })
})

describe('checkCompatible', () => {
    it('accepts a matching platform and protocol', () => {
        expect(checkCompatible(baseManifest(), '1.4.0')).toEqual({ ok: true })
        expect(checkCompatible(baseManifest(), '1.9.5')).toEqual({ ok: true })
    })

    it('refuses an incompatible platform release', () => {
        expect(checkCompatible(baseManifest(), '1.3.9')).toEqual({
            ok: false,
            reason: 'incompatible-platform',
        })
        expect(checkCompatible(baseManifest(), '2.0.0')).toEqual({
            ok: false,
            reason: 'incompatible-platform',
        })
    })

    it('refuses a different extension protocol', () => {
        const manifest = baseManifest()
        const wrongProtocol = {
            ...manifest,
            engines: { ...manifest.engines, protocol: 2 },
        }
        expect(checkCompatible(wrongProtocol, '1.4.0')).toEqual({
            ok: false,
            reason: 'incompatible-protocol',
        })
    })
})
