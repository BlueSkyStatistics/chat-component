// Request stage: turns the chat's own messages into the messages of the first
// request of a user turn. Each transform is (messages, context) => messages.
// The order is set in ./index.js (REQUEST_PIPELINE).

import {formatAttachment} from '../attachmentFormatters'

export const SENDABLE_ROLES = ['user', 'assistant', 'system', 'tool']

// Drops what the model must not see: error items, tool-call trace items (they
// are only for display) and any role the APIs do not accept.
export const selectSendable = (messages) =>
    messages.filter((message) => SENDABLE_ROLES.includes(message?.role) && !message.isToolCallTrace)

// Writes a message's attachments into its content and drops chat-only fields
// (id, showRaw, attachments...).
//
// With includeInlineAttachments false, attachments are compacted to a list of
// references the model can fetch with fetchAttachmentById, so earlier
// attachments are not resent in full on every turn. With it true (the message
// being sent now), text attachments are inlined through their templates and
// charts become image parts.
export const formatMessage = (message, {includeInlineAttachments = true} = {}) => {
    const attachments = Array.isArray(message.attachments) ? message.attachments : []

    if (!includeInlineAttachments && attachments.length > 0) {
        const refs = attachments.map((attachment) => {
            const id = attachment?.id || 'unknown-id'
            const type = attachment?.type || 'attachment'
            const title = attachment?.metadata?.title || type
            const language = attachment?.metadata?.language ? `, language=${attachment.metadata.language}` : ''
            return `- id=${id}, type=${type}, title=${title}${language}`
        })
        return {
            role: message.role,
            content: [
                message.content || '',
                '',
                'Attachment references (call fetchAttachmentById with id to fetch full content):',
                ...refs,
            ].join('\n').trim(),
        }
    }

    if (attachments.length === 0) {
        return {role: message.role, content: message.content}
    }

    const hasCharts = attachments.some((attachment) => attachment.type === 'chart')
    if (!hasCharts) {
        // Plain string content when there are no images, for older endpoints.
        const formattedAttachments = attachments.map(formatAttachment).filter(Boolean)
        return {
            role: message.role,
            content: [message.content, ...formattedAttachments].join('\n\n'),
        }
    }

    // Vision format: a content array of text and image_url parts.
    const contentArray = []
    if ((message.content || '').trim()) {
        contentArray.push({type: 'text', text: message.content})
    }
    attachments.forEach((attachment) => {
        if (attachment.type === 'chart') {
            contentArray.push({type: 'image_url', image_url: {url: attachment.data}})
            return
        }
        const formatted = formatAttachment(attachment)
        if (formatted) contentArray.push({type: 'text', text: formatted})
    })
    return {role: message.role, content: contentArray}
}

// Inlines the attachments of context.currentMessage (the message being sent)
// and compacts every other message's attachments to references.
export const formatAttachments = (messages, {currentMessage} = {}) =>
    messages.map((message) => formatMessage(message, {includeInlineAttachments: message === currentMessage}))

// Puts the system message first: the parts of context.systemParts that are not
// blank, joined by a blank line (host system template, Tier 1 guidance...).
export const prependSystemMessage = (messages, {systemParts = []} = {}) => {
    const systemMessage = systemParts
        .filter((part) => typeof part === 'string' && part.trim())
        .join('\n\n')
    return systemMessage ? [{role: 'system', content: systemMessage}, ...messages] : messages
}
