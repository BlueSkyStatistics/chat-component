import {useState, useEffect, useRef, useCallback, useLayoutEffect, useMemo} from 'react'
import {getSystemMessage} from './attachmentFormatters'
import {buildRequestMessages} from './messagePipeline'
import {resolveChatLimits} from './chatOptions'
import 'katex/dist/katex.min.css'
import './Chat.css'
import Settings from './Settings'
import Conversations from './Conversations'
import Message from './components/Message'
import ToolCallGroup from './components/ToolCallGroup'
import PendingAttachments from './components/PendingAttachments'
import GuidancePicker from './components/GuidancePicker'
import QuickPromptsMenu from './components/QuickPromptsMenu'
import ChatWelcome from './components/ChatWelcome'
import ConversationTab from './components/ConversationTab'
import DictationButton, {DictationStatus, useDictation} from './components/DictationButton'
import {deriveConversationTitle, makeConversationId} from './utils/conversationIO'
import {
    getRuntimeModel,
    getSelectedModelId,
    makeLegacyModelId,
    migrateModelConfiguration,
} from './utils/modelConfig'
import {paginateAttachmentResult} from './utils/attachmentPaging'
import {executeRegisteredToolCall, getRegisteredModelTools, registerModelTool} from './utils/streamingHandlers/tooling'
import {
    EmptyResponseError,
    createIdleTimeout,
    describeRequestError,
} from './utils/streamingHandlers/requestErrors'

const makeModelId = (model) => model?.id || makeLegacyModelId(model);

const DEFAULT_TITLE = 'New Conversation'
const AUTOSAVE_DEBOUNCE_MS = 500
const PIN_BOTTOM_THRESHOLD_PX = 80
// Composer texts a host can replace through options (inputPlaceholder,
// disclaimer; an empty disclaimer hides the line).
export const DEFAULT_INPUT_PLACEHOLDER = 'Ask anything…'
export const DEFAULT_DISCLAIMER = 'AI can make mistakes. Check important results.'
// The message box grows with its text up to this many lines, then scrolls.
const COMPOSER_MAX_LINES = 6

// Array.from splits on code points so an emoji is never cut in half.
const truncateTitle = (title, maxChars) => {
    const chars = Array.from(title)
    return chars.length > maxChars ? `${chars.slice(0, maxChars).join('')}...` : title
}

// The empty assistant message added on send (so there is something to stream
// into) and any stopped/failed stream leave a contentless bubble behind. Those
// are not rendered; a "Thinking..." indicator stands in while streaming.
const isEmptyAssistantMessage = (message) =>
    message?.role === 'assistant'
    && !message.isToolCallTrace
    && !message.content
    && !(message.attachments && message.attachments.length)

// Collapses runs of consecutive tool call traces into one render item so a
// turn's tool calls show as a single message. Hidden empty assistant
// placeholders don't break a run. Messages themselves stay one per call.
// With showToolCalls off, traces are left out of the render entirely; they
// stay in state, so turning the option back on shows them again.
const groupMessagesForRender = (messages, {showToolCalls = true} = {}) => {
    const items = []
    let group = null
    messages.forEach((message) => {
        if (message?.isToolCallTrace) {
            if (!showToolCalls) return
            if (!group) {
                group = {type: 'toolGroup', key: `tools-${message.id}`, messages: []}
                items.push(group)
            }
            group.messages.push(message)
            return
        }
        if (isEmptyAssistantMessage(message)) return
        group = null
        items.push({type: 'message', key: message.id, message})
    })
    return items
}

const makeGreetingMessage = () => ({
    content: 'Hi, how can I help you?',
    role: 'assistant',
    id: Date.now(),
    showRaw: false,
    showAttachments: false,
})

// A conversation is considered "worth persisting" only once the user has
// actually contributed something. Otherwise we'd spam storage with empty
// greeting-only placeholders on every page load.
const hasUserActivity = (messages) =>
    Array.isArray(messages) && messages.some((m) => m && m.role === 'user')


