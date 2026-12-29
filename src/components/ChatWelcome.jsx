// Shown in place of the message list while a conversation has no user
// message yet. The host sets the words and starter prompts through
// options.welcome ({title, subtitle, prompts}); clicking a starter only puts
// its text in the message box, it is never sent on its own. In the subtitle, {send} is
// drawn as a small copy of the send button, so the words can point at it.

export const DEFAULT_WELCOME_TITLE = 'How can I help?'

const SEND_TOKEN = '{send}'

function withSendIcon(text) {
    return text.split(SEND_TOKEN).flatMap((part, index) => (index === 0 ? [part] : [
        <span key={index} className="chat-inline-send" role="img" aria-label="Send">
            <i className="fas fa-arrow-up" aria-hidden="true"></i>
        </span>,
        part,
    ]))
}

function ChatWelcome({title = DEFAULT_WELCOME_TITLE, subtitle = '', prompts = [], onPick}) {
    const starters = (Array.isArray(prompts) ? prompts : [])
        .map((prompt) => (typeof prompt === 'string' ? prompt : prompt?.text || ''))
        .map((text) => text.trim())
        .filter(Boolean)
        .slice(0, 4)

    return (
        <div className="chat-welcome">
            <div className="chat-welcome-icon" aria-hidden="true">
                {/* AI: a large and a small four-pointed star */}
                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M10 4.5Q11.2 11.8 18 13Q11.2 14.2 10 21.5Q8.8 14.2 2 13Q8.8 11.8 10 4.5Z"/>
                    <path d="M18.5 1.5Q19 5.5 22.5 6Q19 6.5 18.5 10.5Q18 6.5 14.5 6Q18 5.5 18.5 1.5Z"/>
                </svg>
            </div>
            <h2 className="chat-welcome-title">{title || DEFAULT_WELCOME_TITLE}</h2>
            {subtitle && <p className="chat-welcome-subtitle">{withSendIcon(subtitle)}</p>}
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
