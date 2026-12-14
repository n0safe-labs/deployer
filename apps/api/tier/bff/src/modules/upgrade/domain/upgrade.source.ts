import type {
    UpgradeReleaseSourceShape,
    UpgradeSourceReadResult,
} from './upgrade.ports'

const DEFAULT_TIMEOUT_MS = 10_000

export type MakeUpgradeReleaseSourceInput = {
    /** Comma-separated channel index URLs; wins over the single manifest URL. */
    readonly indexUrls?: string | undefined
    /** The CLI's manifest or channel-index URL, used when `indexUrls` is unset. */
    readonly manifestUrl?: string | undefined
    readonly timeoutMs?: number
}

function splitUrls(value: string | undefined): string[] {
    if (value === undefined) return []
    return [
        ...new Set(
            value
                .split(',')
                .map((entry) => entry.trim())
                .filter((entry) => entry.length > 0)
        ),
    ]
}

/**
 * Read the release channel documents over HTTP(S).
 *
 * An HTTP error, a network error and a timeout all become `{ ok: false }`: the
 * update check is a screen, not an upgrade gate, so it reports the reason and
 * still renders the running version. Only a 2xx body is returned.
 */
export function makeUpgradeReleaseSource(
    input: MakeUpgradeReleaseSourceInput
): UpgradeReleaseSourceShape {
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const indexUrls = splitUrls(input.indexUrls)
    const urls = indexUrls.length > 0 ? indexUrls : splitUrls(input.manifestUrl)

    return {
        urls,
        now: () => new Date(),
        read: async (url): Promise<UpgradeSourceReadResult> => {
            try {
                const response = await fetch(url, {
                    headers: { accept: 'application/json' },
                    signal: AbortSignal.timeout(timeoutMs),
                })
                if (!response.ok) {
                    return {
                        ok: false,
                        reason: `HTTP ${String(response.status)}`,
                    }
                }
                return { ok: true, text: await response.text() }
            } catch (cause) {
                return {
                    ok: false,
                    reason:
                        cause instanceof Error
                            ? cause.message
                            : 'the request failed',
                }
            }
        },
    }
}
