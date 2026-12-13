import {describe, expect, it} from 'vitest'
import {
    REQUEST_PIPELINE,
    TOOL_ROUND_PIPELINE,
    applyToolRound,
    buildRequestMessages,
    buildToolImageMessage,
    toResponsesInput,
    toResponsesToolInput,
} from './index'

const chart = {id: 'c1', type: 'chart', data: 'data:image/png;base64,AAAA', metadata: {title: 'Plot'}}
const code = {id: 'k1', type: 'code', data: 'print(1)', metadata: {language: 'r', title: 'Code'}}

describe('request stage', () => {
    it('runs its transforms in the documented order', () => {
        expect(REQUEST_PIPELINE.map((step) => step.name))
            .toEqual(['selectSendable', 'formatAttachments', 'prependSystemMessage'])
        expect(TOOL_ROUND_PIPELINE.map((step) => step.name))
            .toEqual(['appendToolRound', 'compactToolHistory'])
    })

    it('drops errors and traces, compacts old attachments, inlines current ones, adds the system message', () => {
        const messages = [
            {id: 1, role: 'user', content: 'first', attachments: [code]},
            {id: 2, role: 'assistant', content: 'ok'},
            {id: 3, role: 'error', content: 'boom'},
            {id: 4, role: 'assistant', isToolCallTrace: true, content: ''},
            {id: 5, role: 'user', content: 'now', attachments: [chart]},
        ]
        const out = buildRequestMessages(messages, {systemParts: ['host', '  ', 'guidance']})
        expect(out.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user'])
        expect(out[0].content).toBe('host\n\nguidance')
        expect(out[1].content).toContain('id=k1, type=code, title=Code, language=r')
        expect(out[1].content).not.toContain('print(1)')
        expect(out[3].content).toEqual([
            {type: 'text', text: 'now'},
            {type: 'image_url', image_url: {url: chart.data}},
        ])
        expect(out[3]).not.toHaveProperty('id')
    })

    it('leaves out an empty system message', () => {
        const out = buildRequestMessages([{role: 'user', content: 'hi'}], {systemParts: ['', null]})
        expect(out).toEqual([{role: 'user', content: 'hi'}])
    })
})

describe('tool-round stage', () => {
    const toolCall = (id) => ({callId: id, name: 'fetchAttachmentById', arguments: '{}'})
    const round = (id, text, images = []) => {
        const results = [{toolCall: toolCall(id), text, images}]
        return {toolCalls: [toolCall(id)], content: '', results, imageMessage: buildToolImageMessage(results)}
    }

    it('appends the round and keeps only the recent rounds in full', () => {
        const compacted = []
        let messages = [{role: 'user', content: 'q'}]
        messages = applyToolRound(messages, round('a', 'A'.repeat(1000), ['data:image/png;base64,AA']), {keepRecentRounds: 1, onCompacted: (id) => compacted.push(id)})
        expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'user'])
        messages = applyToolRound(messages, round('b', 'B'.repeat(1000)), {keepRecentRounds: 1, onCompacted: (id) => compacted.push(id)})
        expect(messages[2].content).toMatch(/omitted to save context, was 1000 chars/)
        expect(messages[3].content).toMatch(/image\(s\)/)
        expect(messages[5].content).toBe('B'.repeat(1000))
        expect(compacted).toEqual(['a'])
    })

    it('never serialises the image-message marker', () => {
        const message = buildToolImageMessage([{toolCall: toolCall('a'), images: ['data:image/png;base64,AA']}])
        expect(JSON.parse(JSON.stringify(message))).toEqual({
            role: 'user',
            content: [
                {type: 'text', text: 'Image(s) returned by tool call fetchAttachmentById (a).'},
                {type: 'image_url', image_url: {url: 'data:image/png;base64,AA'}},
            ],
        })
    })
})

describe('responses wire stage', () => {
    it('re-encodes content parts', () => {
        expect(toResponsesInput([
            {role: 'tool', content: 'x'},
            {role: 'user', content: [{type: 'text', text: 'hi'}, {type: 'image_url', image_url: {url: 'u'}}]},
        ])).toEqual([
            {role: 'user', content: 'x'},
            {role: 'user', content: [{type: 'input_text', text: 'hi'}, {type: 'input_image', image_url: 'u'}]},
        ])
    })

    it('sends only the round outputs, then images', () => {
        const results = [{toolCall: {callId: 'a', name: 't'}, text: '{}', images: ['u']}]
        const input = toResponsesToolInput({results, imageMessage: buildToolImageMessage(results, {responsesApi: true})})
        expect(input[0]).toEqual({type: 'function_call_output', call_id: 'a', output: '{}'})
        expect(input[1].content[1]).toEqual({type: 'input_image', image_url: 'u'})
    })
})
