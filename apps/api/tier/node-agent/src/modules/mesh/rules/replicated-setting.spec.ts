import { describe, expect, it } from 'vitest'

import {
    canonicalSettingContent,
    generateSettingKeyPair,
    settingWriterCapability,
    signSetting,
    verifyReplicatedSetting,
    verifySetting,
} from './replicated-setting'

const writer = generateSettingKeyPair()
const other = generateSettingKeyPair()

const content = {
    key: 'node.doors',
    value: '{"v":1}',
    updatedAt: 1_000,
    writer: 'A',
    counter: 0,
    revision: 0,
}

const signed = {
    ...content,
    signature: signSetting(content, writer.privateKey),
}

const verdict = (
    overrides: Partial<{
        setting: typeof signed
        writerKey: string | null
        mayWrite: boolean
    }> = {}
) =>
    verifyReplicatedSetting({
        setting: signed,
        writerKey: writer.publicKey,
        mayWrite: true,
        ...overrides,
    })

describe('signed replicated settings (F-01)', () => {
    it('signs every ordering field, in a fixed order', () => {
        expect(canonicalSettingContent(content)).toBe(
            JSON.stringify([
                content.key,
                content.value,
                content.updatedAt,
                content.writer,
                content.counter,
                content.revision,
            ])
        )
        // A relay cannot re-stamp a value to change the merge without invalidating the signature.
        expect(canonicalSettingContent({ ...content, counter: 1 })).not.toBe(
            canonicalSettingContent(content)
        )
        expect(canonicalSettingContent({ ...content, revision: 2 })).not.toBe(
            canonicalSettingContent(content)
        )
        expect(canonicalSettingContent({ ...content, writer: 'B' })).not.toBe(
            canonicalSettingContent(content)
        )
    })

    it('round-trips: the writer key verifies what it signed, and nothing else does', () => {
        expect(verifySetting(content, signed.signature, writer.publicKey)).toBe(
            true
        )
        expect(verifySetting(content, signed.signature, other.publicKey)).toBe(
            false
        )
        expect(
            verifySetting(
                { ...content, value: '{"v":2}' },
                signed.signature,
                writer.publicKey
            )
        ).toBe(false)
    })

    it('refuses a malformed key or signature instead of throwing', () => {
        expect(verifySetting(content, 'not-base64url', writer.publicKey)).toBe(
            false
        )
        expect(verifySetting(content, signed.signature, 'not-a-key')).toBe(
            false
        )
    })

    it('allowlists exactly the keys the platform replicates', () => {
        expect(settingWriterCapability('node.doors')).toBe('settings:node')
        expect(settingWriterCapability('ingress.lanes')).toBe(
            'settings:ingress'
        )
        expect(settingWriterCapability('dns.records')).toBe('settings:dns')
        expect(settingWriterCapability('roster.authority')).toBe(
            'settings:roster'
        )
        expect(settingWriterCapability('edge.cloudflare-tunnel')).toBe(
            'settings:edge'
        )
        expect(settingWriterCapability('sealed-secret.db')).toBe(
            'settings:sealed-secret'
        )

        // An exact key is not a prefix, and a member cannot invent state a future reader would trust.
        expect(settingWriterCapability('node.doors2')).toBeNull()
        expect(settingWriterCapability('secret.db-password')).toBeNull()
        expect(settingWriterCapability('anything.else')).toBeNull()
    })

    it('accepts a valid signature from a writer the roster authority allows', () => {
        expect(verdict()).toEqual({ ok: true })
    })

    it('refuses an unknown key before looking at the signature', () => {
        expect(
            verdict({
                setting: {
                    key: 'invented.key',
                    value: 'x',
                    updatedAt: 1,
                    counter: 0,
                    revision: 0,
                    writer: '',
                    signature: '',
                },
            })
        ).toEqual({ ok: false, reason: 'not-allowlisted' })
    })

    it('refuses an unsigned row, including a legacy one', () => {
        expect(
            verdict({
                setting: { ...content, signature: '' },
            })
        ).toEqual({ ok: false, reason: 'unsigned' })
        expect(
            verdict({
                setting: { ...content, writer: '', signature: '' },
            })
        ).toEqual({ ok: false, reason: 'unsigned' })
    })

    it('refuses a writer whose key this node does not know', () => {
        expect(verdict({ writerKey: null })).toEqual({
            ok: false,
            reason: 'unknown-writer',
        })
    })

    it('refuses a signature made by another member', () => {
        expect(verdict({ writerKey: other.publicKey })).toEqual({
            ok: false,
            reason: 'bad-signature',
        })
    })

    it('refuses a valid signature from a writer without the prefix capability', () => {
        expect(verdict({ mayWrite: false })).toEqual({
            ok: false,
            reason: 'wrong-writer',
        })
    })
})
