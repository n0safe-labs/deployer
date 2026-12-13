/**
 * Save text as a file without any request: a Blob, a temporary link, a click. Nothing leaves the
 * browser.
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

/** The text of a chosen file, read in the browser. Rejects with a sentence a person can read. */
export function readFileText(
    file: File,
    maxBytes = 1_000_000
): Promise<string> {
    return new Promise((resolve, reject) => {
        if (file.size > maxBytes) {
            reject(
                new Error(
                    'This file is larger than 1 MB. Split it and import the parts one at a time.'
                )
            )
            return
        }
        const reader = new FileReader()
        reader.onload = () => {
            resolve(typeof reader.result === 'string' ? reader.result : '')
        }
        reader.onerror = () => {
            reject(new Error('The file could not be read.'))
        }
        reader.readAsText(file)
    })
}
