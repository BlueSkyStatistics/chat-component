// Request and tool-loop limits a host can set through the chat's `options`
// (initChatComponent's fifth argument, or updateChatOptions). Each one falls
// back to the default below when it is missing or not a valid number, so a
// host only passes the values it wants to change.
//
// The limits are resolved once per render in Chat.jsx and handed to the
// streaming handler as `callbacks.limits`.

export const DEFAULT_CHAT_LIMITS = Object.freeze({
    // Stop a request when no data has arrived for this long (ms). 0 turns it off.
    requestTimeoutMs: 120000,
    // Tool-calling rounds allowed in one user turn. When unset, each API keeps
    // its own default (see DEFAULT_MAX_TOOL_ROUNDS).
    maxToolRounds: undefined,
    // Longest single tool result (chars) sent to the model; longer ones are cut.
    maxToolResultChars: 16000,
    // Total tool output (chars) one user turn may pull into the context.
    toolTurnBudgetChars: 60000,
    // Tool calls allowed in one user turn.
    maxToolCallsPerTurn: 20,
    // Images (charts) tools may return in one user turn.
    maxToolImagesPerTurn: 4,
    // Tool rounds kept in full; older tool output is replaced by a short note
    // (Chat Completions endpoints only).
    keepRecentToolRounds: 10,
    // Page size (chars) of fetchAttachmentById for text, code and table data.
    attachmentPageChars: 12000,
})

export const DEFAULT_MAX_TOOL_ROUNDS = Object.freeze({
    responses: 20, // OpenAI and Azure (Responses API)
    chatCompletions: 10, // manual / OpenAI-compatible endpoints
})

// Smallest accepted value per key. 0 is allowed only where it has a meaning.
const MINIMUMS = {
    requestTimeoutMs: 0,
    maxToolRounds: 1,
    maxToolResultChars: 1,
    toolTurnBudgetChars: 1,
    maxToolCallsPerTurn: 0,
    maxToolImagesPerTurn: 0,
    keepRecentToolRounds: 1,
    attachmentPageChars: 1,
}

export const CHAT_LIMIT_KEYS = Object.freeze(Object.keys(DEFAULT_CHAT_LIMITS))

const toLimit = (value, min) => {
    if (value === null || value === undefined || value === '') return undefined
    const number = typeof value === 'number' ? value : Number(value)
    if (!Number.isFinite(number)) return undefined
    const whole = Math.floor(number)
    return whole >= min ? whole : undefined
}

// Picks the limit keys out of the chat options and fills in defaults.
export const resolveChatLimits = (options = {}) => {
    const limits = {}
    CHAT_LIMIT_KEYS.forEach((key) => {
        const value = toLimit(options?.[key], MINIMUMS[key])
        limits[key] = value ?? DEFAULT_CHAT_LIMITS[key]
    })
    return Object.freeze(limits)
}

// Rounds allowed for an API ('responses' or 'chatCompletions').
export const maxToolRoundsFor = (limits, api) =>
    limits?.maxToolRounds ?? DEFAULT_MAX_TOOL_ROUNDS[api] ?? DEFAULT_MAX_TOOL_ROUNDS.chatCompletions

// The tool-turn guard's own config names, from the resolved limits.
export const toolGuardLimitsFrom = (limits = DEFAULT_CHAT_LIMITS) => ({
    maxResultChars: limits.maxToolResultChars ?? DEFAULT_CHAT_LIMITS.maxToolResultChars,
    turnBudgetChars: limits.toolTurnBudgetChars ?? DEFAULT_CHAT_LIMITS.toolTurnBudgetChars,
    maxCallsPerTurn: limits.maxToolCallsPerTurn ?? DEFAULT_CHAT_LIMITS.maxToolCallsPerTurn,
    maxImagesPerTurn: limits.maxToolImagesPerTurn ?? DEFAULT_CHAT_LIMITS.maxToolImagesPerTurn,
    keepRecentRounds: limits.keepRecentToolRounds ?? DEFAULT_CHAT_LIMITS.keepRecentToolRounds,
})
