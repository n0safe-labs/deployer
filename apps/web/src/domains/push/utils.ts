import { logger } from '@n0safe-labs/logger'

// ============================================================================
// BROWSER API HOOKS
// ============================================================================

/**
 * Register the push worker (`public/sw.js`).
 *
 * ── WHY REGISTRATION LIVES HERE ─────────────────────────────────────────────
 * A subscription without a worker is unusable: nothing can receive the push or
 * open it on tap. Registering from the push surface keeps one owner for both
 * halves instead of a third script in the root layout. The call is idempotent —
 * a second register of the same script resolves to the same registration.
 */
export async function ensurePushWorker(): Promise<
    ServiceWorkerRegistration | null
> {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
        return null
    }
    try {
        return await navigator.serviceWorker.register('/sw.js', {
            scope: '/',
        })
    } catch (error) {
        logger.error('Push service worker registration failed', { error })
        return null
    }
}

/**
 * Hook to check if push notifications are supported in the browser
 */
export function usePushNotificationSupport(): boolean {
    if (typeof window === 'undefined') return false
    return (
        'serviceWorker' in navigator &&
        'PushManager' in window &&
        'Notification' in window
    )
}

/**
 * Hook to get the current notification permission state
 */
export function useNotificationPermission():
    NotificationPermission | 'unsupported' {
    if (typeof window === 'undefined' || !('Notification' in window)) {
        return 'unsupported'
    }
    return Notification.permission
}
