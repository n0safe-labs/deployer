/// <reference lib="webworker" />
import { Serwist } from 'serwist'

declare const self: ServiceWorkerGlobalScope & {
    __SW_MANIFEST: { url: string; revision: string | null }[]
}

const serwist = new Serwist({
    precacheEntries: self.__SW_MANIFEST,
    skipWaiting: true,
    clientsClaim: true,
    navigationPreload: true,
})

serwist.addEventListeners()

// Auto-activate on message
self.addEventListener('message', (event: ExtendableMessageEvent) => {
    // `ExtendableMessageEvent.data` is `any`; narrow it once here.
    const data: unknown = event.data
    if (
        typeof data === 'object' &&
        data !== null &&
        'type' in data &&
        data.type === 'SKIP_WAITING'
    ) {
        void self.skipWaiting()
    }
})
