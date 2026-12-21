// Shown in place of the message list while a conversation has no user
// message yet. The host sets the words and starter prompts through
// options.welcome ({title, subtitle, prompts}); clicking a starter only puts
// its text in the message box, it is never sent on its own.

export const DEFAULT_WELCOME_TITLE = 'How can I help?'

function ChatWelcome({title = DEFAULT_WELCOME_TITLE, subtitle = '', prompts = [], onPick}) {
    const starters = (Array.isArray(prompts) ? prompts : [])
        .map((prompt) => (typeof prompt === 'string' ? prompt : prompt?.text || ''))
        .map((text) => text.trim())
        .filter(Boolean)
        .slice(0, 4)

    return (
        <div className="chat-welcome">
            <div className="chat-welcome-icon" aria-hidden="true">
                <i className="fas fa-comment-dots"></i>
            </div>
            <h2 className="chat-welcome-title">{title || DEFAULT_WELCOME_TITLE}</h2>
            {subtitle && <p className="chat-welcome-subtitle">{subtitle}</p>}
            {starters.length > 0 && (
                <div className="chat-welcome-starters">
                    {starters.map((text) => (
                        <button
                            key={text}
                            type="button"
                            className="chat-welcome-starter"
                            onClick={() => onPick?.(text)}
                        >
                            <i className="fas fa-arrow-right" aria-hidden="true"></i>
                            <span>{text}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}

export default ChatWelcome
