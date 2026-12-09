/**
 * Client instrumentation: capture Core Web Vitals before React hydrates.
 *
 * Next calls this file in the browser before hydration. The observer from
 * `perf/web-vitals` writes the latest value of each metric to
 * `window.__DEPLOYER_WEB_VITALS__`, dispatches a `deployer:web-vital` event (the e2e
 * harness listens for it), and beacons the sample to
 * `NEXT_PUBLIC_WEB_VITALS_ENDPOINT` when a deployment configured one. Nothing is sent
 * when the endpoint is unset: a self-hosted node must not phone home by default.
 */
import { startWebVitals, type WebVitalSample } from './perf/web-vitals'

declare global {
    interface Window {
        __DEPLOYER_WEB_VITALS__?: Partial<Record<string, WebVitalSample>>
    }
}

function report(sample: WebVitalSample) {
    const store = window.__DEPLOYER_WEB_VITALS__ ?? {}
    store[sample.name] = sample
    window.__DEPLOYER_WEB_VITALS__ = store
    window.dispatchEvent(
        new CustomEvent<WebVitalSample>('deployer:web-vital', {
            detail: sample,
        })
    )

    const endpoint = process.env.NEXT_PUBLIC_WEB_VITALS_ENDPOINT
    if (endpoint === undefined || endpoint === '') return
    try {
        navigator.sendBeacon(
            endpoint,
            new Blob([JSON.stringify(sample)], { type: 'application/json' })
        )
    } catch {
        // Telemetry is best-effort; a blocked beacon must not affect the page.
    }
}

try {
    window.__DEPLOYER_WEB_VITALS__ = {}
    startWebVitals(report)
} catch {
    // Instrumentation must never take the console down.
}

/**
 * App Router navigation start. The perf spec reads the marks to attribute a slow
 * navigation to the route that caused it; no network call is made here.
 */
export function onRouterTransitionStart(
    url: string,
    navigationType: 'push' | 'replace' | 'traverse'
) {
    try {
        performance.mark(`deployer:navigation:${navigationType}:${url}`)
        window.dispatchEvent(
            new CustomEvent('deployer:navigation', {
                detail: { url, navigationType, at: performance.now() },
            })
        )
    } catch {
        // Same rule as above: observability is not allowed to break navigation.
    }
}
