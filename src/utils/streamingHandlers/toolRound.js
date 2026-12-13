import {executeRegisteredToolCall} from './tooling'

// Runs one round of tool calls through the tool-turn guard and reports each
// call's progress. Returns [{toolCall, text, images}] in call order, ready for
// the message pipeline (applyToolRound / toResponsesToolInput).
export const executeToolRound = async (toolCalls, {toolGuard, emitToolEvent, callbacks = {}}) => {
    const results = []
    for (const toolCall of toolCalls) {
        emitToolEvent({...toolCall, status: 'running'})
        const execution = toolGuard.check(toolCall) || await executeRegisteredToolCall(toolCall, {
            onStatusChange: (statusEvent) => {
                emitToolEvent({
                    ...toolCall,
                    ...statusEvent,
                })
            },
            conversationId: callbacks.conversationId,
            onAttachments: callbacks.onAttachments,
        })
        const shaped = toolGuard.shape(toolCall, execution)
        emitToolEvent({
            ...toolCall,
            result: shaped.text,
            error: shaped.error,
            status: shaped.failed ? 'failed' : 'succeeded',
        })
        results.push({toolCall, text: shaped.text, images: shaped.images})
    }
    return results
}
