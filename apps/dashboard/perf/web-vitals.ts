/**
 * Web-vitals collection for the dashboard.
 *
 * The collector is intentionally dependency-free: Next does not ship the `web-vitals`
 * package to the app, and a performance budget is not worth a new runtime dependency.
 * It observes the browser's own PerformanceObserver entry types, keeps the latest value
 * of each Core Web Vital, and hands it to the caller (instrumentation-client writes it to
 * `window.__DEPLOYER_WEB_VITALS__` and optionally beacons it).
 *
 * The pure rating/summary functions are unit-tested in this folder; the observer wiring
 * is exercised by the Playwright perf spec against a real Chromium.
 */

export const WEB_VITALS = ['LCP', 'CLS', 'INP', 'FCP', 'TTFB'] as const
export type WebVitalName = (typeof WEB_VITALS)[number]
export type WebVitalRating = 'good' | 'needs-improvement' | 'poor'

export interface WebVitalSample {
    name: WebVitalName
    value: number
    rating: WebVitalRating
    path: string
    /** `navigate`, `reload`, `back_forward` or `prerender` when the browser exposes it. */
    navigationType: string | null
    at: number
}

export interface WebVitalBudgets {
    LCP: number
    CLS: number
    INP: number
    FCP: number
    TTFB: number
}

/**
 * The Core Web Vitals "good" ceilings, plus the two diagnostics that explain a slow LCP.
 * CI uses the same object (`budgets.json`) so a threshold cannot drift between the app and
 * the gate.
 */
export const DEFAULT_WEB_VITAL_BUDGETS: WebVitalBudgets = {
    LCP: 2500,
    CLS: 0.1,
    INP: 200,
    FCP: 1800,
    TTFB: 800,
}

const THRESHOLDS: Record<WebVitalName, readonly [number, number]> = {
    LCP: [2500, 4000],
    CLS: [0.1, 0.25],
    INP: [200, 500],
    FCP: [1800, 3000],
    TTFB: [800, 1800],
}

/** Google's three-band rating for one metric. */
export function rateVital(name: WebVitalName, value: number): WebVitalRating {
    const [good, poor] = THRESHOLDS[name]
    if (value <= good) return 'good'
    if (value <= poor) return 'needs-improvement'
    return 'poor'
}

export interface VitalSummaryRow {
    path: string
    name: WebVitalName
    /** The worst value observed for this route; a budget must hold for every visit. */
    value: number
    rating: WebVitalRating
    samples: number
}

/** Worst value per route and metric, which is the value a budget is checked against. */
export function summarizeVitals(
    samples: readonly WebVitalSample[]
): VitalSummaryRow[] {
    const worst = new Map<string, VitalSummaryRow>()
    for (const sample of samples) {
        const key = `${sample.path}\u0000${sample.name}`
        const current = worst.get(key)
        if (current === undefined || sample.value > current.value) {
            worst.set(key, {
                path: sample.path,
                name: sample.name,
                value: sample.value,
                rating: rateVital(sample.name, sample.value),
                samples: (current?.samples ?? 0) + 1,
            })
        } else {
            current.samples += 1
        }
    }
    return [...worst.values()].sort(
        (a, b) => a.path.localeCompare(b.path) || a.name.localeCompare(b.name)
    )
}

export interface VitalViolation {
    path: string
    name: WebVitalName
    value: number
    budget: number
    rating: WebVitalRating
}

/** Every route/metric whose worst sample is over its budget. */
export function checkVitalBudgets(
    samples: readonly WebVitalSample[],
    budgets: WebVitalBudgets
): VitalViolation[] {
    return summarizeVitals(samples)
        .filter((row) => row.value > budgets[row.name])
        .map((row) => ({
            path: row.path,
            name: row.name,
            value: row.value,
            budget: budgets[row.name],
            rating: row.rating,
        }))
}

/**
 * Start observing. Returns a disposer for tests and HMR.
 *
 * LCP and CLS are accumulated/finalised the way the web-vitals library does it: LCP keeps
 * the last candidate, CLS sums layout shifts without recent input and reports on hide.
 * Values are emitted as they change so a long-lived console tab and the e2e harness do not
 * have to wait for unload.
 */
export function startWebVitals(
    onSample: (sample: WebVitalSample) => void,
    target?: Window
): () => void {
    const win = target ?? (typeof window === 'undefined' ? undefined : window)
    if (win === undefined || typeof PerformanceObserver === 'undefined') {
        return () => undefined
    }

    const observers: PerformanceObserver[] = []
    const latest = new Map<WebVitalName, number>()
    const navigation = win.performance.getEntriesByType('navigation')[0] as
        PerformanceNavigationTiming | undefined
    const navigationType = navigation?.type ?? null
    const path = win.location.pathname

    function emit(name: WebVitalName, value: number) {
        latest.set(name, value)
        try {
            onSample({
                name,
                value: Math.round(value * 1000) / 1000,
                rating: rateVital(name, value),
                path,
                navigationType,
                at: Date.now(),
            })
        } catch {
            // A reporting sink must never break the page it is observing.
        }
    }

    function observe(
        type: string,
        callback: (entry: PerformanceEntry) => void
    ) {
        try {
            const observer = new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) callback(entry)
            })
            observer.observe({ type, buffered: true })
            observers.push(observer)
        } catch {
            // Older browsers may not support an entry type; the rest still run.
        }
    }

    let cls = 0
    observe('paint', (entry) => {
        if (entry.name === 'first-contentful-paint')
            emit('FCP', entry.startTime)
    })
    observe('largest-contentful-paint', (entry) => {
        emit('LCP', entry.startTime)
    })
    observe('layout-shift', (entry) => {
        const shift = entry as PerformanceEntry & {
            value?: number
            hadRecentInput?: boolean
        }
        if (shift.hadRecentInput === true) return
        cls += shift.value ?? 0
        emit('CLS', cls)
    })
    observe('event', (entry) => {
        emit('INP', entry.duration)
    })
    observe('first-input', (entry) => {
        const timing = entry as PerformanceEntry & {
            processingStart?: number
        }
        emit(
            'INP',
            (timing.processingStart ?? entry.startTime) - entry.startTime
        )
    })

    if (navigation !== undefined) {
        emit('TTFB', navigation.responseStart)
    }

    const flush = () => {
        for (const [name, value] of latest) emit(name, value)
    }
    const onVisibility = () => {
        if (win.document.visibilityState === 'hidden') flush()
    }
    win.addEventListener('visibilitychange', onVisibility)
    win.addEventListener('pagehide', flush)

    return () => {
        for (const observer of observers) observer.disconnect()
        win.removeEventListener('visibilitychange', onVisibility)
        win.removeEventListener('pagehide', flush)
    }
}
