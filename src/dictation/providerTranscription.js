import {getAzureAccessToken} from '../utils/providers/azureAuth'
import {getCredentialLabel} from '../utils/modelConfig'

// Dictation through one of the user's AI connections instead of the host's own engine. The host's
// dictation adapter still records the microphone; it hands the audio to the provider object made
// here (see components/DictationButton.jsx, `provider` in start() and settings.test()).
//
//   provider = {
//     id, name, label, mode: 'batch' | 'realtime',
//     transcribe(wav: Uint8Array, {prompt}) -> Promise<string>   16 kHz 16-bit mono WAV, after stopping
//     stream({prompt, onText, onError}) -> {append(Float32Array 16 kHz), finish() -> Promise<string>, cancel()}
//                                        realtime only: words arrive while the user speaks
//   }
//
// Batch: POST <provider>/audio/transcriptions (OpenAI, Azure OpenAI's v1 API with the deployment as the
// model, or an OpenAI-compatible gateway next to its chat URL). Realtime (OpenAI only): a transcription
// session over WebSocket, wss://api.openai.com/v1/realtime?intent=transcription, fed 24 kHz PCM16; the
// browser can't send an Authorization header there, so the key goes as a WebSocket subprotocol.

export const OPENAI_TRANSCRIPTION_URL = 'https://api.openai.com/v1/audio/transcriptions'
export const OPENAI_REALTIME_URL = 'wss://api.openai.com/v1/realtime?intent=transcription'
export const AZURE_SCOPE = 'https://cognitiveservices.azure.com/.default'

// Suggestions for the model field; the user can type another (models change faster than this list).
export const MODEL_SUGGESTIONS = {
    batch: ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe', 'whisper-1'],
    realtime: ['gpt-live-transcribe', 'gpt-transcribe'],
}
export const DEFAULT_MODELS = {batch: 'gpt-4o-mini-transcribe', realtime: 'gpt-live-transcribe'}

const PROVIDER_NAMES = {openai: 'OpenAI', azure: 'Azure OpenAI', manual: 'your gateway'}

// Which modes a connection can use for dictation.
export const dictationModes = (credential) => {
    if (!credential) return []
    if (credential.provider === 'openai') return ['realtime', 'batch']
    if (credential.provider === 'azure' || credential.provider === 'manual') return ['batch']
    return []
}

// The provider's name for the user ("OpenAI"), and the connection's own label.
export const providerName = (credential) => {
    if (credential?.provider === 'manual' && credential.endpoint) {
        try {
            return new URL(credential.endpoint).host
        } catch (error) {
            return PROVIDER_NAMES.manual
        }
    }
    return PROVIDER_NAMES[credential?.provider] || 'your AI provider'
}

export const connectionLabel = (credential) => (credential?.label || '').trim() || getCredentialLabel(credential)

// An OpenAI-compatible gateway's transcription URL, next to its chat URL.
export const gatewayTranscriptionUrl = (endpoint) => {
    let url
    try {
        url = new URL(endpoint)
    } catch (error) {
        throw new Error('The connection’s address isn’t a valid URL.')
    }
    const path = url.pathname.replace(/\/+$/, '')
    const base = path.replace(/\/(chat\/completions|completions|responses)$/, '')
    if (base === path) throw new Error('Can’t work out this gateway’s transcription address from its chat address.')
    url.pathname = `${base}/audio/transcriptions`
    url.search = ''
    return url.toString()
}

// The settings for one connection, with defaults filled in. config: {mode, model, deployment}.
export const resolveConfig = (credential, config = {}) => {
    const modes = dictationModes(credential)
    const mode = modes.includes(config.mode) ? config.mode : modes[0]
    const model = String(config.model || '').trim() || (credential?.provider === 'manual' ? 'whisper-1' : DEFAULT_MODELS[mode] || DEFAULT_MODELS.batch)
    const deployment = String(config.deployment || '').trim()
    return {mode, model, deployment}
}

// What's missing before this connection can transcribe, as a sentence; '' when it's ready.
export const configProblem = (credential, config) => {
    if (!credential) return 'The connection chosen for dictation no longer exists. Choose another in AI model settings › Dictation.'
    if (!dictationModes(credential).length) return 'This connection can’t be used for dictation.'
    if (credential.provider === 'azure' && !resolveConfig(credential, config).deployment) {
        return 'Enter the name of a transcription deployment for this Azure connection in AI model settings › Dictation.'
    }
    return ''
}

