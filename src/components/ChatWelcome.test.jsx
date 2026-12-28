// @vitest-environment jsdom
import React from 'react'
import {cleanup, render, screen} from '@testing-library/react'
import {afterEach, describe, expect, it} from 'vitest'
import ChatWelcome from './ChatWelcome'

afterEach(cleanup)

describe('ChatWelcome', () => {
    it('draws {send} in the subtitle as the send button', () => {
        const {container} = render(<ChatWelcome subtitle="Type a question and click the {send} arrow button."/>)
        const icon = screen.getByRole('img', {name: 'Send'})
        expect(icon.className).toBe('chat-inline-send')
        expect(container.querySelector('.chat-welcome-subtitle').textContent).toBe('Type a question and click the  arrow button.')
    })

    it('leaves a subtitle without the marker as plain text', () => {
        render(<ChatWelcome subtitle="Ask anything."/>)
        expect(screen.queryByRole('img', {name: 'Send'})).toBeNull()
        expect(screen.getByText('Ask anything.')).toBeTruthy()
    })
})
