# Chat Component with Output Attachments

A React-based chat component that supports attaching various types of output (code, charts, tables) to messages. Designed for integration with Electron applications.

## Installation

```bash
npm install
npm run dev    # for development
npm run build  # for production
```

## Features

- Markdown message rendering
- Code syntax highlighting
- Output attachments support (code, charts, tables)
- Settings for AI model configuration
- Streaming responses
- Copy to clipboard functionality
- Raw/formatted message view toggle
- Conversation management (opt-in): store, restore, rename, delete, export and import conversations
## Model Credentials and Configuration

Models are configured independently from credentials. A model has a stable ID,
a name, and a `credentialId`; the settings dialog groups all models beneath
their credential profile. Removing a credential also removes its attached
non-external models.

The settings dialog offers three credential types:

- **OpenAI**: API key with `https://api.openai.com/v1/models` preconfigured
  for optional model listing. The endpoint is the standard Chat Completions
  URL.
- **Azure OpenAI**: client ID, tenant ID, resource name, comma-separated chat
  scopes, chat API version, optional deployment-list URL, and separate
  deployment-list scopes. Model names must be Azure *deployment* names.
- **Manual**: Chat Completions-compatible endpoint URL, optional API key, and
  optional model-list URL.

Select a credential while adding models, type one or more comma-separated
names, and choose **Add Models**. If that credential enables listing, **List
models** fetches the configured URL and presents a multi-select list; selected
values are appended to the editable input. Model-list endpoints must return an
OpenAI-compatible `{ "data": [{ "id": "..." }] }` response, except Azure
deployment-list endpoints, which may return Azure Resource Manager
`{ "value": [{ "name": "..." }] }` responses.

Azure uses `@azure/msal-browser` with an interactive popup in the renderer and
caches tokens in browser local storage. Register the renderer origin as an
allowed redirect URI for the Azure application, assign the user a suitable
Azure role, and ensure Electron permits popup-based sign-in. No direct
`electron` import or Node integration is required.

### Model Storage

`ModelStorageInterface` has two additional async methods:

```javascript
async getCredentials() { /* return credential records */ }
async saveCredentials(credentials) { /* persist credential records */ }
```

Custom storage providers must implement both methods to support credential
editing. The bundled `LocalStorageProvider` stores models under `aiModels`,
credentials under `aiModelCredentials`, and selection under `selectedModel`.
Existing standalone `{name, endpoint, apiKey}` model records are migrated on
first load into manual credential records and linked models. Legacy selected
model identifiers remain resolvable during this migration.

Custom `messageStreamingHandler` callbacks retain their existing four
arguments. Their third argument is now a resolved runtime model: manual and
OpenAI models include `endpoint` and `apiKey`, while every linked model also
includes `credential` metadata.

### Request errors and timeouts

If a request fails, the empty reply placeholder is replaced with an error
message (timeouts, network errors, HTTP errors with the provider's message,
errors sent inside the stream, and empty replies). If part of a reply had
already arrived it is kept and the error is shown after it. Pressing Stop
shows nothing.

A request is stopped when no data arrives for `options.requestTimeoutMs`
(default `120000`, `0` turns it off). The countdown restarts on every chunk
received and is paused while a tool is running. A custom
`messageStreamingHandler` should call `callbacks.onActivity()` whenever it
receives data that isn't visible text (for example reasoning events), so a
long-thinking model isn't cut off, and should honour the abort signal it is
given. Even if it doesn't, the chat stops waiting on timeout.

## Conversation Management

Conversation management is **opt-in**. When a host app supplies a
`ConversationStorageInterface` implementation (see below) the chat component
persists the active conversation, lets users switch between saved ones, delete
them, and move them between machines via export/import. The conversations
panel opens from the header's `fa-comments` button.

When no provider is supplied the panel, "New conversation" button and title
badge are hidden; the eraser button remains and simply resets the current
in-memory messages.

Features exposed from the panel (when enabled):

- **New conversation**: reset the chat and start a fresh thread. The previous
  conversation remains stored (also available via the eraser / `+` button in
  the header).
- **Open**: restore any saved conversation so you can continue chatting.
- **Rename**: edit a conversation's title inline.
- **Delete**: remove a conversation with a confirmation click.
- **Export**: download a conversation as JSON (per-conversation or "Export All").
- **Import**: upload a previously-exported JSON file. New ids are generated on
  import so nothing is overwritten silently.

### Storage

