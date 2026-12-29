import {afterEach, describe, expect, it, vi} from 'vitest'

vi.mock('../utils/providers/azureAuth', () => ({
    getAzureAccessToken: vi.fn(async () => 'azure-token'),
}))

import {getAzureAccessToken} from '../utils/providers/azureAuth'
import {
    OPENAI_REALTIME_URL, OPENAI_TRANSCRIPTION_URL, configProblem, createDictationProvider, dictationModes,
    gatewayTranscriptionUrl, providerName, resolveConfig, toRealtimeChunk,
} from './providerTranscription'

const openai = {id: 'c1', provider: 'openai', label: 'Work OpenAI', apiKey: 'sk-test'}
const azure = {id: 'c2', provider: 'azure', label: 'Company Azure', resourceName: 'companyai', clientId: 'x', tenantId: 'y'}
const gateway = {id: 'c3', provider: 'manual', label: 'Team gateway', endpoint: 'https://ai.example.org/v1/chat/completions', apiKey: 'gw'}
const wav = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4])

const okFetch = (text = ' run an ANOVA ') => vi.fn(async () => ({ok: true, status: 200, json: async () => ({text})}))
const formOf = (fetchMock) => Object.fromEntries([...fetchMock.mock.calls[0][1].body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `blob:${v.type}`]))

afterEach(() => vi.clearAllMocks())

describe('dictation providers: configuration', () => {
    it('knows which connections can transcribe, and how', () => {
        expect(dictationModes(openai)).toEqual(['realtime', 'batch'])
        expect(dictationModes(azure)).toEqual(['batch'])
        expect(dictationModes(gateway)).toEqual(['batch'])
        expect(dictationModes({provider: 'other'})).toEqual([])
        expect(providerName(openai)).toBe('OpenAI')
        expect(providerName(azure)).toBe('Azure OpenAI')
        expect(providerName(gateway)).toBe('ai.example.org')
    })

    it('fills in defaults and says what is missing', () => {
        expect(resolveConfig(openai)).toEqual({mode: 'realtime', model: 'gpt-live-transcribe', deployment: ''})
        expect(resolveConfig(openai, {mode: 'batch'})).toEqual({mode: 'batch', model: 'gpt-4o-mini-transcribe', deployment: ''})
        expect(resolveConfig(azure, {mode: 'realtime'}).mode).toBe('batch')
        expect(resolveConfig(gateway).model).toBe('whisper-1')
        expect(configProblem(openai, {})).toBe('')
        expect(configProblem(azure, {})).toMatch(/transcription deployment/)
        expect(configProblem(azure, {deployment: 'stt'})).toBe('')
        expect(configProblem(undefined)).toMatch(/no longer exists/)
        expect(createDictationProvider(azure, {})).toBeNull()
    })

    it('finds a gateway’s transcription address next to its chat address', () => {
        expect(gatewayTranscriptionUrl('https://ai.example.org/v1/chat/completions')).toBe('https://ai.example.org/v1/audio/transcriptions')
        expect(gatewayTranscriptionUrl('http://localhost:11434/v1/responses?x=1')).toBe('http://localhost:11434/v1/audio/transcriptions')
        expect(() => gatewayTranscriptionUrl('https://ai.example.org/custom')).toThrow(/transcription address/)
        expect(() => gatewayTranscriptionUrl('not a url')).toThrow(/valid URL/)
    })
})

describe('dictation providers: after you stop', () => {
    it('sends OpenAI the recording with the model, hint and key', async () => {
        const fetch = okFetch()
        const provider = createDictationProvider(openai, {mode: 'batch', model: 'gpt-4o-transcribe'}, {fetch})
        expect(provider).toMatchObject({id: 'c1', name: 'OpenAI', label: 'Work OpenAI', mode: 'batch', model: 'gpt-4o-transcribe'})
        expect(provider.stream).toBeUndefined()
        expect(await provider.transcribe(wav, {prompt: 'Dataset mtcars.'})).toBe('run an ANOVA')
        const [url, options] = fetch.mock.calls[0]
        expect(url).toBe(OPENAI_TRANSCRIPTION_URL)
        expect(options.method).toBe('POST')
        expect(options.headers).toEqual({Authorization: 'Bearer sk-test'})
        expect(formOf(fetch)).toEqual({file: 'blob:audio/wav', response_format: 'json', language: 'en', prompt: 'Dataset mtcars.', model: 'gpt-4o-transcribe'})
    })

    it('uses the Azure deployment and the work-account sign-in', async () => {
        const fetch = okFetch('hello')
        const provider = createDictationProvider(azure, {deployment: 'stt-deploy'}, {fetch})
        expect(await provider.transcribe(wav)).toBe('hello')
        expect(getAzureAccessToken).toHaveBeenCalled()
        const [url, options] = fetch.mock.calls[0]
        expect(url).toBe('https://companyai.openai.azure.com/openai/v1/audio/transcriptions')
        expect(options.headers).toEqual({Authorization: 'Bearer azure-token'})
        expect(formOf(fetch).model).toBe('stt-deploy')
        expect(formOf(fetch).prompt).toBeUndefined()
    })

    it('sends a gateway its own address and key', async () => {
        const fetch = okFetch('hi')
        await createDictationProvider(gateway, {}, {fetch}).transcribe(wav)
        expect(fetch.mock.calls[0][0]).toBe('https://ai.example.org/v1/audio/transcriptions')
        expect(formOf(fetch).model).toBe('whisper-1')
    })

    it('explains failures in words a user can act on', async () => {
        const reply = (status, body = {}) => vi.fn(async () => ({ok: false, status, json: async () => body}))
        const p = (fetch) => createDictationProvider(openai, {mode: 'batch'}, {fetch}).transcribe(wav)
        await expect(p(reply(401, {error: {message: 'Incorrect API key.'}}))).rejects.toThrow('OpenAI refused the request (check the connection’s key or sign-in). Incorrect API key.')
        await expect(p(reply(404))).rejects.toThrow(/doesn’t offer this transcription model/)
        await expect(p(reply(429))).rejects.toThrow(/limiting requests/)
        await expect(p(reply(500))).rejects.toThrow(/HTTP 500/)
        await expect(p(vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))).rejects.toThrow('Couldn’t reach OpenAI. Check the internet connection.')
    })
})

