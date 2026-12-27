// @vitest-environment jsdom
import React from 'react'
import {cleanup, render} from '@testing-library/react'
import {afterEach, describe, expect, it, vi} from 'vitest'

const seen = []
vi.mock('./Chat', () => ({default: props => { seen.push(props); return <div data-testid="chat"/> }}))
vi.mock('./storage/modelStorage', () => ({LocalStorageProvider: class LocalStorageProvider {}}))
vi.mock('./utils/streamingHandlers/providerStreaming.js', () => ({providerStreaming: () => 'default handler'}))

const {default: BlueSkyChat} = await import('./BlueSkyChat')
const {LocalStorageProvider} = await import('./storage/modelStorage')
const {providerStreaming} = await import('./utils/streamingHandlers/providerStreaming.js')

afterEach(() => { cleanup(); seen.length = 0 })

describe('BlueSkyChat', () => {
    it('gives Chat the same defaults as initChatComponent', () => {
        render(<BlueSkyChat/>)
        const props = seen.at(-1)
        expect(props.modelStorage).toBeInstanceOf(LocalStorageProvider)
        expect(props.options).toEqual({addModelsAllowed: true})
        expect(props.messageStreamingHandler).toBe(providerStreaming)
    })

    it('passes the host props through and keeps one default storage across renders', () => {
        const conversationStorage = {}
        const {rerender} = render(<BlueSkyChat conversationStorage={conversationStorage} options={{showToolCalls: false}}/>)
        const first = seen.at(-1)
        rerender(<BlueSkyChat conversationStorage={conversationStorage} options={{showToolCalls: true}}/>)
        const second = seen.at(-1)
        expect(second.conversationStorage).toBe(conversationStorage)
        expect(second.options).toEqual({showToolCalls: true})
        expect(second.modelStorage).toBe(first.modelStorage)
    })

    it('uses the host modelStorage when given', () => {
        const modelStorage = {getModels: vi.fn()}
        render(<BlueSkyChat modelStorage={modelStorage}/>)
        expect(seen.at(-1).modelStorage).toBe(modelStorage)
    })
})
