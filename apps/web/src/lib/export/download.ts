/** Hand generated text to the browser as a download. No state, no promises. */
export function downloadText(
    text: string,
    filename: string,
    mime = 'text/plain;charset=utf-8'
): void {
    const url = URL.createObjectURL(new Blob([text], { type: mime }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.click()
    URL.revokeObjectURL(url)
}
