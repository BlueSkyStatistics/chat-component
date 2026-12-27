import React, {useMemo} from 'react'
import Chat from './Chat'
import {LocalStorageProvider} from './storage/modelStorage'
import {providerStreaming} from './utils/streamingHandlers/providerStreaming.js'

// The chat as a component, for a host that renders it in its own React tree (one React root, the host's
// React) instead of letting initChatComponent() create a root in a container. Same props and defaults as
// initChatComponent's arguments:
//   modelStorage (default: a LocalStorageProvider), conversationStorage, onConversationError,
//   options (default {addModelsAllowed: true}), messageStreamingHandler (default: providerStreaming),
//   tier1PromptStorage, tier2PromptStorage.
// Changing options re-renders in place (what updateChatOptions does for initChatComponent). Tools are
// registered with the package's registerModelTool(), as before.
function BlueSkyChat({
  modelStorage,
  options = DEFAULT_OPTIONS,
  messageStreamingHandler = providerStreaming,
  ...rest
}) {
  // One default storage per mounted chat (a new one each render would reload models every time)
  const storage = useMemo(() => modelStorage || new LocalStorageProvider(), [modelStorage])
  return <Chat modelStorage={storage} options={options} messageStreamingHandler={messageStreamingHandler} {...rest}/>
}

const DEFAULT_OPTIONS = {addModelsAllowed: true}

export default BlueSkyChat
