import {getRegisteredModelTools} from './tooling'
import {createToolTurnGuard} from './toolTurnGuard'
import {executeToolRound} from './toolRound'
import {httpErrorFromResponse, streamEventErrorMessage} from './requestErrors'
import {applyToolRound, buildToolImageMessage} from '../../messagePipeline'
import {maxToolRoundsFor, resolveChatLimits, toolGuardLimitsFrom} from '../../chatOptions'

const asToolCallId = (toolCall, index) => toolCall?.id || `tool-call-${index}`

const apiCallStreaming = async (
    messages,
    onUpdateStreamingMessage,
    selectedModel,
    abortSignal,
    additionalHeaders = {},
    callbacks = {}
) => {
    const emitToolEvent = (payload) => {
        if (typeof callbacks.onToolCallEvent === 'function') {
            callbacks.onToolCallEvent(payload)
        }
    }

    // callbacks.limits is resolved by Chat.jsx from the chat options.
    const limits = callbacks.limits || resolveChatLimits()
    const maxToolRounds = maxToolRoundsFor(limits, 'chatCompletions')
    let requestMessages = Array.isArray(messages) ? [...messages] : []
    let finalAssistantResponse = ''
    const toolGuard = createToolTurnGuard(toolGuardLimitsFrom(limits))

    for (let round = 0; round < maxToolRounds; round += 1) {
        const toolCallState = new Map()
        let shouldExecuteTools = false
        let currentRoundResponse = ''
        const tools = getRegisteredModelTools()
        const response = await fetch(selectedModel.endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(selectedModel.apiKey && {'Authorization': `Bearer ${selectedModel.apiKey}`}),
                ...additionalHeaders
            },
            body: JSON.stringify({
                messages: requestMessages,
                stream: true,
                model: selectedModel.name,
                tools,
                tool_choice: 'auto',
            }),
            signal: abortSignal
        })

        if (!response.ok) {
            throw await httpErrorFromResponse(response)
        }

        const handleLine = (line) => {
            if (!line.startsWith('data: ') || line === 'data: [DONE]') return
            let data
            try {
                data = JSON.parse(line.slice(6))
            } catch (e) {
                console.error('Error parsing streaming response:', e)
                return
            }
            // Providers report failures mid-stream as an error chunk; surface
            // it instead of silently ending with an empty reply.
            const streamError = streamEventErrorMessage(data)
            if (streamError) {
                throw new Error(streamError)
            }
            const choice = data.choices?.[0]
            const delta = choice?.delta || {}

            if (Array.isArray(delta.tool_calls)) {
                delta.tool_calls.forEach((toolCall, idx) => {
                    const toolIndex = toolCall?.index ?? idx
                    const previous = toolCallState.get(toolIndex) || {
                        callId: asToolCallId(toolCall, toolIndex),
                        name: '',
                        arguments: '',
                        result: '',
                        error: '',
                        status: 'requesting',
                    }
                    const next = {
                        callId: toolCall?.id || previous.callId,
                        name: toolCall?.function?.name || previous.name,
                        arguments: `${previous.arguments || ''}${toolCall?.function?.arguments || ''}`,
                        result: previous.result || '',
                        error: previous.error || '',
                        status: 'requesting',
                    }
                    toolCallState.set(toolIndex, next)
                    emitToolEvent(next)
                })
            }

            if (choice?.finish_reason === 'tool_calls') {
                shouldExecuteTools = true
                for (const item of toolCallState.values()) {
                    emitToolEvent({...item, status: 'requested'})
                }
            }

            if (delta.content) {
                currentRoundResponse += delta.content
                finalAssistantResponse += delta.content
                onUpdateStreamingMessage(finalAssistantResponse)
            }
        }

        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''

        while (true) {
            const {done, value} = await reader.read()
            if (done) break
            callbacks.onActivity?.()

            // Keep a partial trailing line for the next chunk: a JSON event
            // split across two network chunks used to be dropped.
            buffer += decoder.decode(value, {stream: true})
            let newlineIndex
            while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
                const line = buffer.slice(0, newlineIndex).replace(/\r$/, '')
                buffer = buffer.slice(newlineIndex + 1)
                handleLine(line)
            }
        }
        buffer += decoder.decode()
        if (buffer.trim()) handleLine(buffer.trim())

        if (!shouldExecuteTools || toolCallState.size === 0) {
            return
        }

        const toolCalls = [...toolCallState.values()]
        const results = await executeToolRound(toolCalls, {toolGuard, emitToolEvent, callbacks})
        requestMessages = applyToolRound(requestMessages, {
            toolCalls,
            content: currentRoundResponse,
            results,
            imageMessage: buildToolImageMessage(results),
        }, {
            keepRecentRounds: toolGuard.config.keepRecentRounds,
            onCompacted: toolGuard.markCompacted,
        })
    }

    throw new Error(`Exceeded maximum tool-calling rounds (${maxToolRounds}).`)
}

export {apiCallStreaming}
