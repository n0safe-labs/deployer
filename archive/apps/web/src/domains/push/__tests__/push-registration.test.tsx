import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
} from '@testing-library/react'
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PushNotificationSettings } from '@/components/push-notifications/PushNotificationSettings'

import { useNotificationPermission, usePushNotificationSupport } from '../utils'

const hoisted = vi.hoisted(() => ({
    getRegistration: vi.fn(),
    subscribe: vi.fn(),
    toastError: vi.fn(),
}))

vi.mock('sonner', () => ({
    toast: {
        error: hoisted.toastError,
        success: vi.fn(),
        dismiss: vi.fn(),
    },
}))

vi.mock('../hooks', () => ({
    usePushNotifications: () => ({
        publicKey: { publicKey: 'BOrTestKey' },
        subscriptions: { subscriptions: [] },
        stats: undefined,
        isLoading: {
            publicKey: false,
            subscriptions: false,
            stats: false,
            subscribe: false,
            unsubscribe: false,
            sendTest: false,
        },
    }),
    usePushActions: () => ({
        subscribe: { isPending: false, mutateAsync: hoisted.subscribe },
        unsubscribe: { isPending: false, mutateAsync: vi.fn() },
        sendTest: { isPending: false, mutateAsync: vi.fn() },
    }),
}))

function installBrowserApis() {
    Object.defineProperty(window, 'PushManager', {
        configurable: true,
        value: class PushManager {},
    })
    Object.defineProperty(window, 'Notification', {
        configurable: true,
        value: Object.assign(vi.fn(), {
            permission: 'granted',
            requestPermission: vi.fn().mockResolvedValue('granted'),
        }),
    })
    Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
            getRegistration: hoisted.getRegistration,
            ready: Promise.resolve({}),
            register: vi.fn(),
        },
    })
}

beforeEach(() => {
    installBrowserApis()
})

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

describe('push browser support', () => {
    it('is unsupported until serviceWorker, PushManager and Notification exist', () => {
        Reflect.deleteProperty(navigator, 'serviceWorker')
        expect(
            renderHook(() => usePushNotificationSupport()).result.current
        ).toBe(false)

        installBrowserApis()
        expect(
            renderHook(() => usePushNotificationSupport()).result.current
        ).toBe(true)
    })

    it('reports the notification permission or "unsupported"', () => {
        expect(
            renderHook(() => useNotificationPermission()).result.current
        ).toBe('granted')

        Reflect.deleteProperty(window, 'Notification')
        expect(
            renderHook(() => useNotificationPermission()).result.current
        ).toBe('unsupported')
    })
})

describe('push subscription registration path', () => {
    it('refuses to subscribe without a service worker registered at the root scope', async () => {
        hoisted.getRegistration.mockResolvedValue(null)

        render(<PushNotificationSettings />)
        fireEvent.click(
            screen.getByRole('button', { name: /enable notifications/i })
        )

        await waitFor(() => {
            expect(hoisted.getRegistration).toHaveBeenCalledWith('/')
        })
        await waitFor(() => {
            expect(hoisted.toastError).toHaveBeenCalledWith(
                'Failed to subscribe to notifications',
                expect.objectContaining({
                    id: 'Failed to subscribe to notifications',
                })
            )
        })
        expect(hoisted.subscribe).not.toHaveBeenCalled()
    })

    it('subscribes through the registered worker push manager', async () => {
        const subscription = {
            endpoint: 'https://push.example.test/1',
            toJSON: () => ({
                keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
            }),
            unsubscribe: vi.fn().mockResolvedValue(true),
        }
        hoisted.getRegistration.mockResolvedValue({
            pushManager: {
                subscribe: vi.fn().mockResolvedValue(subscription),
            },
        })
        hoisted.subscribe.mockResolvedValue({})

        render(<PushNotificationSettings />)
        fireEvent.click(
            screen.getByRole('button', { name: /enable notifications/i })
        )

        await waitFor(() => {
            expect(hoisted.subscribe).toHaveBeenCalledWith({
                endpoint: 'https://push.example.test/1',
                keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
                deviceName: expect.any(String),
                userAgent: navigator.userAgent,
            })
        })
    })
})
