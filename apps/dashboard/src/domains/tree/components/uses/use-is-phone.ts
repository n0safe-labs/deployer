'use client'

import { useEffect, useState } from 'react'

const QUERY = '(max-width: 639px)'

/** True at phone width. False until the browser answers, so the first paint matches the server. */
export function useIsPhone(): boolean {
    const [phone, setPhone] = useState(false)
    useEffect(() => {
        const media = window.matchMedia(QUERY)
        const update = () => {
            setPhone(media.matches)
        }
        update()
        media.addEventListener('change', update)
        return () => {
            media.removeEventListener('change', update)
        }
    }, [])
    return phone
}