Conversations are stored via a `ConversationStorageInterface`. The library
ships with a browser-only `LocalStorageConversationProvider`, but
`initChatComponent` does **not** default it for you — you must explicitly pass
either the bundled provider or your own implementation to opt in. Electron apps
can plug in their own provider (e.g. backed by `electron-store` or a local
database) by implementing the interface:

```javascript
import {
  initChatComponent,
  ConversationStorageInterface,
  LocalStorageConversationProvider,
} from '@bluesky/chat';

class MyElectronConversationStorage extends ConversationStorageInterface {
  async listConversations() { /* ... */ }
  async getConversation(id) { /* ... */ }
  async saveConversation(conversation) { /* ... */ }
  async deleteConversation(id) { /* ... */ }
  async clearAll() { /* ... */ }
  async getActiveConversationId() { /* ... */ }
  async setActiveConversationId(id) { /* ... */ }
}

// Opt in with your own provider …
initChatComponent('chat-container', myModelStorage, new MyElectronConversationStorage());

// … or with the bundled localStorage provider (browser only).
initChatComponent('chat-container', myModelStorage, new LocalStorageConversationProvider());

// Omit the argument entirely to disable the feature.
initChatComponent('chat-container', myModelStorage);
```

### Rendering the chat in your own React tree

`initChatComponent` creates a React root of its own in the container. A host
that is itself a React app can render the chat as a component instead, with
its own React (one copy, one root):

```jsx
import {BlueSkyChat, registerModelTool} from '@bluesky/chat';

<BlueSkyChat
  modelStorage={myModelStorage}
  conversationStorage={myConversationStorage}
  onConversationError={onError}
  options={{addModelsAllowed: true, showToolCalls: false}}
/>
```

The props are `initChatComponent`'s arguments by name, with the same defaults
(`modelStorage` a `LocalStorageProvider`, `options` `{addModelsAllowed: true}`,
`messageStreamingHandler` the built-in `providerStreaming`). Pass new
`options` to change them at runtime, as `updateChatOptions` does. Tools are
registered with the exported `registerModelTool` either way
(`getRegisteredModelTools` and `executeRegisteredToolCall` are exported too).

### Error handling

`initChatComponent` accepts an optional fourth argument, `onConversationError(err)`,
which is invoked whenever the component fails to read from or write to the
storage provider (for example a localStorage quota-exceeded error). Use it to
surface errors in your host UI; when omitted, errors are only logged to the
console.

### Runtime options

The fifth argument of `initChatComponent` is an `options` object
(`addModelsAllowed`, `showCredentialLabel`, `titleMaxChars`, `showToolCalls`,
and the request limits below).
To change options after mounting, call `updateChatOptions` with the keys to
change. It merges them into the current options and re-renders the mounted
chat in place, so the open conversation, its messages and the input box keep
their state:

```javascript
import {initChatComponent, updateChatOptions} from '@bluesky/chat';

initChatComponent('chat-container', myModelStorage, myConversationStorage, onError,
  {addModelsAllowed: true, showToolCalls: false});

// later, e.g. from the host app's settings screen
updateChatOptions({showToolCalls: true});
```

`showToolCalls` (default `true`) controls whether tool call steps are shown in
the conversation. Hidden tool calls are only left out of the view; they stay in
the conversation and reappear when the option is turned back on. While a turn
is running tools with the option off, the "Thinking..." indicator stays up.

#### Request and tool-loop limits

These options replace constants that used to be hardcoded. Each falls back to
its default when it is missing or not a valid number (numeric strings are
accepted), so a host only passes what it wants to change. The defaults are
exported as `DEFAULT_CHAT_LIMITS`.

| Option | Default | What it limits |
| --- | --- | --- |
| `requestTimeoutMs` | `120000` | Idle time before a request is stopped; `0` turns it off |
| `maxToolRounds` | `20` (OpenAI/Azure), `10` (other endpoints) | Tool-calling rounds in one user turn |
| `maxToolResultChars` | `16000` | Size of one tool result sent to the model; longer ones are cut |
| `toolTurnBudgetChars` | `60000` | Total tool output one user turn may add to the context |
| `maxToolCallsPerTurn` | `20` | Tool calls in one user turn |
| `maxToolImagesPerTurn` | `4` | Images (charts) tools may return in one user turn |
| `keepRecentToolRounds` | `10` | Tool rounds kept in full; older tool output is replaced by a note (Chat Completions endpoints) |
| `attachmentPageChars` | `12000` | Page size of `fetchAttachmentById` for text, code and table data |

The resolved limits are passed to the streaming handler as `callbacks.limits`
(its fifth argument), so a custom handler can honour them too.