const makeToolTraceMessage = (event) => ({
    id: `tool-${event.callId || Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    role: 'assistant',
    content: '',
    showRaw: false,
    showAttachments: false,
    attachments: [],
    isToolCallTrace: true,
    toolCall: {
        callId: event.callId || null,
        name: event.name || 'Function call',
        arguments: event.arguments || '',
        result: event.result || '',
        error: event.error || '',
        status: event.status || 'requested',
    },
})

// Edits the user's own prompts of one guidance tier (never the managed ones) and saves the list.
// The host storage still refuses the save when its organization doesn't allow custom prompts.
async function saveCustomPromptList(storage, library, what, change) {
    if (!storage) throw new Error(`${what} are not supported here.`)
    const existingCustom = library.prompts.filter((prompt) => !prompt.managed)
    await storage.saveCustomPrompts(change(existingCustom))
}

const withoutId = (ids, id) => {
    if (!ids.has(id)) return ids
    const next = new Set(ids)
    next.delete(id)
    return next
}

function Chat({modelStorage, conversationStorage, onConversationError, options, messageStreamingHandler, tier1PromptStorage,
    tier2PromptStorage}) {
    // Lazy init so we don't allocate a fresh greeting object + `Date.now()` id
    // on every render (useState ignores subsequent values anyway).
    const [messages, setMessages] = useState(() => [makeGreetingMessage()])
    const [inputValue, setInputValue] = useState('')
    const [showSettings, setShowSettings] = useState(false)
    const [showConversations, setShowConversations] = useState(false)
    const [models, setModels] = useState([])
    const [credentials, setCredentials] = useState([])
    const [selectedModel, setSelectedModel] = useState(null)
    const [modelNotice, setModelNotice] = useState('')
    const [isStreaming, setIsStreaming] = useState(false)
    const [pendingAttachments, setPendingAttachments] = useState([])
    const [isPinnedToBottom, setIsPinnedToBottom] = useState(true)
    const [expandedAttachments, setExpandedAttachments] = useState(new Set())
    const [showAttachmentBar, setShowAttachmentBar] = useState(false)
    const [activeConversationId, setActiveConversationId] = useState(null)
    const [conversationMeta, setConversationMeta] = useState({
        title: DEFAULT_TITLE,
        createdAt: null,
    })

    // Tier 1 = conversation-level guidance ("playbooks"). The selection is
    // persisted as part of the conversation itself (see the autosave effect
    // and loadConversation below) so it survives switching away and back.
    // Tier 2 = message-level quick prompts, staged like pendingAttachments
    // and cleared after every send -- never persisted.
    const [tier1Library, setTier1Library] = useState({allowCustom: false, prompts: []})
    const [tier2Library, setTier2Library] = useState({allowCustom: true, prompts: []})
    const [tier1SelectedIds, setTier1SelectedIds] = useState(() => new Set())
    const [tier2SelectedIds, setTier2SelectedIds] = useState(() => new Set())
    const [showGuidancePicker, setShowGuidancePicker] = useState(false)
    const tier1LibraryRef = useRef(tier1Library)
    // Request and tool-loop limits from options (requestTimeoutMs,
    // maxToolRounds, ...), with defaults filled in. See chatOptions.js.
    const limits = useMemo(() => resolveChatLimits(options), [options])
    const [inputFocused, setInputFocused] = useState(false)
    // Dictation: only when the host passes a speech-to-text adapter
    // (options.dictation, see components/DictationButton.jsx).
    const inputValueRef = useRef(inputValue)
    inputValueRef.current = inputValue
    const dictation = useDictation(options?.dictation, {
        getText: () => inputValueRef.current,
        setText: setInputValue,
        onError: (message) => setModelNotice(`Dictation stopped: ${message}`),
        // Dictation can go to one of these connections (AI model settings › Dictation).
        credentials,
    })

    useEffect(() => {
        tier1LibraryRef.current = tier1Library
    }, [tier1Library])
    const tier2LibraryRef = useRef(tier2Library)
    useEffect(() => {
        tier2LibraryRef.current = tier2Library
    }, [tier2Library])
    // Guards the one-time "apply org defaultSelected playbooks" effect below
    // so it never fires again once a real selection (fresh default, or a
    // restored conversation's own) is in place.
    const tier1DefaultsAppliedRef = useRef(false)

    const abortControllerRef = useRef(null)
    const chatMessagesRef = useRef(null)
    const inputRef = useRef(null)
    const autosaveTimerRef = useRef(null)
    const conversationHydratedRef = useRef(false)
    const isPinnedToBottomRef = useRef(true)
    const programmaticScrollRef = useRef(false)
    const programmaticScrollResetRef = useRef(null)

    const setPinnedToBottom = useCallback((next) => {
        isPinnedToBottomRef.current = next
        setIsPinnedToBottom(next)
    }, [])

    const scheduleProgrammaticScrollReset = useCallback(() => {
        if (programmaticScrollResetRef.current !== null) {
            cancelAnimationFrame(programmaticScrollResetRef.current)
        }
        programmaticScrollResetRef.current = requestAnimationFrame(() => {
            programmaticScrollRef.current = false
            programmaticScrollResetRef.current = null
        })
    }, [])

    const scrollToBottom = useCallback((behavior = 'auto') => {
        const container = chatMessagesRef.current
        if (!container) return
        programmaticScrollRef.current = true
        container.scrollTo({top: container.scrollHeight, behavior})
        scheduleProgrammaticScrollReset()
    }, [scheduleProgrammaticScrollReset])

    const syncPinnedStateWithScrollPosition = useCallback(() => {
        const container = chatMessagesRef.current
        if (!container) return
        const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight
        setPinnedToBottom(distanceFromBottom <= PIN_BOTTOM_THRESHOLD_PX)
    }, [setPinnedToBottom])

    const storageProviderRef = useRef(modelStorage);
    // When no conversationStorage is provided the whole conversation manager
    // (listing, restore, rename, delete, export/import, autosave) is disabled
    // and the eraser button falls back to "just clear messages".
    const conversationStorageRef = useRef(conversationStorage || null);
    const hasConversationStorage = !!conversationStorage;
    // Keep the ref in sync with prop swaps so a host app can change provider
    // without remounting the component.
    useEffect(() => {
        conversationStorageRef.current = conversationStorage || null
    }, [conversationStorage])

    // Optional -- when a host app doesn't pass a tier's storage provider that
    // tier is simply unavailable (its button/section renders nothing), same
    // spirit as omitting conversationStorage.
    const tier1StorageRef = useRef(tier1PromptStorage || null);
    const tier2StorageRef = useRef(tier2PromptStorage || null);
    const hasTier1Storage = !!tier1PromptStorage;
    const hasTier2Storage = !!tier2PromptStorage;
    useEffect(() => {
        tier1StorageRef.current = tier1PromptStorage || null
    }, [tier1PromptStorage])
    useEffect(() => {
        tier2StorageRef.current = tier2PromptStorage || null
    }, [tier2PromptStorage])

    // Callback ref for storage errors so host apps can surface them in their
    // own UI. Updated via effect to avoid stale closures inside long-lived
    // callbacks (hydration / autosave).
    const onConversationErrorRef = useRef(onConversationError)
    useEffect(() => {
        onConversationErrorRef.current = onConversationError
    }, [onConversationError])
    const reportStorageError = useCallback((err) => {
        console.error(err)
        try {
            onConversationErrorRef.current?.(err)
        } catch (cbErr) {
            console.error('onConversationError callback threw:', cbErr)
        }
    }, [])

    // When set, skip exactly one run of the autosave effect. Used after
    // hydration / restore so merely opening a conversation does not bump its
    // updatedAt timestamp with identical content.
    const skipNextAutosaveRef = useRef(false)

    // Mirror of conversationMeta used inside the autosave callback so that
    // renaming a conversation does NOT retrigger the autosave (the rename
    // path already persists the new title explicitly).
    const conversationMetaRef = useRef({title: DEFAULT_TITLE, createdAt: null})

    // Mirror of messages, kept in sync via effect. Lets async callbacks
    // (notably hydration) check the latest value without re-running whenever
    // messages change.
    const messagesRef = useRef(messages)
    useEffect(() => {
        messagesRef.current = messages
    }, [messages])

    const findAttachmentInMessages = useCallback((attachmentId) => {
        const id = attachmentId === undefined || attachmentId === null ? '' : String(attachmentId)
        if (!id) return null

        const normalizedMessages = Array.isArray(messagesRef.current) ? messagesRef.current : []
        for (let i = normalizedMessages.length - 1; i >= 0; i -= 1) {
            const message = normalizedMessages[i]
            const attachments = Array.isArray(message?.attachments) ? message.attachments : []
            for (const attachment of attachments) {
                if (String(attachment?.id) === id) {
                    return {
                        attachment,
                        messageId: message.id,
                        messageRole: message.role || 'unknown',
                    }
                }
            }
        }
        return null
    }, [])

    const fetchAttachmentById = useCallback((attachmentId) => {
        const id = attachmentId === undefined || attachmentId === null ? '' : String(attachmentId)
        if (!id) {
            return {
                ok: false,
                error: 'attachmentId is required',
            }
        }
        const pending = (Array.isArray(pendingAttachments) ? pendingAttachments : [])
            .find((item) => String(item?.id) === id)
        if (pending) {
            return {
                ok: true,
                id,
                source: 'pending',
                attachment: pending,
            }
        }
        const found = findAttachmentInMessages(id)
        if (!found) {
            return {
                ok: false,
                error: `Attachment not found: ${id}`,
            }
        }
        return {
            ok: true,
            id,
            source: 'message',
            messageId: found.messageId,
            messageRole: found.messageRole,
            attachment: found.attachment,
        }
    }, [findAttachmentInMessages, pendingAttachments])

    const upsertToolCallTrace = useCallback((event) => {
        if (!event) return
        const callId = event.callId || event.call_id || event.id || `anon-${Date.now()}`
        setMessages((prev) => {
            const index = prev.findIndex((msg) => msg.isToolCallTrace && msg.toolCall?.callId === callId)
            if (index === -1) {
                const trace = makeToolTraceMessage({...event, callId})
                // Insert before the (streaming) assistant response so the
                // tool call card renders above the reply it contributed to.
                let insertAt = prev.length
                for (let i = prev.length - 1; i >= 0; i -= 1) {
                    if (prev[i]?.role === 'assistant' && !prev[i].isToolCallTrace) {
                        insertAt = i
                        break
                    }
                }
                const next = [...prev]
                next.splice(insertAt, 0, trace)
                return next
            }
            const next = [...prev]
            const current = next[index]
            next[index] = {
                ...current,
                toolCall: {
                    ...current.toolCall,
                    callId,
                    name: event.name ?? current.toolCall?.name,
                    arguments: event.arguments ?? current.toolCall?.arguments,
                    result: event.result ?? current.toolCall?.result,
                    error: event.error ?? current.toolCall?.error,
                    status: event.status ?? current.toolCall?.status,
                }
            }
            return next
        })
    }, [])

    // Adds tool-supplied attachments to an existing user message, as if the user attached
    // them manually. Skips ids already present anywhere in the conversation.
    const attachToMessage = useCallback((messageId, incoming) => {
        if (!Array.isArray(incoming) || incoming.length === 0) return
        const normalized = incoming.map((element) => ({
            id: element.id !== undefined ? element.id : Date.now() + Math.random(),
            type: element.type,
            data: element.data,
            metadata: element.metadata || {},
            output: element.output || null,
            initialMessage: element.initialMessage,
        }))
        // Keep the ref current synchronously so a fetchAttachmentById in the same
        // tool round can already resolve the new ids.
        const apply = (prev) => {
            const known = new Set(prev.flatMap((m) => (Array.isArray(m.attachments) ? m.attachments : []).map((a) => String(a.id))))
            const fresh = normalized.filter((a) => !known.has(String(a.id)))
            if (fresh.length === 0) return prev
            return prev.map((m) => m.id === messageId
                ? {...m, attachments: [...(Array.isArray(m.attachments) ? m.attachments : []), ...fresh]}
                : m)
        }
        messagesRef.current = apply(messagesRef.current || [])
        setMessages(apply)
    }, [])

    const refreshModels = useCallback(async () => {
        const provider = storageProviderRef.current
        const [savedModels, savedModelId, savedCredentials] = await Promise.all([
            provider.getModels(),
            provider.getSelectedModel(),
            typeof provider.getCredentials === 'function' ? provider.getCredentials() : [],
        ])
        const migrated = migrateModelConfiguration(savedModels, savedCredentials)

        if (migrated.changed) {
            await provider.saveModels(migrated.models)
            if (typeof provider.saveCredentials === 'function') {
                await provider.saveCredentials(migrated.credentials)
            }
        }

        setModels(migrated.models)
        setCredentials(migrated.credentials)
        const selectedId = getSelectedModelId(migrated.models, savedModelId)
        const next = migrated.models.find((model) => model.id === selectedId) || null
        // The saved model is gone (removed, or no longer offered by the organization): the first
        // model took its place, so say which.
        const savedStillOffered = !savedModelId || migrated.models.some((model) =>
            model.id === savedModelId || makeLegacyModelId(model) === savedModelId
        )
        if (!savedStillOffered && next) {
            setModelNotice(`Your previous model is no longer available. Switched to ${next.name}.`)
        }
        setSelectedModel(next)
        await provider.saveSelectedModel(selectedId)
    }, []);

    // Save selected model when it changes
    useEffect(() => {
        if (selectedModel) {
            storageProviderRef.current.saveSelectedModel(makeModelId(selectedModel));
        }
    }, [selectedModel]);

    // Load saved models and restore selected model
    useEffect(() => {
        refreshModels();
    }, [refreshModels])

    const refreshTier1Library = useCallback(async () => {
        const storage = tier1StorageRef.current
        if (!storage) return
        const library = await storage.getPrompts()
        setTier1Library({
            allowCustom: !!library?.allowCustom,
            prompts: Array.isArray(library?.prompts) ? library.prompts : [],
        })
    }, [])

    const refreshTier2Library = useCallback(async () => {
        const storage = tier2StorageRef.current
        if (!storage) return
        const library = await storage.getPrompts()
        setTier2Library({
            allowCustom: !!library?.allowCustom,
            prompts: Array.isArray(library?.prompts) ? library.prompts : [],
        })
    }, [])

    useEffect(() => {
        refreshTier1Library()
    }, [refreshTier1Library])

    useEffect(() => {
        refreshTier2Library()
    }, [refreshTier2Library])

    // One-time: once the Tier 1 library loads, seed the selection with the
    // org's defaultSelected playbooks -- but only for a genuinely fresh
    // conversation. If conversation hydration has already restored (or is
    // about to restore) its own saved selection, activeConversationId will be
    // set and this bails out instead of clobbering it.
    useEffect(() => {
        if (tier1DefaultsAppliedRef.current) return
        if (tier1Library.prompts.length === 0) return
        if (activeConversationId) return
        if (hasUserActivity(messages)) return
        setTier1SelectedIds(new Set(
            tier1Library.prompts.filter((prompt) => prompt.defaultSelected).map((prompt) => prompt.id)
        ))
        tier1DefaultsAppliedRef.current = true
    }, [tier1Library, activeConversationId, messages])

    // Listen for output elements from Electron
    useEffect(() => {
        const handleOutput = (element) => {
            // Use element.id if provided, otherwise generate one
            const itemId = element.id !== undefined ? element.id : Date.now() + Math.random();
            
            // Check if this ID already exists in pending attachments
            setPendingAttachments(prev => {
                // If element has an id and it already exists, don't add it again
                if (element.id !== undefined && prev.some(a => a.id === element.id)) {
                    console.log(`Attachment with id "${element.id}" already exists, skipping.`);
                    return prev;
                }
                
                const attachment = {
                    id: itemId,
                    type: element.type, // 'code', 'chart', 'table'
                    data: element.data,
                    metadata: element.metadata || {},
                    output: element.output || null, // { id, title }
                    initialMessage: element.initialMessage,
                }
                
                // console.log('Chat component received:', {
                //     'element.id': element.id,
                //     'element.output': element.output,
                //     'attachment.output': attachment.output,
                //     'attachment.output?.id': attachment.output?.id,
                //     'attachment.output?.title': attachment.output?.title
                // });
                
                const newAttachments = [...prev, attachment];
                
                // Set default message if first attachment and input is empty
                if (attachment.initialMessage && prev.length === 0 && !inputValue.trim()) {
                    setInputValue(attachment.initialMessage);
                    setTimeout(() => inputRef.current?.focus(), 0);
                }
                
                return newAttachments;
            })
        };

        // For development/testing in browser environment
        if (import.meta.env.DEV && !window.electronApi) {
            window.electronApi = {
                sendOutputToChat: handleOutput
            };
        }

        const outputHandler = (e) => handleOutput(e.detail);
        window.addEventListener('outputElement', outputHandler);

        return () => {
            window.removeEventListener('outputElement', outputHandler);
        };
    }, [])

    useEffect(() => {
        if (typeof window === 'undefined') return
        const existingApi = window.electronApi || {chat: {}}
        window.electronApi.chat = {
            ...existingApi.chat || {},
            getRegisteredModelTools,
            executeRegisteredToolCall
        }
    }, [getRegisteredModelTools, executeRegisteredToolCall])

    useEffect(() => {
        const unregister = registerModelTool({
            name: 'fetchAttachmentById',
            description: 'Fetch the content of a chat attachment by attachment id. Large text, code and table ' +
                'attachments are returned in pages: if the result has hasMore=true, call again with offset=nextOffset ' +
                'only if you really need the rest. Charts are returned as an image and cannot be paged.',
            parameters: {
                type: 'object',
                properties: {
                    attachmentId: {
                        type: 'string',
                        description: 'The attachment id from the attachment reference list.',
                    },
                    offset: {
                        type: 'integer',
                        minimum: 0,
                        description: 'Character offset to start from (text/code/table only). Default 0.',
                    },
                    limit: {
                        type: 'integer',
                        minimum: 1,
                        description: `Max characters to return (text/code/table only). Default and maximum ${limits.attachmentPageChars}.`,
                    },
                },
                required: ['attachmentId'],
                additionalProperties: false,
            },
            execute: async ({arguments: toolArguments, updateStatus}) => {
                updateStatus('running', {result: 'Looking up attachment...'});
                const {attachmentId, offset, limit} = toolArguments
                return paginateAttachmentResult(fetchAttachmentById(attachmentId), {offset, limit}, {pageChars: limits.attachmentPageChars})
            },
        })
        return () => unregister()
    }, [fetchAttachmentById, limits.attachmentPageChars])


    const copyToClipboard = async (text) => {
        try {
            await navigator.clipboard.writeText(text)
        } catch (err) {
            console.error('Failed to copy text: ', err)
        }
    }

    const deleteMessage = (messageId) => {
        setMessages(messages.filter(msg => msg.id !== messageId))
    }

    const deleteMessages = (messageIds) => {
        const ids = new Set(messageIds)
        setMessages(messages.filter(msg => !ids.has(msg.id)))
    }

    // Cancel any in-flight streaming without mutating the message list.
    // Used when switching/clearing a conversation so the old assistant response
    // does not continue populating the freshly-loaded one.
    const abortActiveStream = useCallback(() => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort()
            abortControllerRef.current = null
        }
        setIsStreaming(false)
    }, [])

    // Load messages from a stored conversation into the UI.
    // The autosave effect is suppressed for exactly one run after this so that
    // merely opening a conversation does not bump its updatedAt timestamp.
    const loadConversation = useCallback(async (id) => {
        if (!id) return
        const storage = conversationStorageRef.current
        if (!storage) return
        abortActiveStream()
        let full
        try {
            full = await storage.getConversation(id)
        } catch (err) {
            reportStorageError(err)
            return
        }
        if (!full) {
            // Stale pointer in storage; forget it so we start fresh next time.
            try {
                await storage.setActiveConversationId(null)
            } catch (err) {
                reportStorageError(err)
            }
            return
        }
        skipNextAutosaveRef.current = true
        setMessages(Array.isArray(full.messages) ? full.messages : [])
        setPendingAttachments([])
        setTier2SelectedIds(new Set())
        setTier1SelectedIds(new Set(Array.isArray(full.tier1PromptIds) ? full.tier1PromptIds : []))
        tier1DefaultsAppliedRef.current = true
        setActiveConversationId(full.id)
        setConversationMeta({
            title: full.title || DEFAULT_TITLE,
            createdAt: full.createdAt || null,
        })
        try {
            await storage.setActiveConversationId(full.id)
        } catch (err) {
            reportStorageError(err)
        }
        setPinnedToBottom(true)
    }, [abortActiveStream, reportStorageError, setPinnedToBottom])

    // Reset the UI to a brand-new, unsaved conversation (greeting only).
    // When a storage provider is configured the previously-active conversation
    // remains in storage untouched; otherwise this is just a local "clear".
    // Autosave is naturally skipped here because `[greeting]` has no user
    // activity, so we intentionally do NOT touch conversationHydratedRef.
    const startNewConversation = useCallback(async () => {
        abortActiveStream()
        setMessages([makeGreetingMessage()])
        setPendingAttachments([])
        setTier2SelectedIds(new Set())
        setTier1SelectedIds(new Set(
            tier1LibraryRef.current.prompts.filter((prompt) => prompt.defaultSelected).map((prompt) => prompt.id)
        ))
        setActiveConversationId(null)
        setConversationMeta({title: DEFAULT_TITLE, createdAt: null})
        const storage = conversationStorageRef.current
        if (storage) {
            try {
                await storage.setActiveConversationId(null)
            } catch (err) {
                reportStorageError(err)
            }
        }
        setPinnedToBottom(true)
    }, [abortActiveStream, reportStorageError, setPinnedToBottom])

    // One-shot hydration from storage on mount. Skipped entirely when no
    // conversation storage provider has been configured.
    //
    // While hydration is in flight, the user can already type and send a
    // message. To avoid clobbering that input, we only overwrite `messages`
    // when the user has not yet contributed anything (i.e. the array is still
    // the untouched greeting-only placeholder).
    useEffect(() => {
        if (!conversationStorageRef.current) {
            conversationHydratedRef.current = true
            return
        }
        let cancelled = false
        ;(async () => {
            try {
                const storage = conversationStorageRef.current
                const activeId = await storage.getActiveConversationId()
                if (cancelled) return
                if (!activeId) {
                    conversationHydratedRef.current = true
                    return
                }
                const full = await storage.getConversation(activeId)
                if (cancelled) return
                if (full) {
                    // Bail if the user has already started typing / sending
                    // during the async window; a remote provider could take
                    // long enough for this to matter.
                    if (hasUserActivity(messagesRef.current)) {
                        return
                    }
                    skipNextAutosaveRef.current = true
                    setMessages(Array.isArray(full.messages) ? full.messages : [])
                    setTier1SelectedIds(new Set(Array.isArray(full.tier1PromptIds) ? full.tier1PromptIds : []))
                    tier1DefaultsAppliedRef.current = true
                    setActiveConversationId(full.id)
                    setConversationMeta({
                        title: full.title || DEFAULT_TITLE,
                        createdAt: full.createdAt || null,
                    })
                } else {
                    await storage.setActiveConversationId(null)
                }
            } catch (err) {
                reportStorageError(err)
            } finally {
                if (!cancelled) conversationHydratedRef.current = true
            }
        })()
        return () => {
            cancelled = true
        }
    }, [reportStorageError])

    // Keep the meta ref current so the autosave callback always sees the
    // latest title/createdAt without needing them in its dependency array.
    useEffect(() => {
        conversationMetaRef.current = conversationMeta
    }, [conversationMeta])

    // Autosave the active conversation whenever messages change. Debounced so
    // streamed responses don't produce dozens of writes per second. Skipped
    // entirely when no storage provider has been configured.
    //
    // Title / createdAt intentionally are NOT in the dep array: rename and
    // restore already persist what they need to persist, and including them
    // here would produce redundant writes that only bump updatedAt.
    useEffect(() => {
        if (!conversationStorageRef.current) return
        if (!conversationHydratedRef.current) return
        if (!hasUserActivity(messages)) return
        if (skipNextAutosaveRef.current) {
            skipNextAutosaveRef.current = false
            return
        }

        const timerId = setTimeout(async () => {
            try {
                const storage = conversationStorageRef.current
                if (!storage) return
                const now = Date.now()
                const id = activeConversationId || makeConversationId()
                const meta = conversationMetaRef.current
                const createdAt = meta.createdAt || now
                // Keep a user-edited title; otherwise re-derive from messages.
                const title = meta.title && meta.title !== DEFAULT_TITLE
                    ? meta.title
                    : deriveConversationTitle(messages)
                const conversation = {
                    id,
                    title,
                    createdAt,
                    updatedAt: now,
                    messages,
                    tier1PromptIds: [...tier1SelectedIds],
                    version: 1,
                }
                await storage.saveConversation(conversation)
                if (!activeConversationId) {
                    setActiveConversationId(id)
                    try {
                        await storage.setActiveConversationId(id)
                    } catch (err) {
                        reportStorageError(err)
                    }
                }
                if (meta.title !== title || meta.createdAt !== createdAt) {
                    setConversationMeta({title, createdAt})
                }
            } catch (err) {
                reportStorageError(err)
            }
        }, AUTOSAVE_DEBOUNCE_MS)
        autosaveTimerRef.current = timerId

        return () => {
            clearTimeout(timerId)
        }
    }, [messages, activeConversationId, tier1SelectedIds, reportStorageError])

    // Called from the Conversations modal when the user renames the active
    // conversation; keeps the in-memory title in sync.
    const handleActiveConversationRenamed = useCallback((updated) => {
        if (!updated) return
        setConversationMeta((prev) => ({
            ...prev,
            title: updated.title,
            createdAt: updated.createdAt ?? prev.createdAt,
        }))
    }, [])

    // Rename from the conversation tab. A saved conversation is updated in storage right away; an
    // unsaved one keeps the name, which the autosave above then uses instead of deriving one.
    const renameActiveConversation = useCallback(async (title) => {
        setConversationMeta((prev) => ({...prev, title}))
        const storage = conversationStorageRef.current
        if (!storage || !activeConversationId) return
        try {
            const existing = await storage.getConversation(activeConversationId)
            if (existing) await storage.saveConversation({...existing, title, updatedAt: Date.now()})
        } catch (err) {
            reportStorageError(err)
        }
    }, [activeConversationId, reportStorageError])

    const toggleMessageView = (messageId) => {
        setMessages(messages.map(msg =>
            msg.id === messageId ? {...msg, showRaw: !msg.showRaw} : msg
        ))
    }

    // Helper functions for attachments
    const getIconForType = (type) => {
        switch(type) {
            case 'code': return 'code';
            case 'chart': return 'chart-bar';
            case 'table': return 'table';
            default: return 'file';
        }
    }


    const removeAttachment = (attachmentId) => {
        setPendingAttachments(prev => prev.filter(a => a.id !== attachmentId));
    }

    const removeOutputGroup = (outputId) => {
        setPendingAttachments(prev =>
            prev.filter(a => (a.output?.id || 'ungrouped') !== outputId)
        );
    }

    const clearAllAttachments = () => {
        setPendingAttachments([]);
    }

    const toggleAttachmentExpanded = (attachmentId) => {
        setExpandedAttachments(prev => {
            const newSet = new Set(prev);
            if (newSet.has(attachmentId)) {
                newSet.delete(attachmentId);
            } else {
                newSet.add(attachmentId);
            }
            return newSet;
        });
    }

    const toggleMessageAttachments = (messageId) => {
        setMessages(messages.map(msg =>
            msg.id === messageId
                ? { ...msg, showAttachments: !msg.showAttachments }
                : msg
        ))
    }

    useEffect(() => {
        const chatMessages = chatMessagesRef.current
        if (!chatMessages) return undefined

        const handleScroll = () => {
            if (programmaticScrollRef.current) return
            syncPinnedStateWithScrollPosition()
        }

        chatMessages.addEventListener('scroll', handleScroll)
        syncPinnedStateWithScrollPosition()

        return () => {
            chatMessages.removeEventListener('scroll', handleScroll)
        }
    }, [syncPinnedStateWithScrollPosition])

    useLayoutEffect(() => {
        if (!isPinnedToBottomRef.current) return
        const container = chatMessagesRef.current
        if (!container) return
        programmaticScrollRef.current = true
        container.scrollTop = container.scrollHeight
        scheduleProgrammaticScrollReset()
    }, [messages, scheduleProgrammaticScrollReset])

    useEffect(() => {
        const container = chatMessagesRef.current
        if (!container || typeof ResizeObserver === 'undefined') return undefined

        const observer = new ResizeObserver(() => {
            if (!isPinnedToBottomRef.current) return
            programmaticScrollRef.current = true
            container.scrollTop = container.scrollHeight
            scheduleProgrammaticScrollReset()
        })

        observer.observe(container)
        return () => observer.disconnect()
    }, [scheduleProgrammaticScrollReset])

    useEffect(() => {
        return () => {
            if (programmaticScrollResetRef.current !== null) {
                cancelAnimationFrame(programmaticScrollResetRef.current)
            }
        }
    }, [])

    // Initialize Bootstrap tooltips for pending attachments
    useEffect(() => {
        if (typeof window.bootstrap !== 'undefined') {
            // Initialize tooltips for accordion buttons with group titles
            const accordionButtons = document.querySelectorAll('#attachmentAccordion .accordion-button[title]');
            const tooltipInstances = [];
            
            accordionButtons.forEach(el => {
                if (el) {
                    const tooltip = new window.bootstrap.Tooltip(el, {
                        trigger: 'hover',
                        placement: 'top'
                    });
                    tooltipInstances.push(tooltip);
                }
            });
            
            // Cleanup
            return () => {
                tooltipInstances.forEach(tooltip => {
                    tooltip?.dispose();
                });
            };
        }
    }, [pendingAttachments]);

    const stopStreaming = () => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort()
            abortControllerRef.current = null
            setIsStreaming(false)
        }
    }

    async function streamResponse(userMessage) {
        if (!selectedModel) {
            setMessages(prev => [...prev, {
                id: Date.now(),
                content: 'Please configure and select an AI model first', 
                role: 'error'
            }])
            return
        }

        setPinnedToBottom(true)

        const userMessageId = Date.now()
        const newMessages = [...messages, {
            content: userMessage,
            role: 'user',
            id: userMessageId,
            showRaw: false,
            showAttachments: false,
            attachments: pendingAttachments
        }]
        setMessages(newMessages)
        setPendingAttachments([]) // Clear pending attachments after adding to message

        // Add an empty assistant message that we'll stream into
        const assistantMessageId = Date.now() + 1
        setMessages(prev => [...prev, {
            content: '',
            role: 'assistant',
            id: assistantMessageId,
            showRaw: false,
            showAttachments: false,
            attachments: []
        }])

        const controller = new AbortController()
        abortControllerRef.current = controller
        setIsStreaming(true)

        // fetch never times out on its own, so a stalled provider would leave
        // "Thinking..." up forever. The idle timeout aborts the request after
        // requestTimeoutMs without any data; it is paused while a tool runs.
        const idle = createIdleTimeout(controller.signal, limits.requestTimeoutMs)
        const runningTools = new Set()
        let receivedText = ''
        let sawToolEvent = false

        // Everything done to the messages before they go into the request
        // body is in src/messagePipeline. Tier 1 conversation guidance folds
        // into the system message on every request (unlike Tier 2 quick
        // prompts, which are folded into the outgoing user message itself --
        // see handleSubmit).
        const preparedMessages = buildRequestMessages(newMessages, {
            systemParts: [getSystemMessage(), tier1GuidanceText],
        })
        const onUpdateStreamingMessage = accumulatedResponse => {
            // A handler that ignores the abort signal may keep calling back
            // after a timeout or Stop; the turn is over by then.
            if (idle.signal.aborted) return
            idle.touch()
            receivedText = accumulatedResponse || ''
            setMessages(prev => {
                const newMessages = [...prev]
                const assistantIndex = newMessages.findIndex((msg) => msg.id === assistantMessageId)
                if (assistantIndex !== -1) {
                    newMessages[assistantIndex] = {
                        ...newMessages[assistantIndex],
                        content: accumulatedResponse,
                    }
                }
                return newMessages
            })
        }
        const onToolCallEvent = (event) => {
            if (idle.signal.aborted) return
            sawToolEvent = true
            const callId = event?.callId || event?.call_id || event?.id
            const status = event?.status
            if (['succeeded', 'failed', 'completed', 'requesting', 'requested'].includes(status)) {
                runningTools.delete(callId)
            } else {
                // 'running' or a tool's own progress status: waiting on the
                // tool, not the model, so don't count it against the timeout.
                runningTools.add(callId)
            }
            if (runningTools.size > 0) idle.pause()
            else idle.touch()
            upsertToolCallTrace(event)
        }

        try {
            idle.touch()
            const selectedCredential = credentials.find(
                (credential) => credential.id === selectedModel.credentialId
            )
            const runtimeModel = getRuntimeModel(selectedModel, selectedCredential)
            const handlerPromise = Promise.resolve().then(() => messageStreamingHandler(
                preparedMessages,
                onUpdateStreamingMessage,
                runtimeModel,
                idle.signal,
                {
                    onToolCallEvent,
                    onAttachments: (attachments) => attachToMessage(userMessageId, attachments),
                    // Built-in handlers call this for every chunk received
                    // (including events with no visible text, like reasoning)
                    // so long-thinking models aren't cut off.
                    onActivity: () => idle.touch(),
                    conversationId: activeConversationId,
                    // Tool-loop limits for the built-in handlers.
                    limits,
                }
            ))
            // Settle on abort even if the handler never honours the signal.
            const abortPromise = new Promise((_, reject) => {
                const rejectWithReason = () => reject(idle.signal.reason ?? new DOMException('Aborted', 'AbortError'))
                if (idle.signal.aborted) rejectWithReason()
                else idle.signal.addEventListener('abort', rejectWithReason, {once: true})
            })
            handlerPromise.catch(() => {})
            abortPromise.catch(() => {})
            await Promise.race([handlerPromise, abortPromise])
            if (!receivedText && !sawToolEvent) {
                throw new EmptyResponseError()
            }
        } catch (error) {
            if (idle.timedOut()) {
                showRequestError(assistantMessageId, idle.error())
            } else if (controller.signal.aborted) {
                // Stopped by the user: nothing to report.
            } else {
                console.error('Chat request failed:', error)
                showRequestError(assistantMessageId, error)
            }
        } finally {
            idle.dispose()
            setIsStreaming(false)
            if (abortControllerRef.current === controller) {
                abortControllerRef.current = null
            }
        }
    }

    // Puts a failed request's error where its reply would have been: the
    // empty placeholder becomes the error message. If part of a reply had
    // already arrived, it is kept and the error follows it.
    function showRequestError(assistantMessageId, error) {
        const errorMessage = {
            content: describeRequestError(error),
            role: 'error',
            showRaw: false,
            showAttachments: false,
            attachments: [],
        }
        setMessages(prev => {
            const index = prev.findIndex((msg) => msg.id === assistantMessageId)
            if (index !== -1 && isEmptyAssistantMessage(prev[index])) {
                const next = [...prev]
                next[index] = {...errorMessage, id: assistantMessageId}
                return next
            }
            const errorItem = {...errorMessage, id: Date.now() + 2}
            if (index === -1) return [...prev, errorItem]
            const next = [...prev]
            next.splice(index + 1, 0, errorItem)
            return next
        })
    }

    async function handleSubmit(e) {
        e.preventDefault()
        // Dictated words arrive after the recording stops: send once they are in the box.
        if (dictation.busy) return
        // Tier 2 quick prompts become part of the message they were staged
        // for -- so what's shown in the transcript is exactly what was sent,
        // same transparency principle as attachments.
        const tier2Text = tier2SelectedPrompts.map((prompt) => prompt.promptText).filter(Boolean).join('\n\n')
        const userMessage = [inputValue.trim(), tier2Text].filter(Boolean).join('\n\n')
        if (userMessage) {
            setInputValue('')
            setTier2SelectedIds(new Set())
            await streamResponse(userMessage)
        }
    }

    const handleRefreshModels = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        await refreshModels();
    }

    const handleSaveSettings = async (newModels, newCredentials) => {
        if (typeof storageProviderRef.current.saveCredentials !== 'function') {
            throw new Error('The configured model storage provider must implement saveCredentials(credentials).')
        }
        setModels(newModels);
        setCredentials(newCredentials);
        await storageProviderRef.current.saveCredentials(newCredentials);
        await storageProviderRef.current.saveModels(newModels);

        // Handle selected model when models list changes
        if (newModels.length > 0) {
            if (!selectedModel) {
                // No model was selected, select the first one
                setSelectedModel(newModels[0]);
                await storageProviderRef.current.saveSelectedModel(makeModelId(newModels[0]));
            } else {
                // Check if currently selected model still exists
                const currentModel = newModels.find(m => makeModelId(m) === makeModelId(selectedModel));
                if (!currentModel) {
                    // Selected model was removed, switch to the first available model
                    setSelectedModel(newModels[0]);
                    await storageProviderRef.current.saveSelectedModel(makeModelId(newModels[0]));
                } else if (currentModel !== selectedModel) {
                    // Model with same name exists but might have different settings
                    setSelectedModel(currentModel);
                    await storageProviderRef.current.saveSelectedModel(makeModelId(currentModel));
                }
            }
        } else {
            // No models left
            setSelectedModel(null);
            await storageProviderRef.current.saveSelectedModel(null);
        }
    }

    const toggleTier1Prompt = useCallback((id) => {
        setTier1SelectedIds((prev) => {
            const next = new Set(prev)
            next.has(id) ? next.delete(id) : next.add(id)
            return next
        })
    }, [])

    const toggleTier2Prompt = useCallback((id) => {
        setTier2SelectedIds((prev) => {
            const next = new Set(prev)
            next.has(id) ? next.delete(id) : next.add(id)
            return next
        })
    }, [])

    const handleAddCustomTier1Prompt = useCallback(async ({label, promptText}) => {
        const storage = tier1StorageRef.current
        if (!storage) throw new Error('Custom playbooks are not supported here.')
        const existingCustom = tier1LibraryRef.current.prompts.filter((prompt) => !prompt.managed)
        const newPrompt = {id: `custom-tier1-${Date.now()}`, label, promptText}
        await storage.saveCustomPrompts([...existingCustom, newPrompt])
        await refreshTier1Library()
    }, [refreshTier1Library])

    const handleAddCustomTier2Prompt = useCallback(async ({label, promptText}) => {
        const storage = tier2StorageRef.current
        if (!storage) throw new Error('Custom quick prompts are not supported here.')
        const existingCustom = tier2LibraryRef.current.prompts.filter((prompt) => !prompt.managed)
        const newPrompt = {id: `custom-tier2-${Date.now()}`, label, promptText}
        await storage.saveCustomPrompts([...existingCustom, newPrompt])
        await refreshTier2Library()
    }, [refreshTier2Library])

    const handleUpdateCustomTier1Prompt = useCallback(async (id, {label, promptText}) => {
        await saveCustomPromptList(tier1StorageRef.current, tier1LibraryRef.current, 'Custom playbooks',
            (custom) => custom.map((prompt) => (prompt.id === id ? {...prompt, label, promptText} : prompt)))
        await refreshTier1Library()
    }, [refreshTier1Library])

    const handleDeleteCustomTier1Prompt = useCallback(async (id) => {
        await saveCustomPromptList(tier1StorageRef.current, tier1LibraryRef.current, 'Custom playbooks',
            (custom) => custom.filter((prompt) => prompt.id !== id))
        setTier1SelectedIds((prev) => withoutId(prev, id))
        await refreshTier1Library()
    }, [refreshTier1Library])

    const handleUpdateCustomTier2Prompt = useCallback(async (id, {label, promptText}) => {
        await saveCustomPromptList(tier2StorageRef.current, tier2LibraryRef.current, 'Custom quick prompts',
            (custom) => custom.map((prompt) => (prompt.id === id ? {...prompt, label, promptText} : prompt)))
        await refreshTier2Library()
    }, [refreshTier2Library])

    const handleDeleteCustomTier2Prompt = useCallback(async (id) => {
        await saveCustomPromptList(tier2StorageRef.current, tier2LibraryRef.current, 'Custom quick prompts',
            (custom) => custom.filter((prompt) => prompt.id !== id))
        setTier2SelectedIds((prev) => withoutId(prev, id))
        await refreshTier2Library()
    }, [refreshTier2Library])

    // Recomputed each render rather than memoized -- these lists are short
    // and this mirrors the rest of the file's style (see e.g. selectedModel
    // lookups in handleSaveSettings).
    const tier1GuidanceText = tier1Library.prompts
        .filter((prompt) => tier1SelectedIds.has(prompt.id))
        .map((prompt) => prompt.promptText)
        .filter(Boolean)
        .join('\n\n')

    const tier2SelectedPrompts = tier2Library.prompts.filter((prompt) => tier2SelectedIds.has(prompt.id))

    // Grow the message box with its text, up to COMPOSER_MAX_LINES lines,
    // then let it scroll. Rerun when the text changes and when the box gets
    // narrower or wider (the panel is resized), since that changes wrapping.
    const fitComposerHeight = useCallback(() => {
        const input = inputRef.current
        if (!input) return
        const style = window.getComputedStyle(input)
        const lineHeight = parseFloat(style.lineHeight) || 20
        const chrome = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0)
            + (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0)
        const maxHeight = lineHeight * COMPOSER_MAX_LINES + chrome
        input.style.height = 'auto'
        const wanted = input.scrollHeight + (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0)
        input.style.height = `${Math.min(wanted, maxHeight)}px`
        input.style.overflowY = wanted > maxHeight ? 'auto' : 'hidden'
    }, [])

    useLayoutEffect(() => {
        fitComposerHeight()
    }, [inputValue, fitComposerHeight])

    useEffect(() => {
        const input = inputRef.current
        if (!input || typeof ResizeObserver === 'undefined') return undefined
        let lastWidth = input.clientWidth
        const observer = new ResizeObserver(() => {
            if (input.clientWidth === lastWidth) return
            lastWidth = input.clientWidth
            fitComposerHeight()
        })
        observer.observe(input)
        return () => observer.disconnect()
    }, [fitComposerHeight])

    // The tab shows the conversation's name, or "New conversation" until it has one.
    const tabTitle = conversationMeta.title && conversationMeta.title !== DEFAULT_TITLE
        ? conversationMeta.title
        : 'New conversation'

    const showWelcome = options?.welcome !== false
        && !isStreaming
        && !messages.some((message) => message?.role === 'user')
    const welcome = options?.welcome && typeof options.welcome === 'object' ? options.welcome : {}
    const inputPlaceholder = options?.inputPlaceholder || DEFAULT_INPUT_PLACEHOLDER
    const disclaimer = typeof options?.disclaimer === 'string' ? options.disclaimer.trim() : DEFAULT_DISCLAIMER
    const canSend = (!!inputValue.trim() || tier2SelectedPrompts.length > 0) && !dictation.busy
    const guidanceCount = tier1SelectedIds.size
    const selectedCredential = selectedModel
        ? credentials.find((credential) => credential.id === selectedModel.credentialId)
        : null
    const pickStarter = (text) => {
        setInputValue(text)
        setTimeout(() => {
            const input = inputRef.current
            if (!input) return
            input.focus()
            input.setSelectionRange(text.length, text.length)
        }, 0)
    }

    // Host-controlled via options.showToolCalls (live updates go through
    // updateChatOptions in main.jsx). With tool calls hidden, a turn that is
    // busy running tools has nothing visible yet, so keep "Thinking..." up.
    const showToolCalls = options?.showToolCalls ?? true
    const lastMessage = messages[messages.length - 1]
    const showThinking = isStreaming && (
        isEmptyAssistantMessage(lastMessage)
        || (!showToolCalls && lastMessage?.isToolCallTrace)
    )

    return (
        <>
            <div className={`chat-header${hasConversationStorage ? ' has-tab' : ''}`}>
                {hasConversationStorage ? (
                    <ConversationTab
                        key={activeConversationId || 'new'}
                        title={tabTitle}
                        displayTitle={options?.titleMaxChars ? truncateTitle(tabTitle, options.titleMaxChars) : tabTitle}
                        canRename={!!activeConversationId}
                        onRename={renameActiveConversation}
                    />
                ) : (
                    <div className="chat-header-spacer"/>
                )}

                <div className="chat-header-actions chat-header-group">
                    {hasConversationStorage ? (
                        <>
                            <button
                                type="button"
                                className="chat-header-icon-btn"
                                onClick={() => setShowConversations(true)}
                                title="Conversations"
                                aria-label="Conversations"
                            >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/></svg>
                            </button>
                            <button
                                type="button"
                                className="chat-header-icon-btn"
                                onClick={startNewConversation}
                                title="New conversation"
                                aria-label="New conversation"
                            >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
                            </button>
                        </>
                    ) : (
                        <button
                            type="button"
                            className="chat-header-icon-btn"
                            onClick={startNewConversation}
                            title="Clear conversation"
                            aria-label="Clear conversation"
                        >
                            <i className="fas fa-eraser" aria-hidden="true"></i>
                        </button>
                    )}
                    {hasTier1Storage && (
                        <button
                            type="button"
                            className={`chat-guidance-chip${guidanceCount > 0 ? ' is-active' : ''}`}
                            onClick={() => setShowGuidancePicker(true)}
                            title={guidanceCount > 0
                                ? `Conversation guidance (${guidanceCount} active)`
                                : 'Conversation guidance'}
                            aria-label={guidanceCount > 0
                                ? `Conversation guidance, ${guidanceCount} active`
                                : 'Conversation guidance'}
                        >
                            <i className="fas fa-list-ul" aria-hidden="true"></i>
                            <span>Guidance</span>
                            {guidanceCount > 0 && <span className="chat-guidance-count">· {guidanceCount}</span>}
                        </button>
                    )}
                    <div className="dropdown">
                        <button
                            className="chat-model-switcher"
                            type="button"
                            data-bs-toggle="dropdown"
                            aria-expanded="false"
                            title={selectedModel ? `Model: ${selectedModel.name}` : 'Choose a model'}
                            aria-label={selectedModel ? `Model: ${selectedModel.name}. Change model` : 'Choose a model'}
                        >
                            <span className="chat-model-name">{selectedModel ? selectedModel.name : 'Choose model'}</span>
                            <i className="fas fa-chevron-down" aria-hidden="true"></i>
                        </button>
                        <div className="dropdown-menu dropdown-menu-end" style={{minWidth: '250px'}}>
                            <div className="px-3 py-2">
                                {selectedModel && (options?.showCredentialLabel ?? true) && (
                                    <div className="small text-muted mb-2 chat-model-credential">
                                        {selectedCredential
                                            ? selectedCredential.label?.trim() || 'Managed credentials'
                                            : 'Unassigned / external'}
                                    </div>
                                )}
                                <label className="form-label mb-1 small text-muted">Select Model</label>
                                <div className="d-flex gap-2 mb-2">
                                    <select 
                                        className="form-select form-select-sm flex-grow-1"
                                        value={selectedModel ? makeModelId(selectedModel) : ''}
                                        onChange={(e) => {
                                            const newModel = models.find(m => makeModelId(m) === e.target.value);
                                            setSelectedModel(newModel);
                                        }}
                                    >
                                        {models.length === 0 && <option value="">No models configured</option>}
                                        {Array.from(
                                            models.reduce((groups, model) => {
                                                const credential = credentials.find((item) => item.id === model.credentialId)
                                                const groupKey = credential?.id || 'unassigned'
                                                if (!groups.has(groupKey)) {
                                                    groups.set(groupKey, {
                                                        label: credential?.label?.trim() || (credential ? 'Managed credentials' : 'Unassigned / external'),
                                                        models: [],
                                                    })
                                                }
                                                groups.get(groupKey).models.push(model)
                                                return groups
                                            }, new Map()).values()
                                        ).map((group) => (
                                            <optgroup key={group.label} label={group.label}>
                                                {group.models.map((model) => (
                                                    <option key={makeModelId(model)} value={makeModelId(model)}>{model.name}</option>
                                                ))}
                                            </optgroup>
                                        ))}
                                    </select>
                                    <button
                                        className="btn btn-sm btn-primary"
                                        onClick={handleRefreshModels}
                                        title="Refresh models list"
                                    >
                                        <i className="fas fa-sync"></i>
                                    </button>
                                </div>
                                <button 
                                    className="btn btn-sm btn-primary w-100"
                                    onClick={() => setShowSettings(true)}
                                >
                                    <i className="fas fa-sliders-h me-2"></i>
                                    Configure Models
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {modelNotice && (
                <div className="chat-model-notice" role="status">
                    <span>{modelNotice}</span>
                    <button type="button" className="chat-model-notice-dismiss" onClick={() => setModelNotice('')} aria-label="Dismiss">
                        <i className="fas fa-times" aria-hidden="true"></i>
                    </button>
                </div>
            )}
            <div className={`chat-messages-shell flex-grow-1 position-relative${hasConversationStorage ? ' has-tab' : ''}`}>
                <div className="chat-messages py-2" ref={chatMessagesRef}>
                    {showWelcome && (
                        <ChatWelcome
                            title={welcome.title}
                            subtitle={welcome.subtitle}
                            prompts={welcome.prompts}
                            onPick={pickStarter}
                        />
                    )}
                    {!showWelcome && groupMessagesForRender(messages, {showToolCalls}).map((item) => (
                        item.type === 'toolGroup' ? (
                            <ToolCallGroup
                                key={item.key}
                                messages={item.messages}
                                onCopy={copyToClipboard}
                                onDelete={deleteMessages}
                            />
                        ) : (
                            <Message
                                key={item.key}
                                message={item.message}
                                onCopy={copyToClipboard}
                                onDelete={deleteMessage}
                                onToggleView={toggleMessageView}
                                onToggleAttachments={toggleMessageAttachments}
                                getIconForType={getIconForType}
                            />
                        )
                    ))}
                    {showThinking && (
                        <div className="message assistant chat-thinking" role="status" aria-live="polite">
                            <span className="chat-thinking-dots" aria-hidden="true">
                                <span></span><span></span><span></span>
                            </span>
                            <span>Thinking...</span>
                        </div>
                    )}
                </div>
                {!isPinnedToBottom && messages.length > 0 && (
                    <button
                        type="button"
                        className="btn btn-primary rounded-circle chat-scroll-down-btn"
                        onClick={() => {
                            setPinnedToBottom(true)
                            scrollToBottom('smooth')
                        }}
                        title="Scroll to latest"
                        aria-label="Scroll to latest"
                    >
                        <i className="fas fa-arrow-down"></i>
                    </button>
                )}
            </div>

            {showAttachmentBar && (
                <PendingAttachments
                    attachments={pendingAttachments}
                    expandedAttachments={expandedAttachments}
                    onToggleExpand={toggleAttachmentExpanded}
                    onRemoveAttachment={removeAttachment}
                    onRemoveGroup={removeOutputGroup}
                    onRemoveAll={clearAllAttachments}
                    onCopy={copyToClipboard}
                    getIconForType={getIconForType}
                />
            )}

            <form onSubmit={handleSubmit} className="chat-composer-form m-0">
                <DictationStatus dictation={dictation}/>
                <div className="chat-composer">
                    {pendingAttachments.length > 0 && (
                        <button
                            type="button"
                            className="chat-composer-icon-btn position-relative"
                            onClick={() => setShowAttachmentBar(!showAttachmentBar)}
                            title={showAttachmentBar ? "Hide attachments" : "Show attachments"}
                            aria-label={`${showAttachmentBar ? 'Hide' : 'Show'} attachments (${pendingAttachments.length})`}
                        >
                            <i className="fas fa-paperclip" aria-hidden="true"></i>
                            <span className="chat-composer-badge">
                                {pendingAttachments.length}
                            </span>
                        </button>
                    )}
                    {hasTier2Storage && (
                        <QuickPromptsMenu
                            prompts={tier2Library.prompts}
                            allowCustom={tier2Library.allowCustom}
                            selectedIds={tier2SelectedIds}
                            onToggle={toggleTier2Prompt}
                            onAddCustomPrompt={handleAddCustomTier2Prompt}
                            onUpdateCustomPrompt={handleUpdateCustomTier2Prompt}
                            onDeleteCustomPrompt={handleDeleteCustomTier2Prompt}
                        />
                    )}
                    <textarea
                        id='chatUserInput'
                        ref={inputRef}
                        value={inputValue}
                        onChange={(e) => setInputValue(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Escape' && dictation.listening) {
                                e.preventDefault();
                                dictation.stop();
                                return;
                            }
                            if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                handleSubmit(e);
                            }
                        }}
                        onFocus={() => setInputFocused(true)}
                        onBlur={() => setInputFocused(false)}
                        placeholder={dictation.listening ? 'Listening…' : dictation.transcribing ? 'Transcribing…' : inputPlaceholder}
                        aria-label="Message"
                        // While dictating, the box shows the live preview: read-only, in a lighter
                        // colour, until the final text replaces it.
                        readOnly={dictation.busy}
                        className={`chat-composer-input${dictation.busy ? ' is-dictating' : ''}`}
                        rows="1"
                    />
                    <DictationButton dictation={dictation} disabled={isStreaming}/>
                    <button
                        type="submit"
                        className={`chat-composer-send${isStreaming ? ' is-stop' : ''}`}
                        onClick={isStreaming ? stopStreaming : undefined}
                        disabled={!isStreaming && !canSend}
                        title={isStreaming ? "Stop streaming" : "Send message"}
                        aria-label={isStreaming ? 'Stop' : 'Send'}
                    >
                        <i className={`fas fa-${isStreaming ? 'stop' : 'arrow-up'}`} aria-hidden="true"></i>
                    </button>
                </div>
                {(disclaimer || inputFocused) && (
                    <div className="chat-composer-footer">
                        {disclaimer && <span className="chat-disclaimer">{disclaimer}</span>}
                        {inputFocused && <span className="chat-composer-hint">Shift+Enter for a new line</span>}
                    </div>
                )}
            </form>
            {showSettings && (
                <Settings
                    models={models}
                    credentials={credentials}
                    onSave={handleSaveSettings}
                    onClose={() => {
                        setShowSettings(false)
                        // Dictation settings may have turned the microphone on or off.
                        dictation.refresh()
                    }}
                    dictation={options?.dictation}
                    addModelFormVisible={options.addModelsAllowed}
                    selectedModelId={selectedModel ? makeModelId(selectedModel) : null}
                    onSelectModel={(modelId) => {
                        const model = models.find((item) => makeModelId(item) === modelId)
                        if (model) {
                            setSelectedModel(model)
                            setModelNotice('')
                        }
                    }}
                />
            )}
            {hasConversationStorage && showConversations && (
                <Conversations
                    conversationStorage={conversationStorageRef.current}
                    activeConversationId={activeConversationId}
                    onRestore={loadConversation}
                    onNew={startNewConversation}
                    onClose={() => setShowConversations(false)}
                    onActiveConversationDeleted={startNewConversation}
                    onActiveConversationChanged={handleActiveConversationRenamed}
                    onStorageError={reportStorageError}
                />
            )}
            {hasTier1Storage && showGuidancePicker && (
                <GuidancePicker
                    prompts={tier1Library.prompts}
                    allowCustom={tier1Library.allowCustom}
                    selectedIds={tier1SelectedIds}
                    onToggle={toggleTier1Prompt}
                    onAddCustomPrompt={handleAddCustomTier1Prompt}
                    onUpdateCustomPrompt={handleUpdateCustomTier1Prompt}
                    onDeleteCustomPrompt={handleDeleteCustomTier1Prompt}
                    onClose={() => setShowGuidancePicker(false)}
                />
            )}
        </>
    )
}

export default Chat 
