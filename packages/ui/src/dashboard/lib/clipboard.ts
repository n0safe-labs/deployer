/**
 * Copy text to the clipboard. `navigator.clipboard` only exists in secure contexts (https or
 * localhost), and a self-hosted deployer is often reached over plain http on a LAN, so this falls
 * back to the old `execCommand('copy')` route. Resolves `false` when neither works.
 */
export async function copyText(text: string): Promise<boolean> {
    try {
        if (typeof navigator !== 'undefined' && navigator.clipboard) {
            await navigator.clipboard.writeText(text)
            return true
        }
    } catch {
        // fall through to the legacy path
    }
    if (typeof document === 'undefined') return false
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    try {
        return document.execCommand('copy')
    } catch {
        return false
    } finally {
        document.body.removeChild(area)
    }
}