#### Message pipeline

Every change made to the conversation's messages on their way into a request
body is in `src/messagePipeline` (see the overview at the top of its
`index.js`): the request stage (drop non-sendable items, inline the current
message's attachments and compact older ones to references, add the system
message), the tool-round stage (append each round, compact old tool output) and
the Responses API encoding.

`updateChatOptions` is also returned by `initChatComponent`. Note that calling
`initChatComponent` again replaces the options wholesale with the ones it is
given.

### Export format

All exports use the following JSON structure:

```json
{
  "format": "bluesky.chat.conversations",
  "version": 1,
  "exportedAt": 1700000000000,
  "conversations": [
    {
      "id": "conv-...",
      "title": "My conversation",
      "createdAt": 1700000000000,
      "updatedAt": 1700000000000,
      "version": 1,
      "messages": [
        { "id": 1, "role": "user", "content": "Hello", "attachments": [] },
        { "id": 2, "role": "assistant", "content": "Hi!", "attachments": [] }
      ]
    }
  ]
}
```

### Fetching a full attachment by ID

The chat component now exposes `window.electronApi.fetchAttachmentById(id)` so a model tool handler can request the full payload for an older attachment reference.

Return shape:

```typescript
type AttachmentLookupResult =
  | { ok: true; id: string; source: 'pending' | 'message'; messageId?: string | number; messageRole?: string; attachment: OutputElement & { id: string | number } }
  | { ok: false; error: string };
```

Example:

```javascript
const result = window.electronApi.fetchAttachmentById('cell-2-output');
if (result.ok) {
  // result.attachment.data contains the full code/chart/table payload
}
```

The importer also accepts a bare conversation object or a bare array of
conversations, which makes the format easy to produce from other tools.

## Integration with Electron

### Setting up the Interface

1. First, include the preload script in your Electron main process:

```javascript
// main.js
const win = new BrowserWindow({
  webPreferences: {
    contextIsolation: true,
    preload: path.join(__dirname, 'preload.js')
  }
});
```

2. Use the preload script (already included in the package):

```javascript
// preload.js is already set up in the package
// It exposes the sendOutputToChat method to the renderer process
// in a secure way using contextBridge
```

3. The Chat component automatically sets up event listeners to handle the output elements.
```

### Using sendOutputToChat Interface

The `sendOutputToChat` function accepts an output element object with the following structure:

```typescript
interface OutputElement {
  type: 'code' | 'chart' | 'table';
  data: string;
  metadata?: {
    language?: string;     // for code blocks
    title?: string;        // for charts
    [key: string]: any;    // additional metadata
  };
}
```

### Custom Output Templates

The chat component supports customizable templates for each type of output attachment. You can provide your own templates to customize how different types of attachments are rendered in the chat.
### System Message

To include a system message in every model request, put its content in
`attachmentTemplates/system.template` before building the library. The file is
preloaded with the other templates; when it is empty (the default), no system
message is sent. It is added only to the outbound API message list, so it is
not rendered in the UI or saved with conversations.

For a runtime override, assign a string (or a function returning one) to
`window.attachmentTemplates.system`.

#### Setting Up Custom Templates

1. Create a directory for your templates (e.g., `templates`)
2. Create template files with `.template` extension for each type you want to customize:
   - `code.template` - for code attachments
   - `chart.template` - for chart attachments
   - `table.template` - for table attachments

3. Pass the templates directory path to the Chat component:
```jsx
<Chat 
  modelStorage={modelStorage} 
  templatesPath="/path/to/your/templates" 
/>
```

#### Template Syntax

Templates use a simple variable substitution syntax with `{{variableName}}`. Available variables depend on the attachment type:

##### Code Templates
```
// code.template example
<pre class="custom-code">
```{{language}}
{{data}}
```
</pre>
```
Available variables:
- `{{language}}` - programming language
- `{{data}}` - code content
- Any additional metadata fields

##### Chart Templates
```
// chart.template example
<div class="chart-wrapper">
  <h3>{{title}}</h3>
  <img src="{{data}}" alt="{{title}}" />
</div>
```
Available variables:
- `{{title}}` - chart title
- `{{data}}` - image data URL
- Any additional metadata fields

##### Table Templates
```
// table.template example
<div class="custom-table">
  {{data}}
