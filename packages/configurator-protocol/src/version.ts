export const PROTOCOL_VERSION = 1

export type Negotiation = { ok: true } | { ok: false; reason: string }

/**
 * A ui release pins one protocol version, and many ui releases share one, so the
 * ui's own version never reaches the wire; it negotiates the protocol it ships with.
 * Only the major has to match: a newer ui may speak additions the cli ignores.
 */
export function negotiate(uiProtocol: number): Negotiation {
    if (Math.trunc(uiProtocol) !== Math.trunc(PROTOCOL_VERSION)) {
        return {
            ok: false,
            reason: `protocol ${String(uiProtocol)} incompatible with ${String(PROTOCOL_VERSION)}`,
        }
    }
    return { ok: true }
}
