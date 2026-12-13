// Wire stage for the Responses API (OpenAI and Azure providers): re-encodes
// Chat Completions style messages as Responses API input items.

const normalizeRole = (role) => {
    if (['system', 'user', 'assistant', 'developer'].includes(role)) return role
    return 'user'
}

const normalizeContentPart = (part) => {
    if (!part) return null
    if (part.type === 'text') {
        return {type: 'input_text', text: part.text || ''}
    }
    if (part.type === 'image_url') {
        return {
            type: 'input_image',
            image_url: typeof part.image_url === 'string'
                ? part.image_url
                : part.image_url?.url || '',
        }
    }
    return null
}

// First request of a turn: the prepared messages as input items.
export const toResponsesInput = (messages) => {
    return (Array.isArray(messages) ? messages : []).map((message) => {
        const role = normalizeRole(message?.role)
        if (typeof message?.content === 'string') {
            return {role, content: message.content}
        }
        if (Array.isArray(message?.content)) {
            const parts = message.content.map(normalizeContentPart).filter(Boolean)
            return {role, content: parts.length > 0 ? parts : [{type: 'input_text', text: ''}]}
        }
        return {role, content: String(message?.content || '')}
    })
}

// Follow-up request after a tool round. The server keeps the history
// (previous_response_id), so the input is only this round's tool outputs
// (results: [{toolCall, text}]) followed by the image message, if any.
export const toResponsesToolInput = ({results, imageMessage}) => {
    const outputs = results.map(({toolCall, text}) => ({
        type: 'function_call_output',
        call_id: toolCall.callId,
        output: text,
    }))
    if (imageMessage && outputs.length > 0) outputs.push(imageMessage)
    return outputs
}