</div>
```
Available variables:
- `{{data}}` - table HTML content
- Any additional metadata fields

If a template file is not found, the component will fall back to the default built-in templates.

### Examples

#### Adding Code Output

```javascript
// Example: Adding Python code output
window.electronApi.sendOutputToChat({
  type: 'code',
  data: `
def calculate_mean(numbers):
    return sum(numbers) / len(numbers)

result = calculate_mean([1, 2, 3, 4, 5])
print(f"Mean: {result}")  # Output: Mean: 3.0
  `,
  metadata: {
    language: 'python',
    executionTime: '0.023s'
  }
});
```

#### Adding a Chart

```javascript
// Example: Adding a chart image
window.electronApi.sendOutputToChat({
  type: 'chart',
  data: chartCanvas.toDataURL('image/png'), // Base64 image data
  metadata: {
    title: 'Monthly Sales Distribution',
    type: 'bar-chart',
    dimensions: {
      width: 800,
      height: 400
    }
  }
});
```

#### Adding a Table

```javascript
// Example: Adding an HTML table
window.electronApi.sendOutputToChat({
  type: 'table',
  data: `
    <table>
      <thead>
        <tr>
          <th>Name</th>
          <th>Value</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Item 1</td>
          <td>100</td>
        </tr>
        <tr>
          <td>Item 2</td>
          <td>200</td>
        </tr>
      </tbody>
    </table>
  `,
  metadata: {
    rowCount: 2,
    columnCount: 2,
    dataType: 'sales-data'
  }
});
```

### Real-world Usage Examples

#### Statistical Analysis Output

```javascript
// After running a statistical analysis
function addAnalysisOutput(results) {
  // Add the summary table
  window.electronApi.sendOutputToChat({
    type: 'table',
    data: results.getSummaryTable(),
    metadata: {
      title: 'Statistical Summary',
      analysisType: 'descriptive'
    }
  });

  // Add the distribution plot
  window.electronApi.sendOutputToChat({
    type: 'chart',
    data: results.getDistributionPlot(),
    metadata: {
      title: 'Data Distribution',
      chartType: 'histogram'
    }
  });

  // Add the R/Python code that was executed
  window.electronApi.sendOutputToChat({
    type: 'code',
    data: results.getExecutedCode(),
    metadata: {
      language: 'r',
      executionTime: results.runTime
    }
  });
}
```

#### Interactive Data Analysis

```javascript
// When user performs data transformation
function handleDataTransformation(data, transformation) {
  const result = performTransformation(data, transformation);
  
  // Add the transformation code
  window.electronApi.sendOutputToChat({
    type: 'code',
    data: result.code,
    metadata: {
      language: 'python',
      operation: 'data-transformation'
    }
  });

  // Add the result preview
  window.electronApi.sendOutputToChat({
    type: 'table',
    data: result.getPreviewTable(),
    metadata: {
      title: 'Transformed Data Preview',
      rowCount: result.previewRows,
      totalRows: result.totalRows
    }
  });
}
```

### Behavior Notes

1. **Attachment Lifecycle**:
   - Attachments appear in a pending area above the input field
   - Multiple attachments can be added before sending a message
   - Attachments are automatically cleared after the message is sent
   - Each attachment can be manually removed before sending

2. **Visual Feedback**:
   - Each attachment type has distinct styling
   - Code blocks include syntax highlighting
   - Charts are responsive and maintain aspect ratio
   - Tables are scrollable if they exceed the chat width

3. **Context for AI**:
   - All attachments become part of the message context
   - The AI model receives attachment data and metadata
   - Enables contextual responses based on the attached content

## API Reference

### OutputElement Interface

```typescript
interface OutputElement {
  type: 'code' | 'chart' | 'table';
  data: string;
  metadata?: {
    // Common metadata
    title?: string;
    timestamp?: number;
    
    // Code-specific metadata
    language?: string;
    executionTime?: string;
    
    // Chart-specific metadata
    chartType?: string;
    dimensions?: {
      width: number;
      height: number;
    };
    
    // Table-specific metadata
    rowCount?: number;
    columnCount?: number;
    dataType?: string;
    
    // Custom metadata
    [key: string]: any;
  };
}
```

## Best Practices

1. **Size Considerations**:
   - Optimize chart images before sending
   - Limit table size for better performance
   - Consider paginating large datasets

2. **Error Handling**:
   - Include error states in code outputs
   - Provide fallback content for failed chart renders
   - Validate table HTML for security

3. **Accessibility**:
   - Include alt text for charts
   - Ensure tables have proper headers
   - Maintain readable code formatting

## Contributing

Contributions are welcome! Please read our contributing guidelines and submit pull requests to our repository.

## License

This project is licensed under the MIT License - see the LICENSE file for details.