const errorFromResponse = async (response, name) => {
    let detail = ''
    try {
        const body = await response.json()
        detail = body?.error?.message || body?.message || ''
    } catch (error) {
        detail = ''
    }
    if (response.status === 401 || response.status === 403) return new Error(`${name} refused the request (check the connection’s key or sign-in).${detail ? ` ${detail}` : ''}`)
    if (response.status === 404) return new Error(`${name} doesn’t offer this transcription model or address.${detail ? ` ${detail}` : ''}`)
    if (response.status === 429) return new Error(`${name} is limiting requests right now. Try again in a moment.`)
    return new Error(`${name} couldn’t turn the recording into text (HTTP ${response.status}).${detail ? ` ${detail}` : ''}`)
}

async function transcribeBatch({credential, config, wav, prompt, fetchImpl, signal}) {
    const name = providerName(credential)
    const form = new FormData()
    form.append('file', new Blob([wav], {type: 'audio/wav'}), 'dictation.wav')
    form.append('response_format', 'json')
    form.append('language', 'en')
    if (prompt) form.append('prompt', prompt)
    let url
    const headers = {}
    if (credential.provider === 'openai') {
        url = OPENAI_TRANSCRIPTION_URL
        form.append('model', config.model)
        if (credential.apiKey) headers.Authorization = `Bearer ${credential.apiKey}`
    } else if (credential.provider === 'azure') {
        const token = await getAzureAccessToken(credential, credential.chatScopes, [AZURE_SCOPE])
        url = `https://${credential.resourceName}.openai.azure.com/openai/v1/audio/transcriptions`
        form.append('model', config.deployment)
        headers.Authorization = `Bearer ${token}`
    } else {
        url = gatewayTranscriptionUrl(credential.endpoint)
        form.append('model', config.model)
        if (credential.apiKey) headers.Authorization = `Bearer ${credential.apiKey}`
    }
    let response
    try {
        response = await fetchImpl(url, {method: 'POST', headers, body: form, signal})
    } catch (error) {
        if (error?.name === 'AbortError') throw Object.assign(new Error('Dictation cancelled.'), {cancelled: true})
        throw new Error(`Couldn’t reach ${name}. Check the internet connection.`)
    }
    if (!response.ok) throw await errorFromResponse(response, name)
    const body = await response.json().catch(() => ({}))
    return String(body?.text || '').trim()
}

// 16 kHz float samples to 24 kHz PCM16, base64: what the realtime session takes.
export const toRealtimeChunk = (samples16k) => {
    const out = new Int16Array(Math.floor(samples16k.length * 3 / 2))
    for (let i = 0; i < out.length; i++) {
        const x = i * 2 / 3
        const j = Math.floor(x)
        const a = samples16k[j] || 0
        const b = samples16k[j + 1] === undefined ? a : samples16k[j + 1]
        const s = Math.max(-1, Math.min(1, a + (b - a) * (x - j)))
        out[i] = s < 0 ? s * 0x8000 : s * 0x7fff
    }
    const bytes = new Uint8Array(out.buffer)
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
    }
    return btoa(binary)
}

