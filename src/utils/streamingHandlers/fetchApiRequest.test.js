import {afterEach, describe, expect, it, vi} from 'vitest'
import {apiCallStreaming} from './fetchApiRequest'
import {HttpError} from './requestErrors'
import {resolveChatLimits} from '../../chatOptions'

vi.mock('./tooling', () => ({
    executeRegisteredToolCall: vi.fn(async () => ({ok: true, value: 'x'.repeat(400)})),
    getRegisteredModelTools: vi.fn(() => []),
}))

const streamOf = (chunks) => new ReadableStream({
    start(controller) {
        const encoder = new TextEncoder()
        chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)))
        controller.close()
    },
})

const model = {endpoint: 'https://example.test/v1/chat/completions', name: 'm'}

describe('apiCallStreaming', () => {
    afterEach(() => vi.unstubAllGlobals())

    it('joins an event split across two chunks and reports activity', async () => {
        const event = 'data: ' + JSON.stringify({choices: [{delta: {content: 'hello'}}]}) + '\n'
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(streamOf([event.slice(0, 20), event.slice(20), 'data: [DONE]\n']))))
        const onUpdate = vi.fn()
        const onActivity = vi.fn()
        await apiCallStreaming([], onUpdate, model, undefined, {}, {onActivity})
        expect(onUpdate).toHaveBeenLastCalledWith('hello')
        expect(onActivity).toHaveBeenCalled()
    })

    it('throws on an error event in the stream', async () => {
        const event = 'data: ' + JSON.stringify({error: {message: 'model overloaded'}}) + '\n'
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(streamOf([event]))))
        await expect(apiCallStreaming([], vi.fn(), model)).rejects.toThrow('model overloaded')
    })

    it('throws an HttpError with the provider message', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({error: {message: 'quota'}}), {status: 429})))
        const error = await apiCallStreaming([], vi.fn(), model).catch((e) => e)
        expect(error).toBeInstanceOf(HttpError)
        expect(error.status).toBe(429)
        expect(error.detail).toBe('quota')
    })

    const toolCallResponse = (id) => new Response(streamOf([
        'data: ' + JSON.stringify({choices: [{delta: {tool_calls: [{index: 0, id, function: {name: 'lookup', arguments: `{"n":"${id}"}`}}]}}]}) + '\n',
        'data: ' + JSON.stringify({choices: [{delta: {}, finish_reason: 'tool_calls'}]}) + '\n',
    ]))

    it('stops after options.maxToolRounds rounds', async () => {
        let n = 0
        const fetchMock = vi.fn(async () => toolCallResponse(`c${n++}`))
        vi.stubGlobal('fetch', fetchMock)
        const limits = resolveChatLimits({maxToolRounds: 3})
        await expect(apiCallStreaming([], vi.fn(), model, undefined, {}, {limits}))
            .rejects.toThrow('Exceeded maximum tool-calling rounds (3).')
        expect(fetchMock).toHaveBeenCalledTimes(3)
    })

    it('sends tool rounds through the message pipeline, compacting old rounds', async () => {
        let n = 0
        const bodies = []
        vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
            bodies.push(JSON.parse(init.body))
            return toolCallResponse(`c${n++}`)
        }))
        const limits = resolveChatLimits({maxToolRounds: 3, keepRecentToolRounds: 1})
        await apiCallStreaming([{role: 'user', content: 'hi'}], vi.fn(), model, undefined, {}, {limits}).catch(() => {})
        const last = bodies[2].messages
        expect(last.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'tool'])
        expect(last[2].content).toMatch(/omitted to save context/)
        expect(last[4].content).not.toMatch(/omitted/)
    })
})
