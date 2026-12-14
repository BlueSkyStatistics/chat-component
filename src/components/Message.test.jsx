// @vitest-environment jsdom
import React from 'react'
import {act, cleanup, render} from '@testing-library/react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import Message from './Message'

// Content taken from a real conversation that crashed the chat: list items
// that mix inline code with TeX math. KaTeX auto-render replaces the text
// nodes next to the <code> elements, which React still owns.
const CONTENT = [
    'Groups:',
    '',
    '- `carb = 1`: \\(n=7\\)',
    '- `carb = 2`: \\(n=10\\)',
    '- `carb = 6` and `8`: \\(n=1\\)',
    '',
    'Reliability \\(R=0.0121\\), or approximately **1.2%**',
].join('\n')

const baseMessage = {id: 1, role: 'assistant', content: CONTENT, showRaw: false, showAttachments: false}

const renderMessage = (message, onCopy = () => {}) => (
    <Message
        message={message}
        onCopy={onCopy}
        onDelete={() => {}}
        onToggleView={() => {}}
        onToggleAttachments={() => {}}
        getIconForType={() => 'file'}
    />
)

const runKatexPass = () => act(() => {
    vi.advanceTimersByTime(500)
})

beforeEach(() => {
    vi.useFakeTimers()
})

afterEach(() => {
    cleanup()
    vi.useRealTimers()
})

describe('Message with KaTeX math', () => {
    it('renders the math with KaTeX', () => {
        const {container} = render(renderMessage(baseMessage))
        runKatexPass()
        expect(container.querySelectorAll('.katex').length).toBe(4)
        expect(container.querySelectorAll('code').length).toBe(4)
    })

    it('survives a re-render after KaTeX changed the DOM', () => {
        const {container, rerender} = render(renderMessage(baseMessage))
        runKatexPass()
        // The parent re-renders with new callbacks (as Chat does when a
        // dialog closes): this used to remount the inline-code components
        // and throw "Failed to execute 'insertBefore' on 'Node'".
        expect(() => rerender(renderMessage({...baseMessage}, () => {}))).not.toThrow()
        runKatexPass()
        expect(container.querySelectorAll('code').length).toBe(4)
        expect(container.querySelectorAll('.katex').length).toBe(4)
    })

    it('survives a content change after KaTeX changed the DOM', () => {
        const {container, rerender} = render(renderMessage(baseMessage))
        runKatexPass()
        const content = CONTENT.replace('\\(n=7\\)', '\\(n=8\\)') + '\n- `carb = 4`: \\(n=10\\)'
        expect(() => rerender(renderMessage({...baseMessage, content}))).not.toThrow()
        runKatexPass()
        expect(container.querySelectorAll('code').length).toBe(5)
        expect(container.querySelectorAll('.katex').length).toBe(5)
        expect(container.textContent).toContain('n=8')
        expect(container.textContent).not.toContain('n=7')
    })
})
