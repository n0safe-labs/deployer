import { createDecipheriv } from 'node:crypto'

const VERSION = 'v1'
const ALGORITHM = 'aes-256-gcm'

/**
 * Open a pre-v2 SSO envelope sealed with the raw node root secret.
 *
 * The `sso-legacy` purpose key is `sha256(root + ':deployer:sso-secret:v1')` encoded as hex, which is the exact
 * AES-256 key `sealSsoSecret(root, plaintext)` used. Callers pass the already-derived purpose key here.
 */
export function openLegacySsoSecret(
    legacyKeyHex: string,
    sealed: string
): string {
    const [version, iv, tag, ciphertext] = sealed.split('.')
    if (
        version !== VERSION ||
        iv === undefined ||
        tag === undefined ||
        ciphertext === undefined
    ) {
        throw new Error('legacy SSO secret cannot be opened')
    }
    try {
        const key = Buffer.from(legacyKeyHex, 'hex')
        if (key.length !== 32) {
            throw new Error('legacy SSO key must be 32 bytes')
        }
        const decipher = createDecipheriv(
            ALGORITHM,
            key,
            Buffer.from(iv, 'base64url')
        )
        decipher.setAuthTag(Buffer.from(tag, 'base64url'))
        return Buffer.concat([
            decipher.update(Buffer.from(ciphertext, 'base64url')),
            decipher.final(),
        ]).toString('utf8')
    } catch {
        throw new Error('legacy SSO secret cannot be opened')
    }
}
