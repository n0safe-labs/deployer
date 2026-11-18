import { randomBytes } from 'node:crypto'

import z from 'zod/v4'

import {
    decodeX25519Key,
    hkdfAesGcmKey,
    importX25519PrivateKey,
    importX25519PublicKey,
    X25519_KEY_BYTES,
    x25519SharedSecret,
} from '@deployer/effect-infra'

/**
 * Node-scoped sealed secrets (NET-077): one plaintext, sealed once, wrapped for each ENTITLED node.
 *
 * The body is AES-256-GCM under a random data key; the data key is ECIES-wrapped per recipient — an ephemeral
 * X25519 key agrees with the recipient's roster key (the WireGuard key a node already publishes in `agentInfo`),
 * HKDF-SHA256 derives a per-wrap AES-GCM key, and that key encrypts the data key. The roster stores
 * `{ciphertext, wraps}`; a node without a wrap cannot open it, and a revoked node is removed by re-sealing under a
 * NEW data key for the remaining recipients (`rewrapBox`) — dropping a wrap alone would leave the value readable to
 * whoever kept the old one.
 *
 * WebCrypto X25519 is native in Bun/Node, so this adds no dependency. Every function is pure: the API seals and the
 * agent opens, and neither needs the other's process.
 */

export const SEALED_BOX_VERSION = 1 as const

const SALT = new TextEncoder().encode('deployer/sealed-box/v1')
const KEY_BYTES = X25519_KEY_BYTES
const NONCE_BYTES = 12

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')

/** Re-exported so the agent asks the same helper the roster key format is defined by. */
export { decodeX25519Key }

export const sealedRecipientSchema = z.object({
    /** The node the wrap is for. Entitlement is holding a wrap, nothing else. */
    nodeId: z.string().min(1),
    /** The recipient's X25519 public key, base64 (the roster's `agentInfo.overlay.wireguardKey`). */
    publicKey: z.string().min(1),
})
export type SealedRecipient = z.infer<typeof sealedRecipientSchema>

export const sealedWrapSchema = z.object({
    nodeId: z.string().min(1),
    /** The sender's one-off X25519 public key, base64. */
    ephemeralPublicKey: z.string().min(1),
    nonce: z.string().min(1),
    /** The data key, encrypted for this node. */
    ciphertext: z.string().min(1),
})
export type SealedWrap = z.infer<typeof sealedWrapSchema>

export const sealedBoxSchema = z.object({
    v: z.literal(SEALED_BOX_VERSION),
    /** The secret's id: bound into the AAD and the roster setting key. */
    id: z.string().min(1).max(128),
    purpose: z.string().min(1).max(256),
    nonce: z.string().min(1),
    ciphertext: z.string().min(1),
    wraps: z.array(sealedWrapSchema).min(1),
})
export type SealedBox = z.infer<typeof sealedBoxSchema>

/** The roster setting a sealed secret is published under. */
export const sealedSecretSettingKey = (id: string): string =>
    `sealed-secret.${id}`

export class SealedBoxError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'SealedBoxError'
    }
}

const encoder = new TextEncoder()

function aad(kind: 'body' | 'wrap', id: string, subject: string): Uint8Array {
    return encoder.encode(
        `${kind}:${String(SEALED_BOX_VERSION)}:${id}:${subject}`
    )
}

const importPrivateKey = (privateKey: string): Promise<CryptoKey> =>
    importX25519PrivateKey(privateKey).catch(() => {
        throw new SealedBoxError('private key is not 32 base64 bytes')
    })

const importPublicKey = (publicKey: string): Promise<CryptoKey> =>
    importX25519PublicKey(publicKey).catch(() => {
        throw new SealedBoxError('public key is not 32 base64 bytes')
    })

async function wrapKey(
    privateKey: CryptoKey,
    publicKey: CryptoKey,
    id: string,
    nodeId: string
): Promise<CryptoKey> {
    return hkdfAesGcmKey({
        secret: new Uint8Array(await x25519SharedSecret(privateKey, publicKey)),
        salt: Uint8Array.from(SALT),
        info: Uint8Array.from(aad('wrap', id, nodeId)),
    })
}

async function encrypt(
    key: CryptoKey,
    plaintext: Uint8Array,
    nonce: Uint8Array,
    additionalData: Uint8Array
): Promise<Buffer> {
    return Buffer.from(
        await crypto.subtle.encrypt(
            {
                name: 'AES-GCM',
                iv: Uint8Array.from(nonce),
                additionalData: Uint8Array.from(additionalData),
            },
            key,
            Uint8Array.from(plaintext)
        )
    )
}

async function decrypt(
    key: CryptoKey,
    ciphertext: Buffer,
    nonce: Buffer,
    additionalData: Uint8Array
): Promise<Buffer> {
    return Buffer.from(
        await crypto.subtle.decrypt(
            {
                name: 'AES-GCM',
                iv: Uint8Array.from(nonce),
                additionalData: Uint8Array.from(additionalData),
            },
            key,
            Uint8Array.from(ciphertext)
        )
    )
}

