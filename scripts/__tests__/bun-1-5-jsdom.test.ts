// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'

describe('Bun 1.5 jsdom environment', () => {
    it('creates and queries DOM nodes', () => {
        const root = document.createElement('div')
        root.id = 'root'
        const button = document.createElement('button')
        button.textContent = 'Click me'
        root.append(button)
        document.body.append(root)

        expect(document.querySelector('#root button')?.textContent).toBe(
            'Click me'
        )
        expect(button.ownerDocument).toBe(document)
        expect(window.document).toBe(document)
    })
})