// A realtime transcription session. Audio is buffered until the session is configured.
function streamRealtime({credential, config, prompt, onText, onError, WebSocketImpl}) {
    const name = providerName(credential)
    const socket = new WebSocketImpl(OPENAI_REALTIME_URL, ['realtime', `openai-insecure-api-key.${credential.apiKey || ''}`])
    const pending = []
    let ready = false
    let closed = false
    let finishing = null // {resolve, reject}
    // Text per speech item, in the order the items were committed.
    const items = new Map()
    const order = []
    const textNow = () => order.map((id) => items.get(id)?.text || '').map((t) => t.trim()).filter(Boolean).join(' ')
    const itemFor = (id) => {
        if (!items.has(id)) {
            items.set(id, {text: '', done: false})
            order.push(id)
        }
        return items.get(id)
    }
    const send = (event) => {
        if (socket.readyState === 1) socket.send(JSON.stringify(event))
    }
    const fail = (error) => {
        if (closed) return
        closed = true
        try { socket.close() } catch (e) { /* closed already */ }
        if (finishing) finishing.reject(error)
        else onError?.(error)
    }
    const maybeDone = () => {
        if (!finishing) return
        const allDone = order.length > 0 && order.every((id) => items.get(id).done)
        if (allDone || committedEmpty) {
            closed = true
            try { socket.close() } catch (e) { /* closed already */ }
            finishing.resolve(textNow())
        }
    }
    let committedEmpty = false

    socket.onopen = () => {
        const transcription = {model: config.model}
        if (prompt) transcription.prompt = prompt
        transcription.languages = ['en']
        send({
            type: 'session.update',
            session: {type: 'transcription', audio: {input: {format: {type: 'audio/pcm', rate: 24000}, transcription, turn_detection: null}}},
        })
    }
    socket.onmessage = (message) => {
        let event
        try {
            event = JSON.parse(message.data)
        } catch (error) {
            return
        }
        switch (event.type) {
            case 'session.updated':
                ready = true
                pending.splice(0).forEach((chunk) => send({type: 'input_audio_buffer.append', audio: chunk}))
                if (finishing) send({type: 'input_audio_buffer.commit'})
                break
            case 'conversation.item.input_audio_transcription.delta': {
                const item = itemFor(event.item_id)
                item.text += event.delta || ''
                if (!closed) onText?.(textNow())
                break
            }
            case 'conversation.item.input_audio_transcription.completed': {
                const item = itemFor(event.item_id)
                item.text = event.transcript || item.text
                item.done = true
                if (!closed && !finishing) onText?.(textNow())
                maybeDone()
                break
            }
            case 'conversation.item.input_audio_transcription.failed':
                fail(new Error(`${name} couldn’t turn the recording into text.${event.error?.message ? ` ${event.error.message}` : ''}`))
                break
            case 'error':
                // Committing an empty buffer: nothing was said.
                if (finishing && /buffer.*(empty|too small)/i.test(event.error?.message || '')) {
                    committedEmpty = true
                    maybeDone()
                    break
                }
                fail(new Error(`${name}: ${event.error?.message || 'the live transcription failed.'}`))
                break
            default:
                break
        }
    }
    socket.onerror = () => fail(new Error(`Couldn’t connect to ${name} for live transcription. Check the internet connection and the connection’s key.`))
    socket.onclose = (event) => {
        if (closed) return
        if (finishing && order.length && order.every((id) => items.get(id).done)) {
            closed = true
            finishing.resolve(textNow())
            return
        }
        fail(new Error(`${name} closed the live transcription${event?.reason ? `: ${event.reason}` : '.'}`))
    }

    return {
        append(samples16k) {
            if (closed || finishing || !samples16k?.length) return
            const chunk = toRealtimeChunk(samples16k)
            if (ready) send({type: 'input_audio_buffer.append', audio: chunk})
            else pending.push(chunk)
        },
        finish() {
            if (closed) return Promise.resolve(textNow())
            return new Promise((resolve, reject) => {
                finishing = {resolve, reject}
                if (ready) send({type: 'input_audio_buffer.commit'})
                // A session that never answers: give up rather than wait for ever.
                setTimeout(() => fail(new Error(`${name} took too long to finish the transcription.`)), 30000)
            })
        },
        cancel() {
            closed = true
            try { socket.close() } catch (e) { /* closed already */ }
        },
    }
}

/**
 * The provider object for one connection, or null when it can't be used.
 * deps: fetch and WebSocket can be replaced in tests.
 */
export function createDictationProvider(credential, config = {}, {fetch: fetchImpl, WebSocket: WebSocketImpl} = {}) {
    if (!credential || configProblem(credential, config)) return null
    const resolved = resolveConfig(credential, config)
    const doFetch = fetchImpl || ((...args) => globalThis.fetch(...args))
    const Socket = WebSocketImpl || globalThis.WebSocket
    const provider = {
        id: credential.id,
        name: providerName(credential),
        label: connectionLabel(credential),
        mode: resolved.mode,
        model: resolved.mode === 'batch' && credential.provider === 'azure' ? resolved.deployment : resolved.model,
        transcribe: (wav, {prompt, signal} = {}) => transcribeBatch({credential, config: resolved, wav, prompt, fetchImpl: doFetch, signal}),
    }
    if (resolved.mode === 'realtime') {
        provider.stream = ({prompt, onText, onError} = {}) => streamRealtime({credential, config: resolved, prompt, onText, onError, WebSocketImpl: Socket})
    }
    return provider
}
