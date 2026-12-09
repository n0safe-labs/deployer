import type { CSSProperties, ReactNode } from 'react'

const INK = '#12100e'
const PAPER = '#f7f2ea'
const ACCENT = '#e06b3c'
const MUTED = '#a8a099'

/**
 * The shared social card: ink panel, orange rule, the product name and one line of
 * context. No external image or font is read, so a build without network access still
 * produces the same card.
 */
export function OgCard({
    eyebrow,
    title,
    detail,
}: {
    eyebrow: string
    title: string
    detail: ReactNode
}) {
    const style: CSSProperties = {
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        background: INK,
        color: PAPER,
        padding: '72px 80px',
    }
    return (
        <div style={style}>
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '18px',
                    fontSize: 26,
                    letterSpacing: '0.14em',
                    textTransform: 'uppercase',
                    color: MUTED,
                }}
            >
                <div
                    style={{
                        width: 56,
                        height: 6,
                        borderRadius: 3,
                        background: ACCENT,
                    }}
                />
                {eyebrow}
            </div>
            <div
                style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '22px',
                    maxWidth: 940,
                }}
            >
                <div
                    style={{
                        display: 'flex',
                        fontSize: 78,
                        lineHeight: 1.04,
                        fontWeight: 700,
                        letterSpacing: '-0.02em',
                    }}
                >
                    {title}
                </div>
                <div
                    style={{
                        display: 'flex',
                        fontSize: 30,
                        lineHeight: 1.35,
                        color: MUTED,
                    }}
                >
                    {detail}
                </div>
            </div>
            <div
                style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'flex-end',
                    fontSize: 24,
                    color: MUTED,
                }}
            >
                <div style={{ display: 'flex', color: PAPER }}>Deployer</div>
                <div style={{ display: 'flex' }}>
                    Self-hosted deployment platform
                </div>
            </div>
        </div>
    )
}
