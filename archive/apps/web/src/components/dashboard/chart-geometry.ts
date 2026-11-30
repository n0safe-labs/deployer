/**
 * Chart geometry that is NOT the chart library.
 *
 * `MARKER_AXIS_WIDTH` is the Y axis the plot reserves, and the run lane beside it
 * has to start at the same offset. It lives here rather than in `chart-frame.tsx`
 * so a caller can align to the plot without importing the chart (and `recharts`
 * with it) into its own chunk — the analytics card loads `ChartFrame` with
 * `next/dynamic` and reads this constant eagerly.
 */
export const MARKER_AXIS_WIDTH = 40
