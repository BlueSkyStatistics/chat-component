import {describe, expect, it} from 'vitest'
import {DEFAULT_CHAT_LIMITS, maxToolRoundsFor, resolveChatLimits, toolGuardLimitsFrom} from './chatOptions'

describe('resolveChatLimits', () => {
    it('defaults every limit', () => {
        expect(resolveChatLimits(undefined)).toEqual({...DEFAULT_CHAT_LIMITS})
    })

    it('takes valid values, numeric strings included, and ignores the rest', () => {
        const limits = resolveChatLimits({
            requestTimeoutMs: 0,
            maxToolRounds: '5',
            maxToolResultChars: -1,
            keepRecentToolRounds: 0,
            attachmentPageChars: 'lots',
            showToolCalls: false,
        })
        expect(limits.requestTimeoutMs).toBe(0)
        expect(limits.maxToolRounds).toBe(5)
        expect(limits.maxToolResultChars).toBe(DEFAULT_CHAT_LIMITS.maxToolResultChars)
        expect(limits.keepRecentToolRounds).toBe(DEFAULT_CHAT_LIMITS.keepRecentToolRounds)
        expect(limits.attachmentPageChars).toBe(DEFAULT_CHAT_LIMITS.attachmentPageChars)
        expect(limits).not.toHaveProperty('showToolCalls')
    })

    it('keeps the per-API round defaults unless maxToolRounds is set', () => {
        expect(maxToolRoundsFor(resolveChatLimits({}), 'responses')).toBe(20)
        expect(maxToolRoundsFor(resolveChatLimits({}), 'chatCompletions')).toBe(10)
        expect(maxToolRoundsFor(resolveChatLimits({maxToolRounds: 4}), 'responses')).toBe(4)
    })

    it('maps to the tool guard config', () => {
        expect(toolGuardLimitsFrom(resolveChatLimits({maxToolCallsPerTurn: 3}))).toEqual({
            maxResultChars: 16000, turnBudgetChars: 60000, maxCallsPerTurn: 3, maxImagesPerTurn: 4, keepRecentRounds: 10,
        })
    })
})
