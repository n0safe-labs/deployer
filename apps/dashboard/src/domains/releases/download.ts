/**
 * Save text as a file without any request: a Blob, a temporary link, a click.
 *
 * The CSV itself was built by the server; this only hands the browser the bytes it
 * answered, under the filename the answer named.
 */
export function downloadText(
    fileName: string,
    mime: string,
    text: string
): void {
    const blob = new Blob([text], { type: mime })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = fileName
    link.rel = 'noopener'
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => {
        URL.revokeObjectURL(url)
    }, 1000)
}
