import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
    type ReactNode,
} from 'react'

export type Theme = 'light' | 'dark' | 'system'

const STORAGE_KEY = 'deployer.setup.theme'

interface ThemeContextValue {
    theme: Theme
    setTheme: (theme: Theme) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

function readTheme(): Theme {
    try {
        const value = window.localStorage.getItem(STORAGE_KEY)
        return value === 'light' || value === 'dark' || value === 'system'
            ? value
            : 'system'
    } catch {
        return 'system'
    }
}

function resolved(theme: Theme): 'light' | 'dark' {
    if (theme !== 'system') return theme
    return window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
}

function apply(theme: Theme): void {
    document.documentElement.classList.toggle(
        'dark',
        resolved(theme) === 'dark'
    )
    document.documentElement.style.colorScheme = resolved(theme)
}

/**
 * Light, dark or follow the system, without a Next dependency. The resolved
 * theme is applied as a class on the root element, exactly as the shared tokens
 * expect.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
    const [theme, setThemeState] = useState<Theme>(() => readTheme())

    useEffect(() => {
        apply(theme)
    }, [theme])

    useEffect(() => {
        if (theme !== 'system') return
        const query = window.matchMedia('(prefers-color-scheme: dark)')
        const onChange = () => {
            apply('system')
        }
        query.addEventListener('change', onChange)
        return () => {
            query.removeEventListener('change', onChange)
        }
    }, [theme])

    const setTheme = useCallback((next: Theme) => {
        setThemeState(next)
        try {
            window.localStorage.setItem(STORAGE_KEY, next)
        } catch {
            // Private mode: the theme still applies for this page.
        }
    }, [])

    const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme])
    return (
        <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
    )
}

export function useTheme(): ThemeContextValue {
    const value = useContext(ThemeContext)
    if (value === null) {
        throw new Error('useTheme must be used inside ThemeProvider')
    }
    return value
}
