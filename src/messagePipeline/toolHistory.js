// Tool-round stage: what happens to the request messages after each round of
// tool calls in one user turn. The order is set in ./index.js
// (TOOL_ROUND_PIPELINE for Chat Completions, toResponsesToolInput for the
// Responses API).

const COMPACTED_PREFIX = '[Earlier tool output omitted to save context'
const MIN_COMPACT_CHARS = 300

// Marks the user messages that carry tool images, so compaction can find them.
// A symbol key is not serialised by JSON.stringify, so it never reaches a
// request body.
const TOOL_IMAGE_MESSAGE = Symbol('toolImageMessage')

export const isToolImageMessage = (message) => Boolean(message?.[TOOL_IMAGE_MESSAGE])

// Builds the user message that carries the images returned by a round's tool
// calls (entries: [{toolCall, images}]). Tool results must be text, and tool
// messages must directly follow the assistant tool_calls message, so images
// travel in one user message appended after all of them. Returns null when
// the round returned no images.
export const buildToolImageMessage = (entries, {responsesApi = false} = {}) => {
    const parts = []
    entries.forEach(({toolCall, images}) => {
        if (!images || images.length === 0) return
        const label = `Image(s) returned by tool call ${toolCall.name} (${toolCall.callId}).`
        parts.push(responsesApi ? {type: 'input_text', text: label} : {type: 'text', text: label})
        images.forEach((url) => {
            parts.push(responsesApi
                ? {type: 'input_image', image_url: url}
                : {type: 'image_url', image_url: {url}})
        })
    })
    if (parts.length === 0) return null
    return {role: 'user', content: parts, [TOOL_IMAGE_MESSAGE]: true}
}

// The assistant message that records a round's tool calls (Chat Completions).
export const buildAssistantToolCallMessage = (toolCalls, content = '') => ({
    role: 'assistant',
    content: content || '',
    tool_calls: toolCalls.map((toolCall) => ({
        id: toolCall.callId,
        type: 'function',
        function: {
            name: toolCall.name,
            arguments: toolCall.arguments || '{}',
        },
    })),
})

// Appends a finished round: the assistant tool_calls message, one tool message
// per result (context.round.results: [{toolCall, text}]), then the image message.
export const appendToolRound = (messages, {round} = {}) => {
    if (!round) return messages
    const {toolCalls, content, results, imageMessage} = round
    return [
        ...messages,
        buildAssistantToolCallMessage(toolCalls, content),
        ...results.map(({toolCall, text}) => ({
            role: 'tool',
            tool_call_id: toolCall.callId,
            content: text,
        })),
        ...(imageMessage ? [imageMessage] : []),
    ]
}

// Keeps the last context.keepRecentRounds tool rounds in full and replaces the
// bulky tool output of older rounds by a short note, so it is not resent on
// every later round. context.onCompacted(callId) is told about each elided
// result, so the tool-turn guard lets the model call that tool again.
export const compactToolHistory = (messages, {keepRecentRounds, onCompacted} = {}) => {
    if (!Number.isFinite(keepRecentRounds) || keepRecentRounds < 1) return messages
    const roundStarts = []
    messages.forEach((message, index) => {
        if (message?.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
            roundStarts.push(index)
        }
    })
    if (roundStarts.length <= keepRecentRounds) return messages
    const cutoff = roundStarts[roundStarts.length - keepRecentRounds]
    return messages.map((message, index) => {
        if (index >= cutoff) return message
        if (isToolImageMessage(message)) {
            return {role: 'user', content: `${COMPACTED_PREFIX}: image(s)]`}
        }
        if (message?.role === 'tool' && typeof message.content === 'string'
            && !message.content.startsWith(COMPACTED_PREFIX)
            && message.content.length > MIN_COMPACT_CHARS) {
            onCompacted?.(message.tool_call_id)
            return {
                ...message,
                content: `${COMPACTED_PREFIX}, was ${message.content.length} chars. Call the tool again if you still need it.]`,
            }
        }
        return message
    })
}
