// Keeps tool-calling loops from overflowing the model's context window.
//
// - Image attachments (charts are base64 data URLs) cannot be truncated, and
//   sending them as JSON text is far more expensive than sending them as an
//   image. They are pulled out of the tool result and handed back as image
//   parts for a follow-up user message.
// - Remaining text results are capped, and a per-turn budget limits the total
//   amount of tool output (and number of calls) that one user turn can pull in.
//
// The guard only shapes tool results and keeps the per-turn counters. How the
// results are put into request messages (image message, history compaction)
// is in src/messagePipeline. Limits come from the chat options; see
// src/chatOptions.js.

import {toolGuardLimitsFrom} from '../../chatOptions'

// Defaults, in the guard's own config names.
export const TOOL_LIMITS = Object.freeze(toolGuardLimitsFrom())

const IMAGE_PLACEHOLDER = '[image omitted from text; attached as an image in the following message]'

const isImageDataUrl = (value) => typeof value === 'string' && /^data:image\//i.test(value)

const stableKey = (toolCall) => {
    const raw = toolCall?.arguments
    let args = raw
    if (typeof raw === 'string') {
        try {
            args = JSON.parse(raw)
        } catch {
            args = raw
        }
    }
    const normalized = args && typeof args === 'object'
        ? JSON.stringify(Object.keys(args).sort().map((key) => [key, args[key]]))
        : String(args ?? '')
    return `${toolCall?.name || ''}:${normalized}`
}

const extractImages = (payload) => {
    const data = payload?.attachment?.data
    if (!isImageDataUrl(data)) return {payload, images: []}
    return {
        payload: {...payload, attachment: {...payload.attachment, data: IMAGE_PLACEHOLDER}},
        images: [data],
    }
}

export const createToolTurnGuard = (limits = {}) => {
    const config = {...TOOL_LIMITS, ...limits}
    const seen = new Map() // key -> callId of the successful call
    const compacted = new Set() // callIds whose output was elided from history
    let calls = 0
    let usedChars = 0
    let usedImages = 0

    // Returns a failed execution result when the call must not run, else null.
    const check = (toolCall) => {
        calls += 1
        if (calls > config.maxCallsPerTurn) {
            return {
                ok: false,
                error: `Tool call limit reached for this turn (${config.maxCallsPerTurn}). Answer with the information already retrieved, or ask the user to narrow the request.`,
            }
        }
        const priorCallId = seen.get(stableKey(toolCall))
        if (priorCallId && !compacted.has(priorCallId)) {
            return {
                ok: false,
                error: 'This exact tool call was already made in this turn and its result is earlier in the conversation. Reuse it instead of calling again.',
            }
        }
        return null
    }

    // Turns a raw execution into {text, images, failed, error} that is safe to send.
    const shape = (toolCall, execution) => {
        if (execution?.ok === false) {
            const error = execution.error || 'Tool call failed.'
            return {text: JSON.stringify({ok: false, error}), images: [], failed: true, error}
        }

        const extracted = extractImages(execution)
        let payload = extracted.payload
        let images = extracted.images
        let imageNote = ''
        if (images.length > 0 && usedImages + images.length > config.maxImagesPerTurn) {
            images = []
            imageNote = `Image omitted: at most ${config.maxImagesPerTurn} images can be fetched per turn.`
            payload = {...payload, attachment: {...payload.attachment, data: imageNote}}
        }

        let text = JSON.stringify(payload)
        if (text.length > config.maxResultChars) {
            const totalChars = text.length
            text = JSON.stringify({
                ok: true,
                truncated: true,
                totalChars,
                note: 'Tool output exceeded the size limit and was cut. Request a narrower slice if the tool supports it.',
                content: text.slice(0, config.maxResultChars),
            })
        }

        if (usedChars + text.length > config.turnBudgetChars) {
            const error = 'Tool output budget for this turn is exhausted. Do not call more tools; answer using the information already retrieved, or ask the user to narrow the request.'
            return {text: JSON.stringify({ok: false, error}), images: [], failed: true, error}
        }

        usedChars += text.length
        usedImages += images.length
        seen.set(stableKey(toolCall), toolCall.callId)
        return {text, images, failed: false, error: ''}
    }

    // Called by the message pipeline when a result's output is elided from
    // the history: the model may then make the same call again.
    const markCompacted = (callId) => {
        compacted.add(callId)
    }

    return {check, shape, markCompacted, config}
}
