import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './app'
import { ThemeProvider } from './components/shell/theme-provider'

import './styles.css'

const root = document.getElementById('root')
if (root === null) throw new Error('The setup root element is missing.')

createRoot(root).render(
    <StrictMode>
        <ThemeProvider>
            <App />
        </ThemeProvider>
    </StrictMode>
)
