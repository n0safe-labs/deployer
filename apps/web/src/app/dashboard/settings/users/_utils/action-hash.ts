/**
 * The canonical action hash an approval is bound to (`SEC-072`), computed in the browser.
 *
 * Mirrors `actionHash` in `@deployer/auth/server`, which uses `node:crypto` and cannot be imported by a client
 * component. Keep the canonicalisation byte-identical: procedure, then digits, NUL-separated, SHA-256 hex.
 */
export async function actionHash(
    procedure: string,
    ...parts: readonly (string | number)[]
): Promise<string> {
    const bytes = new TextEncoder().encode(
        [procedure, ...parts.map(String)].join('\u0000')
    )
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    return [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
}
