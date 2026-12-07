'use client'

import { Upload } from 'lucide-react'
import { useId, useState, type DragEvent } from 'react'

import { cn } from '../lib/cn'

/**
 * Choose files by clicking or dropping them. It only collects `File`s; uploading is the caller's
 * job. The real `<input type="file">` is in the DOM and keyboard reachable, so Enter/Space opens
 * the picker.
 */
export function FileDrop({
    onFiles,
    accept,
    multiple = false,
    label = 'Choose a file or drop it here',
    hint,
    disabled = false,
    className,
}: {
    onFiles: (files: File[]) => void
    /** e.g. `.pem,.crt` or `image/*`. */
    accept?: string
    multiple?: boolean
    label?: string
    hint?: string
    disabled?: boolean
    className?: string
}) {
    const id = useId()
    const [over, setOver] = useState(false)

    function drop(event: DragEvent<HTMLLabelElement>) {
        event.preventDefault()
        setOver(false)
        if (disabled) return
        const files = Array.from(event.dataTransfer.files)
        if (files.length > 0) onFiles(multiple ? files : files.slice(0, 1))
    }

    return (
        <label
            htmlFor={id}
            onDragOver={(event) => {
                event.preventDefault()
                if (!disabled) setOver(true)
            }}
            onDragLeave={() => {
                setOver(false)
            }}
            onDrop={drop}
            className={cn(
                'border-input bg-card focus-within:outline-ring flex cursor-pointer flex-col items-start gap-1 rounded-lg border border-dashed px-4 py-6 focus-within:outline-2 focus-within:outline-offset-2',
                over && 'border-primary bg-muted',
                disabled && 'cursor-not-allowed opacity-50',
                className
            )}
        >
            <Upload aria-hidden className="text-muted-foreground mb-1 size-5" />
            <span className="font-medium">{label}</span>
            {hint ? (
                <span className="text-muted-foreground text-sm">{hint}</span>
            ) : null}
            <input
                id={id}
                type="file"
                className="sr-only"
                accept={accept}
                multiple={multiple}
                disabled={disabled}
                onChange={(event) => {
                    const files = Array.from(event.target.files ?? [])
                    if (files.length > 0) onFiles(files)
                    event.target.value = ''
                }}
            />
        </label>
    )
}
