/**
 * Server sentences sometimes carry a raw ISO timestamp ("last: 2026-11-22T02:17:01.922Z"). People read
 * "22 Nov, 02:17", so every such stamp in a sentence is replaced with the viewer's local, short form.
 * Anything that does not parse is left exactly as it came.
 */
const ISO_STAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g

export function humanizeStamps(text: string): string {
    return text.replace(ISO_STAMP, (stamp) => {
        const date = new Date(stamp)
        if (Number.isNaN(date.getTime())) return stamp
        return date.toLocaleString(undefined, {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
        })
    })
}