class FakeSocket {
    static last = null
    constructor(url, protocols) {
        Object.assign(this, {url, protocols, sent: [], readyState: 0, closed: false})
        FakeSocket.last = this
    }
    send(data) { this.sent.push(JSON.parse(data)) }
    close() { this.closed = true; this.readyState = 3 }
    open() { this.readyState = 1; this.onopen?.() }
    serve(event) { this.onmessage?.({data: JSON.stringify(event)}) }
}

describe('dictation providers: real time', () => {
    const start = (handlers = {}) => {
        const provider = createDictationProvider(openai, {}, {WebSocket: FakeSocket})
        const texts = []
        const stream = provider.stream({prompt: 'HINT', onText: (t) => texts.push(t), ...handlers})
        return {provider, stream, texts, socket: FakeSocket.last}
    }

    it('opens a transcription session with the key as a subprotocol', () => {
        const {provider, socket} = start()
        expect(provider.mode).toBe('realtime')
        expect(socket.url).toBe(OPENAI_REALTIME_URL)
        expect(socket.protocols).toEqual(['realtime', 'openai-insecure-api-key.sk-test'])
        socket.open()
        expect(socket.sent[0]).toEqual({
            type: 'session.update',
            session: {
                type: 'transcription',
                audio: {input: {format: {type: 'audio/pcm', rate: 24000}, transcription: {model: 'gpt-live-transcribe', prompt: 'HINT', languages: ['en']}, turn_detection: null}},
            },
        })
    })

    it('streams the audio, shows the words as they come and ends with the final text', async () => {
        const {stream, texts, socket} = start()
        stream.append(new Float32Array(1600).fill(0.1)) // before the session is ready: kept
        socket.open()
        expect(socket.sent.filter((e) => e.type === 'input_audio_buffer.append')).toHaveLength(0)
        socket.serve({type: 'session.updated'})
        stream.append(new Float32Array(1600).fill(0.1))
        const appends = socket.sent.filter((e) => e.type === 'input_audio_buffer.append')
        expect(appends).toHaveLength(2)
        expect(atob(appends[0].audio).length).toBe(2400 * 2) // 100 ms at 24 kHz, 16-bit

        socket.serve({type: 'conversation.item.input_audio_transcription.delta', item_id: 'i1', delta: 'Run a '})
        socket.serve({type: 'conversation.item.input_audio_transcription.delta', item_id: 'i1', delta: 'one-way'})
        expect(texts).toEqual(['Run a', 'Run a one-way'])

        const done = stream.finish()
        expect(socket.sent[socket.sent.length - 1]).toEqual({type: 'input_audio_buffer.commit'})
        stream.append(new Float32Array(160)) // after finishing: ignored
        socket.serve({type: 'conversation.item.input_audio_transcription.completed', item_id: 'i1', transcript: 'Run a one-way ANOVA.'})
        await expect(done).resolves.toBe('Run a one-way ANOVA.')
        expect(socket.closed).toBe(true)
    })

    it('reports a failed session, and nothing said as no text', async () => {
        const errors = []
        let s = start({onError: (e) => errors.push(e.message)})
        s.socket.open()
        s.socket.serve({type: 'error', error: {message: 'Invalid API key'}})
        expect(errors).toEqual(['OpenAI: Invalid API key'])

        s = start()
        s.socket.open()
        s.socket.serve({type: 'session.updated'})
        const done = s.stream.finish()
        s.socket.serve({type: 'error', error: {message: 'Error committing input audio buffer: buffer too small.'}})
        await expect(done).resolves.toBe('')

        s = start()
        s.socket.open()
        s.socket.serve({type: 'session.updated'})
        const failing = s.stream.finish()
        s.socket.serve({type: 'conversation.item.input_audio_transcription.failed', item_id: 'i1', error: {message: 'audio unreadable'}})
        await expect(failing).rejects.toThrow('OpenAI couldn’t turn the recording into text. audio unreadable')
    })

    it('converts 16 kHz samples to 24 kHz PCM16', () => {
        const bytes = atob(toRealtimeChunk(new Float32Array([0, 1, -1, 0.5])))
        expect(bytes.length).toBe(6 * 2)
        const view = new DataView(Uint8Array.from(bytes, (c) => c.charCodeAt(0)).buffer)
        expect(view.getInt16(0, true)).toBe(0)
        // output i is at input i * 2/3: sample 1 is 2/3 of the way from 0 to 1, sample 2 a third of the way from 1 to -1
        expect(view.getInt16(2, true)).toBe(Math.trunc((2 / 3) * 0x7fff))
        expect(view.getInt16(4, true)).toBe(Math.trunc((1 / 3) * 0x7fff))
    })
})
