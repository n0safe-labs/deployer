/**
 * Pure UI helpers for the container files/history screens (G10).
 *
 * Kept framework-free so upload encoding, size guards and edit dirty/reset
 * logic are pinned by tests without a browser or React runtime.
 */

export const MAX_CONTAINER_UPLOAD_BYTES = 5_000_000

export type ContainerUploadEncoding = 'utf8' | 'base64'

export type ContainerUploadCandidate = {
    readonly name: string
    readonly size: number
    readonly type: string
}

export type ContainerUploadFile = ContainerUploadCandidate & {
    readonly text: () => Promise<string>
    readonly arrayBuffer: () => Promise<ArrayBuffer>
}

const TEXT_EXTENSIONS =
    /\.(txt|md|json|ya?ml|toml|env|conf|cfg|ini|log|js|mjs|cjs|ts|tsx|jsx|css|scss|html|htm|sh|bash|zsh|sql|csv|xml|svg|dockerfile|gitignore)$/iu

export function isLikelyTextContainerUpload(
    file: Pick<ContainerUploadCandidate, 'name' | 'type'>
): boolean {
    return (
        file.type.startsWith('text/') ||
        file.type === 'application/json' ||
        file.type === 'application/xml' ||
        file.type === 'image/svg+xml' ||
        TEXT_EXTENSIONS.test(file.name)
    )
}

export function containerUploadEncoding(
    file: Pick<ContainerUploadCandidate, 'name' | 'type'>
): ContainerUploadEncoding {
    return isLikelyTextContainerUpload(file) ? 'utf8' : 'base64'
}

/** Returns a user-facing error message, or null when the file can be uploaded. */
export function validateContainerUpload(
    file: ContainerUploadCandidate
): string | null {
    const name = file.name.trim()
    if (name === '' || name.includes('/') || name.includes('\\')) {
        return 'A file name cannot be empty or contain a path separator.'
    }
    if (!Number.isFinite(file.size) || file.size < 0) {
        return `${name} does not report a valid size.`
    }
    if (file.size > MAX_CONTAINER_UPLOAD_BYTES) {
        return `${name} is ${String(file.size)} bytes, above the ${String(MAX_CONTAINER_UPLOAD_BYTES)} byte upload limit.`
    }
    return null
}

/** Browser-safe base64 for arbitrary bytes (chunked to avoid call-stack limits). */
export function bytesToBase64(bytes: Uint8Array): string {
    if (bytes.length === 0) return ''
    let binary = ''
    const chunk = 0x8000
    for (let offset = 0; offset < bytes.length; offset += chunk) {
        const slice = bytes.subarray(offset, offset + chunk)
        binary += String.fromCharCode(...slice)
    }
    return btoa(binary)
}

export function base64ToBytes(value: string): Uint8Array {
    const binary = atob(value)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index)
    }
    return bytes
}

export async function prepareContainerUpload(
    file: ContainerUploadFile
): Promise<{
    readonly content: string
    readonly encoding: ContainerUploadEncoding
    readonly byteLength: number
}> {
    const error = validateContainerUpload(file)
    if (error !== null) throw new Error(error)
    const encoding = containerUploadEncoding(file)
    if (encoding === 'utf8') {
        let text: string
        try {
            text = await file.text()
        } catch (cause) {
            throw new Error(
                `${file.name} could not be read: ${cause instanceof Error ? cause.message : String(cause)}`
            )
        }
        const byteLength = new TextEncoder().encode(text).byteLength
        if (byteLength > MAX_CONTAINER_UPLOAD_BYTES) {
            throw new Error(
                `${file.name} is ${String(byteLength)} bytes, above the ${String(MAX_CONTAINER_UPLOAD_BYTES)} byte upload limit.`
            )
        }
        return { content: text, encoding, byteLength }
    }
    let bytes: Uint8Array
    try {
        bytes = new Uint8Array(await file.arrayBuffer())
    } catch (cause) {
        throw new Error(
            `${file.name} could not be read: ${cause instanceof Error ? cause.message : String(cause)}`
        )
    }
    if (bytes.byteLength > MAX_CONTAINER_UPLOAD_BYTES) {
        throw new Error(
            `${file.name} is ${String(bytes.byteLength)} bytes, above the ${String(MAX_CONTAINER_UPLOAD_BYTES)} byte upload limit.`
        )
    }
    return {
        content: bytesToBase64(bytes),
        encoding: 'base64',
        byteLength: bytes.byteLength,
    }
}

// ─── File edit state ────────────────────────────────────────────────────────

export type ContainerFileEditState = {
    /** The content as last read/saved. */
    readonly baseline: string
    /** The editable draft. */
    readonly draft: string
}

export function containerFileEditFromContent(
    content: string
): ContainerFileEditState {
    return { baseline: content, draft: content }
}

export function isContainerFileEditDirty(
    state: ContainerFileEditState
): boolean {
    return state.draft !== state.baseline
}

export function resetContainerFileEdit(
    state: ContainerFileEditState
): ContainerFileEditState {
    return { baseline: state.baseline, draft: state.baseline }
}

export function applyContainerFileEditDraft(
    state: ContainerFileEditState,
    draft: string
): ContainerFileEditState {
    return { baseline: state.baseline, draft }
}

export function markContainerFileEditSaved(
    state: ContainerFileEditState
): ContainerFileEditState {
    return { baseline: state.draft, draft: state.draft }
}

// ─── Terminal history replay view ───────────────────────────────────────────

export type TerminalHistoryEventLike = {
    readonly sequence: number
    readonly type: string
    readonly data: string
    readonly truncated: boolean
    readonly redacted: boolean
    readonly exitCode: number | null
}

/** Pure replay text: one line per persisted event with its safety flags. */
export function terminalHistoryTimeline(
    events: readonly TerminalHistoryEventLike[]
): string {
    return events
        .map((event) => {
            const flags = [
                event.redacted ? 'redacted' : null,
                event.truncated ? 'truncated' : null,
                event.exitCode !== null
                    ? `exit=${String(event.exitCode)}`
                    : null,
            ]
                .filter((flag): flag is string => flag !== null)
                .join(', ')
            return `[${String(event.sequence)}] ${event.type}${flags === '' ? '' : ` (${flags})`}: ${event.data}`
        })
        .join('\n')
}
