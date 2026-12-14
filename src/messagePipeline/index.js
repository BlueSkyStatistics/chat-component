// The message pipeline: every change made to the conversation's messages on
// their way into a request body happens through this module, in the order
// listed here.
//
// A transform is a pure function (messages, context) => messages. A pipeline
// is an ordered list of named transforms run with one shared context.
//
//   1. Request stage, once per user turn (Chat.jsx -> buildRequestMessages)
//        selectSendable        drop errors, tool-call traces, unknown roles
//        formatAttachments     inline the current message's attachments
//                              (tables as compact text, utils/tableData.js),
//                              compact older ones to fetchable references
//        prependSystemMessage  host system template + Tier 1 guidance
//
//   2. Tool-round stage, after each round of tool calls in a turn
//      Chat Completions (fetchApiRequest.js -> applyToolRound):
//        appendToolRound       assistant tool_calls + tool results + images
//        compactToolHistory    elide tool output older than keepRecentToolRounds
//      Responses API (providerStreaming.js -> toResponsesToolInput):
//        only this round's outputs + images (the server keeps the history)
//
//   3. Wire stage, provider-specific encoding
//        toResponsesInput      Chat Completions messages -> Responses input
//
// Tool results themselves are shaped before they reach stage 2 (size caps,
// per-turn budget, images pulled out) by the tool-turn guard in
// utils/streamingHandlers/toolTurnGuard.js, which owns the per-turn counters.
// Fetched attachments are paged by utils/attachmentPaging.js.

import {formatAttachments, prependSystemMessage, selectSendable} from './requestTransforms'
import {appendToolRound, compactToolHistory} from './toolHistory'

export const runPipeline = (pipeline, messages, context = {}) =>
    pipeline.reduce((current, {transform}) => transform(current, context), messages)

export const REQUEST_PIPELINE = Object.freeze([
    {name: 'selectSendable', transform: selectSendable},
    {name: 'formatAttachments', transform: formatAttachments},
    {name: 'prependSystemMessage', transform: prependSystemMessage},
])

export const TOOL_ROUND_PIPELINE = Object.freeze([
    {name: 'appendToolRound', transform: appendToolRound},
    {name: 'compactToolHistory', transform: compactToolHistory},
])

// Messages of the first request of a turn. `messages` is the conversation
// including the message being sent, which must be the last one.
export const buildRequestMessages = (messages, {systemParts = []} = {}) => {
    const currentMessage = messages[messages.length - 1]
    return runPipeline(REQUEST_PIPELINE, messages, {currentMessage, systemParts})
}

// Chat Completions messages for the next round, after a tool round.
// round: {toolCalls, content, results: [{toolCall, text}], imageMessage}
export const applyToolRound = (messages, round, {keepRecentRounds, onCompacted} = {}) =>
    runPipeline(TOOL_ROUND_PIPELINE, messages, {round, keepRecentRounds, onCompacted})

export {formatMessage, formatAttachments, prependSystemMessage, selectSendable} from './requestTransforms'
export {
    appendToolRound,
    buildAssistantToolCallMessage,
    buildToolImageMessage,
    compactToolHistory,
    isToolImageMessage,
} from './toolHistory'
export {toResponsesInput, toResponsesToolInput} from './responsesInput'
