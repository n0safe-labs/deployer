/// <reference types="vite/client" />

declare const __SETUP_UI_VERSION__: string
declare const __SETUP_PROTOCOL_VERSION__: number
declare const __SETUP_RELEASE_COMMIT__: string

interface Window {
    /** A host may inject the runtime document before the module loads (local shim). */
    __SETUP_RUNTIME__?: unknown
}
