import {
    createCipheriv,
    createDecipheriv,
    createHash,
    randomBytes,
} from 'node:crypto'

/**
 * Sealed SSO client secrets (`SEC-080`).
 *
 * A provider's client secret is a credential: the identity service must be able to hand it back to the auth runtime at
 * boot, so hashing is not an option. It is sealed with a key derived from the platform secret, in a versioned envelope,
 * so a rotation can add a new key without making every configured provider unreadable at once.
 *
 * Format: `v1.<iv>.<tag>.<ciphertext>` (base64url), AES-256-GCM. The version prefix is why the auth factory can accept a
 * secret it does not know how to open yet: it fails with a named error instead of garbage.
 */

const VERSION = 'v1'
const ALGORITHM = 'aes-256-gcm'
const IV_BYTES = 12

/** Domain separation: the same platform secret seals other things, and a key must not cross domains. */
function keyFor(platformSecret: string): Buffer {
    return createHash('sha256')
        .update(`${platformSecret}:deployer:sso-secret:${VERSION}`)
        .digest()
}

export class SsoSecretUnreadable extends Error {
    constructor(reason: string) {
        super(`SSO secret cannot be opened: ${reason}`)
        this.name = 'SsoSecretUnreadable'
    }
}

/** Seal one plaintext secret. The platform secret never leaves this function. */
export function sealSsoSecret(
    platformSecret: string,
    plaintext: string
): string {
    if (platformSecret.length === 0) {
        throw new SsoSecretUnreadable('the platform secret is empty')
    }
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv(ALGORITHM, keyFor(platformSecret), iv)
    const ciphertext = Buffer.concat([
        cipher.update(plaintext, 'utf8'),
        cipher.final(),
    ])
    const tag = cipher.getAuthTag()
    return [
        VERSION,
        iv.toString('base64url'),
        tag.toString('base64url'),
        ciphertext.toString('base64url'),
    ].join('.')
}

/** Open a sealed secret. A tampered envelope or a rotated-away key fails closed with a named error. */
export function openSsoSecret(platformSecret: string, sealed: string): string {
    const [version, iv, tag, ciphertext] = sealed.split('.')
    if (version !== VERSION) {
        throw new SsoSecretUnreadable(
            `unsupported envelope version "${version ?? ''}"`
        )
    }
    if (iv === undefined || tag === undefined || ciphertext === undefined) {
        throw new SsoSecretUnreadable('the envelope is incomplete')
    }
    try {
        const decipher = createDecipheriv(
            ALGORITHM,
            keyFor(platformSecret),
            Buffer.from(iv, 'base64url')
        )
        decipher.setAuthTag(Buffer.from(tag, 'base64url'))
        return Buffer.concat([
            decipher.update(Buffer.from(ciphertext, 'base64url')),
            decipher.final(),
        ]).toString('utf8')
    } catch {
        // The cause is deliberately not attached: a GCM failure can otherwise be used as an oracle.
        throw new SsoSecretUnreadable(
            'the platform secret does not open this envelope'
        )
    }
}

/** Is this a sealed envelope (as opposed to a plaintext value someone pasted by mistake)? */
export function isSealedSsoSecret(value: string): boolean {
    return value.startsWith(`${VERSION}.`) && value.split('.').length === 4
}