/** Seal `plaintext` under a fresh data key, wrapped once per valid recipient. Throws only for a malformed request. */
export async function sealBox(input: {
    readonly id: string
    readonly purpose: string
    readonly plaintext: string
    readonly recipients: readonly SealedRecipient[]
}): Promise<SealedBox> {
    const recipients = input.recipients.filter(
        (recipient) =>
            recipient.nodeId.length > 0 &&
            decodeX25519Key(recipient.publicKey) !== null
    )
    if (recipients.length === 0)
        throw new SealedBoxError('no recipient has a usable X25519 key')

    const dataKey = await crypto.subtle.importKey(
        'raw',
        randomBytes(KEY_BYTES),
        { name: 'AES-GCM' },
        true,
        ['encrypt', 'decrypt']
    )
    const bodyNonce = randomBytes(NONCE_BYTES)
    const ciphertext = await encrypt(
        dataKey,
        encoder.encode(input.plaintext),
        bodyNonce,
        aad('body', input.id, input.purpose)
    )
    const rawDataKey = await crypto.subtle.exportKey('raw', dataKey)

    const wraps: SealedWrap[] = []
    for (const recipient of recipients) {
        const ephemeral = (await crypto.subtle.generateKey(
            { name: 'X25519' },
            true,
            ['deriveBits']
        )) as CryptoKey & CryptoKeyPair // lib typing says CryptoKey; X25519 returns a pair at runtime
        const ephemeralPublicKey = await crypto.subtle.exportKey(
            'raw',
            ephemeral.publicKey
        )
        const key = await wrapKey(
            ephemeral.privateKey,
            await importPublicKey(recipient.publicKey),
            input.id,
            recipient.nodeId
        )
        const nonce = randomBytes(NONCE_BYTES)
        wraps.push({
            nodeId: recipient.nodeId,
            ephemeralPublicKey: b64(new Uint8Array(ephemeralPublicKey)),
            nonce: b64(nonce),
            ciphertext: b64(
                await encrypt(
                    key,
                    new Uint8Array(rawDataKey),
                    nonce,
                    aad('wrap', input.id, recipient.nodeId)
                )
            ),
        })
    }

    return {
        v: SEALED_BOX_VERSION,
        id: input.id,
        purpose: input.purpose,
        nonce: b64(bodyNonce),
        ciphertext: b64(ciphertext),
        wraps,
    }
}

/** Open the wrap for `nodeId` with its private key. Null for anything unreadable: no wrap, wrong key, tampering. */
export async function openBox(
    box: SealedBox,
    holder: { readonly nodeId: string; readonly privateKey: string }
): Promise<string | null> {
    const wrap = box.wraps.find((entry) => entry.nodeId === holder.nodeId)
    if (wrap === undefined) return null
    try {
        const privateKey = await importPrivateKey(holder.privateKey)
        const key = await wrapKey(
            privateKey,
            await importPublicKey(wrap.ephemeralPublicKey),
            box.id,
            holder.nodeId
        )
        const dataKey = await decrypt(
            key,
            Buffer.from(wrap.ciphertext, 'base64'),
            Buffer.from(wrap.nonce, 'base64'),
            aad('wrap', box.id, holder.nodeId)
        )
        const dataKeyHandle = await crypto.subtle.importKey(
            'raw',
            Uint8Array.from(dataKey),
            { name: 'AES-GCM' },
            false,
            ['decrypt']
        )
        const plaintext = await decrypt(
            dataKeyHandle,
            Buffer.from(box.ciphertext, 'base64'),
            Buffer.from(box.nonce, 'base64'),
            aad('body', box.id, box.purpose)
        )
        return plaintext.toString('utf8')
    } catch {
        return null
    }
}

/** Whether this holder is entitled to the box at all, without attempting to open it. */
export function isBoxRecipient(box: SealedBox, nodeId: string): boolean {
    return box.wraps.some((wrap) => wrap.nodeId === nodeId)
}

/**
 * Re-seal for `recipients` — the rotation a revocation needs. The plaintext is re-encrypted under a NEW data key, so
 * a node that kept the previous box (or its wraps) learns nothing about this one. Null when this holder cannot open
 * the current box, or when nobody is left to seal for.
 */
export async function rewrapBox(
    box: SealedBox,
    holder: { readonly nodeId: string; readonly privateKey: string },
    recipients: readonly SealedRecipient[]
): Promise<SealedBox | null> {
    const plaintext = await openBox(box, holder)
    if (plaintext === null) return null
    if (recipients.length === 0) return null
    return sealBox({
        id: box.id,
        purpose: box.purpose,
        plaintext,
        recipients,
    })
}
