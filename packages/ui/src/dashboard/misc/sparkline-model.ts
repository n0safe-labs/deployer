export interface SparklineGeometry {
    /** SVG path for the line, or `null` when there is nothing to draw. */
    line: string | null
    /** SVG path closing the line down to the baseline, for an area fill. */
    area: string | null
    /** The last point, for the end marker. */
    last: { x: number; y: number } | null
}

const round = (n: number): number => Math.round(n * 100) / 100

/**
 * Turns numbers into SVG geometry. Non-finite values are dropped. One point draws a flat line;
 * a constant series draws a flat line in the middle rather than dividing by zero.
 * `pad` keeps the stroke from being clipped at the edges.
 */
export function sparklineGeometry(
    values: readonly number[],
    width: number,
    height: number,
    pad = 2
): SparklineGeometry {
    const points = values.filter((v) => Number.isFinite(v))
    if (points.length === 0) return { line: null, area: null, last: null }

    const min = Math.min(...points)
    const max = Math.max(...points)
    const span = max - min
    const innerW = Math.max(0, width - pad * 2)
    const innerH = Math.max(0, height - pad * 2)
    const stepX = points.length > 1 ? innerW / (points.length - 1) : 0

    const coords = points.map((value, index) => ({
        x: round(pad + (points.length > 1 ? index * stepX : innerW / 2)),
        y: round(
            span === 0
                ? height / 2
                : pad + innerH - ((value - min) / span) * innerH
        ),
    }))

    const single = coords.length === 1
    const drawn = single
        ? [
              { x: round(pad), y: coords[0]?.y ?? height / 2 },
              { x: round(width - pad), y: coords[0]?.y ?? height / 2 },
          ]
        : coords

    const line = drawn
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${String(p.x)} ${String(p.y)}`)
        .join(' ')
    const first = drawn[0]
    const end = drawn[drawn.length - 1]
    const area =
        first && end
            ? `${line} L${String(end.x)} ${String(height - pad)} L${String(first.x)} ${String(height - pad)} Z`
            : null

    return { line, area, last: coords[coords.length - 1] ?? null }
}
