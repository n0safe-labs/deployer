/**
 * Shim: the ISO-stamp humanizer now lives in `./format/humanize`. This module
 * keeps the historical `@/lib/humanize` import path and exact export working.
 */
export { humanizeStamps } from './format/humanize'
