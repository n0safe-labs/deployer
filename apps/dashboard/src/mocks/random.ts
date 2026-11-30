/**
 * Deterministic pseudo-random data for the screens whose backend does not exist yet.
 *
 * Same seed, same numbers, on every render and every reload: a preview screen must not
 * flicker or contradict itself between visits. Nothing here touches `Math.random`.
 */

/** mulberry32: a tiny, fast seeded generator. Returns a function that yields [0, 1). */
export function rng(seed: number | string): () => number {
    let state = typeof seed === 'number' ? seed >>> 0 : hash(seed)
    return () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

/** 32-bit FNV-1a of a string: turns a service id into a stable seed. */
export function hash(text: string): number {
    let h = 0x811c9dc5
    for (let index = 0; index < text.length; index += 1) {
        h ^= text.charCodeAt(index)
        h = Math.imul(h, 0x01000193)
    }
    return h >>> 0
}

export function pick<T>(random: () => number, items: readonly T[]): T {
    return items[Math.floor(random() * items.length) % items.length] as T
}

export function between(random: () => number, min: number, max: number): number {
    return min + random() * (max - min)
}

export function int(random: () => number, min: number, max: number): number {
    return Math.floor(between(random, min, max + 1))
}

/**
 * A smooth, slightly noisy series: a slow wave plus jitter, clamped to [min, max].
 * `points` values, oldest first, so it can be drawn left to right as it is.
 */
export function series(
    seed: number | string,
    points: number,
    options: { base: number; swing: number; jitter: number; min?: number; max?: number }
): number[] {
    const random = rng(seed)
    const phase = random() * Math.PI * 2
    const period = between(random, 9, 18)
    const values: number[] = []
    for (let index = 0; index < points; index += 1) {
        const wave = Math.sin(phase + (index / period) * Math.PI * 2) * options.swing
        const noise = (random() - 0.5) * 2 * options.jitter
        const raw = options.base + wave + noise
        values.push(Math.min(options.max ?? Infinity, Math.max(options.min ?? 0, raw)))
    }
    return values
}

/** ISO timestamps going back from `now`, oldest first, `stepMs` apart. */
export function timeline(points: number, stepMs: number, now: number = Date.now()): string[] {
    const stamps: string[] = []
    for (let index = points - 1; index >= 0; index -= 1) {
        stamps.push(new Date(now - index * stepMs).toISOString())
    }
    return stamps
}

const HEX = '0123456789abcdef'

/** A stable hex id (container ids, commit shas, image digests). */
export function hexId(seed: number | string, length = 12): string {
    const random = rng(seed)
    let out = ''
    for (let index = 0; index < length; index += 1) out += HEX[Math.floor(random() * 16)]
    return out
}
