# @inferencesh/sdk — ai inference api for javascript & typescript

[![npm version](https://img.shields.io/npm/v/@inferencesh/sdk.svg)](https://www.npmjs.com/package/@inferencesh/sdk)
[![npm downloads](https://img.shields.io/npm/dm/@inferencesh/sdk.svg)](https://www.npmjs.com/package/@inferencesh/sdk)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0+-blue.svg)](https://www.typescriptlang.org/)

official javascript/typescript sdk for [inference.sh](https://inference.sh) — the ai agent runtime for serverless ai inference.

run ai models, build ai agents, and deploy generative ai applications with a simple api. access models including flux, stable diffusion, llms (claude, gpt, gemini), video generation (veo, seedance), and more.

## Installation

```bash
npm install @inferencesh/sdk
# or
yarn add @inferencesh/sdk
# or
pnpm add @inferencesh/sdk
```

## Getting an API Key

Get your API key from the [inference.sh dashboard](https://app.inference.sh/settings/keys).

## Quick Start

```typescript
import { inference, TaskStatusCompleted } from '@inferencesh/sdk';

const client = inference({ apiKey: 'your-api-key' });

// Run a task and wait for the result
const result = await client.tasks.run({
  app: 'your-app',
  input: {
    prompt: 'Hello, world!'
  }
});

if (result.status === TaskStatusCompleted) {
  console.log(result.output);
}
```

## Usage

### Basic Usage

```typescript
import { inference, TaskStatusCompleted } from '@inferencesh/sdk';

const client = inference({ apiKey: 'your-api-key' });

// Wait for result (default behavior)
const result = await client.tasks.run({
  app: 'my-app',
  input: { prompt: 'Generate something amazing' }
});

if (result.status === TaskStatusCompleted) {
  console.log('Output:', result.output);
}
```

### With Setup Parameters

Setup parameters configure the app instance (e.g., model selection). Workers with matching setup are "warm" and skip setup:

```typescript
const result = await client.tasks.run({
  app: 'my-app',
  setup: { model: 'schnell' },  // Setup parameters
  input: { prompt: 'hello' }
});
```

### Fire and Forget

```typescript
// Get task info immediately without waiting
const task = await client.tasks.run(
  { app: 'my-app', input: { prompt: 'hello' } },
  { wait: false }
);

console.log('Task ID:', task.id);
console.log('Status:', task.status);
```

### Real-time Status Updates

By default, the client streams task progress over NDJSON (`/tasks/{id}/stream`) and invokes `onUpdate` as the task changes. Use `onPartialUpdate` when you only need specific fields from a partial stream payload:

```typescript
const result = await client.run(
  { app: 'my-app', input: { prompt: 'hello' } },
  {
    onUpdate: (update) => {
      console.log('Status:', update.status);
      console.log('Progress:', update.logs);
    },
    onPartialUpdate: (update, fields) => {
      console.log('Changed fields:', fields, update.status);
    },
  }
);
```

### Streaming vs Polling

SSE/NDJSON streaming is the default. For edge runtimes that cannot keep long-lived connections open (Convex actions, Cloudflare Workers, etc.), disable streaming and use lightweight status polling instead:

```typescript
const client = inference({
  apiKey: 'your-api-key',
  stream: false,           // poll /tasks/{id}/status instead of streaming
  pollIntervalMs: 2000,    // default: 2000
});

// Per-call override
const result = await client.run(
  { app: 'my-app', input: { prompt: 'hello' } },
  { stream: false, onUpdate: (u) => console.log(u.status) }
);
```

In polling mode, the SDK checks `/tasks/{id}/status` and fetches the full task when the status changes. If that fetch fails after a status transition, `run()` rejects with the underlying error.

### Batch Processing

```typescript
async function processImages(images: string[]) {
  const results = [];

  for (const image of images) {
    const result = await client.tasks.run({
      app: 'image-processor',
      input: { image }
    }, {
      onUpdate: (update) => console.log(`Processing: ${update.status}`)
    });

    results.push(result);
  }

  return results;
}
```

### File Upload

```typescript
// Upload from base64
const file = await client.files.upload('data:image/png;base64,...', {
  filename: 'image.png',
  contentType: 'image/png'
});

// Use the uploaded file in a task
const result = await client.tasks.run({
  app: 'image-app',
  input: { image: file.uri }
});
```

### Cancel a Task

```typescript
const task = await client.tasks.run(
  { app: 'long-running-app', input: {} },
  { wait: false }
);

// Cancel if needed
await client.tasks.cancel(task.id);
```

A `run()` that is waiting on a task rejects with `TaskCancelledError` when the task is cancelled. A task cancelled after its app returned a result ends cancelled and keeps that result as its `output` (billed like any other); it is `null` when the app returned nothing. The task is on the error:

```typescript
import { isTaskCancelledError } from '@inferencesh/sdk';

try {
  const result = await client.tasks.run({ app: 'long-running-app', input: {} });
} catch (error) {
  if (isTaskCancelledError(error) && error.task.output != null) {
    console.log('cancelled, partial result:', error.task.output);
  }
}
```

A failed task rejects with `TaskFailedError` the same way: the task's error as the message and the task on `error.task`.

### Stream Functions (Live Sockets)

A stream function keeps a socket open with its caller for the life of the task: frames go both ways until the caller closes or the app returns. `client.live` starts the task and dials its socket; the run response carries where to dial (`task.socket`).

```typescript
const { task, session } = await client.live(
  { app: 'infsh/voice-loop', function: 'stream', input: { effect: 'robot' } },
  {
    onState: (state) => console.log(state), // connecting → waiting → live → ended
    onBinary: (pcm) => speaker.write(new Int16Array(pcm)),
    onPatch: (patch) => console.log(patch), // e.g. { frames: 120 }
  }
);

session.sendBinary(micFrame);          // one item of the input's binary live field
session.sendPatch({ effect: 'echo' }); // change an ordinary input while it runs
session.close();                       // the function returns and the task completes
await session.ended;
```

The session is `waiting` until the app's first frame (a cold start can take a minute) and gives up if the task ends before then. It dials again with a fresh credential when the relay restarts under it. `client.sockets.open(taskOrId, handlers)` reconnects to a running task's socket, e.g. after a page reload.

What a function's socket carries is in its schemas: a live field is `{"type": "array", "format": "stream", "items": ...}`. `splitLiveSchema(schema)` separates the ordinary fields (the request body) from the live ones, and `pcmFormat(field.media)` reads the sample rate of a PCM audio field.

On Node 18–21 there is no global `WebSocket`: pass one from the `ws` package as `{ webSocket: WebSocket }`.

### Sessions (Stateful Execution)

Sessions allow you to maintain state across multiple task invocations. The worker stays warm between calls, preserving loaded models and in-memory state.

```typescript
// Start a new session
const result = await client.tasks.run({
  app: 'my-stateful-app',
  input: { prompt: 'hello' },
  session: 'new'
});

const sessionId = result.session_id;
console.log('Session ID:', sessionId);

// Continue the session with another call
const result2 = await client.tasks.run({
  app: 'my-stateful-app',
  input: { prompt: 'remember what I said?' },
  session: sessionId
});
```

#### Custom Session Timeout

By default, sessions expire after 60 seconds of inactivity. You can customize this with `session_timeout` (1-3600 seconds):

```typescript
// Create a session with 5-minute idle timeout
const result = await client.tasks.run({
  app: 'my-stateful-app',
  input: { prompt: 'hello' },
  session: 'new',
  session_timeout: 300  // 5 minutes
});

// Session stays alive for 5 minutes after each call
```

**Notes:**
- `session_timeout` is only valid when `session: 'new'`
- Minimum timeout: 1 second
- Maximum timeout: 3600 seconds (1 hour)
- Each successful call resets the idle timer

#### Session management API

Manage sessions directly without running a task:

```typescript
// Inspect a session
const info = await client.sessions.get(sessionId);
console.log(info.status, info.expires_at, info.call_count);

// List active sessions
const sessions = await client.sessions.list();

// Extend idle timeout without a task call (sliding window)
await client.sessions.keepalive(sessionId);

// Release the worker immediately
await client.sessions.end(sessionId);
```

#### Session errors

```typescript
import {
  SessionNotFoundError,
  SessionExpiredError,
  SessionEndedError,
} from '@inferencesh/sdk';

try {
  await client.tasks.run({
    app: 'my-stateful-app',
    input: { prompt: 'hello' },
    session: sessionId,
  });
} catch (error) {
  if (
    error instanceof SessionNotFoundError ||
    error instanceof SessionExpiredError ||
    error instanceof SessionEndedError
  ) {
    // Start a new session and retry
    const result = await client.tasks.run({
      app: 'my-stateful-app',
      input: { prompt: 'hello' },
      session: 'new',
    });
  } else {
    throw error;
  }
}
```

For complete session documentation including error handling, best practices, and advanced patterns, see the [Sessions Developer Guide](https://inference.sh/docs/extend/sessions).

## Agent Chat

Chat with AI agents using `client.agents.create()`.

### Using a Template Agent

Use an existing agent from your workspace by its `namespace/name@shortid`:

```typescript
import { inference } from '@inferencesh/sdk';

const client = inference({ apiKey: 'your-api-key' });

// Create agent from template
const agent = client.agents.create('my-org/assistant@abc123');

// Send a message with streaming
await agent.sendMessage('Hello!', {
  onMessage: (msg) => {
    if (msg.content) {
      for (const c of msg.content) {
        if (c.type === 'text' && c.text) {
          process.stdout.write(c.text);
        }
      }
    }
  }
});

// Clean up
agent.disconnect();
```

### Creating an Ad-Hoc Agent

Create agents on-the-fly without saving to your workspace:

```typescript
import { inference, tool, string } from '@inferencesh/sdk';

const client = inference({ apiKey: 'your-api-key' });

// Create ad-hoc agent (config uses API field names: core_app, system_prompt)
const weatherTool = tool('get_weather')
  .describe('Get current weather')
  .param('city', string('City name'))
  .build();

const agent = client.agents.create({
  core_app: { ref: 'infsh/claude-sonnet-4@abc123' },
  system_prompt: 'You are a helpful assistant.',
  tools: [weatherTool], // only schemas are sent to the API; handlers stay client-side
});

await agent.sendMessage('What is the weather in Paris?', {
  onMessage: (msg) => console.log(msg),
  onToolCall: async (call) => {
    const result = await runMyClientTool(call.name, call.args);
    await agent.submitToolResult(call.id, result);
  },
});
```

For multi-turn chats, the SDK opens the chat stream before sending the next message so updates are not missed. Use `stopChat()` to cancel in-flight generation (`POST /chats/{id}/stop`), and `reset()` to clear the current chat and start fresh.

### Tool builder

Use the fluent builders to define `AgentTool` schemas. Client tools (`tool`) run in your app via `onToolCall`; server-side tools run on inference.sh.

| Builder | Runs on | Description |
|---------|---------|-------------|
| `tool(name)` | Client | Local handler; only the schema is sent to the API |
| `appTool(name, appRef)` | Server | Invoke another inference app |
| `agentTool(name, agentRef)` | Server | Delegate to a sub-agent |
| `httpTool(name, url)` / `callTool(name, url)` | Server | HTTP request with credential injection (preferred over `webhookTool`) |
| `webhookTool(name, url)` | Server | Unsigned webhook (legacy; use `httpTool` for new tools) |
| `mcpTool(name, { server, toolName })` | Server | Call a tool on an MCP server (by slug), signed in with the runner's own connection to the server's provider |
| `internalTools()` | Server | Built-in tools: plan, memory, widget, finish, skills, meta, remote, knowledge, artifact, agent |

```typescript
import {
  inference,
  tool,
  appTool,
  httpTool,
  mcpTool,
  internalTools,
  string,
  CredentialProviderGoogle,
} from '@inferencesh/sdk';

const clientTool = tool('get_weather')
  .describe('Get current weather')
  .param('city', string('City name'))
  .build();

// HTTP tool authenticated with a connected account (token injected server-side)
const gmailSend = httpTool('gmail_send', 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
  .describe('Send an email via Gmail')
  .method('POST')
  .auth({ credential: CredentialProviderGoogle })
  .build();

// API key or bearer auth
const fetchData = httpTool('fetch', 'https://api.example.com/data')
  .method('GET')
  .auth({ apiKey: 'YOUR_KEY', header: 'X-API-Key' }) // default header: X-API-Key
  .header('Accept', 'application/json')
  .build();

const bearerFetch = httpTool('bearer_fetch', 'https://api.example.com')
  .auth({ bearer: 'YOUR_TOKEN' })
  .build();

const imageGen = appTool('generate_image', 'infsh/flux-schnell@abc123')
  .param('prompt', string('Image description'))
  .requireApproval()
  .build();

// MCP server by slug; the runner's connection to its provider signs the call
const mcpSearch = mcpTool('notion_search', { server: 'notion', toolName: 'search' })
  .describe('Search Notion pages')
  .param('query', string('Search query'))
  .build();

const agent = client.agents.create({
  core_app: { ref: 'infsh/claude-sonnet-4@latest' },
  system_prompt: 'You are helpful.',
  tools: [clientTool, gmailSend, imageGen, mcpSearch],
  internal_tools: internalTools().memory().build(),
});
```

`callTool` is an alias for `httpTool`. Run `npx tsx examples/tool-builder.ts` for more schema examples (no API key required).

### Lifecycle hooks

Use `lifecycleHook()` to attach hooks to agent events. Hooks can call a webhook or delegate to another agent as a task:

```typescript
import { inference, lifecycleHook, HookEventTurnStart, HookEventToolCall } from '@inferencesh/sdk';

const client = inference({ apiKey: 'your-api-key' });

const agent = client.agents.create({
  core_app: { ref: 'anthropic/claude-sonnet-5-5@abc' },
  hooks: [
    lifecycleHook(HookEventTurnStart)
      .webhook('https://example.com/on-turn')
      .timeout(10)
      .build(),
    lifecycleHook(HookEventToolCall)
      .task('my-org/approval-agent')
      .async(true)
      .build(),
  ],
});
```

### Queued messages

`sendMessage` automatically queues when the agent is busy processing a previous message. Queued messages appear with a `queued` status until the agent picks them up.

To cancel a queued message before it is processed, use `cancelMessage` on the React provider or `chats.cancelMessage` on the API client:

```typescript
// Via the API client
await client.chats.cancelMessage(messageId);
```

### File attachments

Pass files in `sendMessage` options. `Blob` values are uploaded first; objects with a `uri` (already uploaded via `client.files.upload`) are attached as-is:

```typescript
const uploaded = await client.files.upload(imageBlob, {
  filename: 'photo.png',
  contentType: 'image/png',
});

await agent.sendMessage('Describe this image', {
  files: [imageBlob, uploaded], // Blob uploads; FileDTO reuses uri
  onMessage: (msg) => console.log(msg),
});
```

### Structured Output

Use `output_schema` to get structured JSON responses:

```typescript
const agent = client.agents.create({
  core_app: { ref: 'infsh/claude-sonnet-4@latest' },
  output_schema: {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      sentiment: { type: 'string', enum: ['positive', 'negative', 'neutral'] },
      confidence: { type: 'number' },
    },
    required: ['summary', 'sentiment', 'confidence'],
  },
  internal_tools: { finish: true },
});

const output = await agent.run('Analyze: Great product!');
```

`agent.run()` sends a message with polling (no SSE), waits until the chat is idle, and returns `chat.output` (parsed finish-tool result, or `null` if none).

### Agent Methods

| Method | Description |
|--------|-------------|
| `sendMessage(text, options?)` | Send a message; streams or polls until idle when callbacks or `stream: false` |
| `run(text, options?)` | Send and return structured `chat.output` (always uses polling) |
| `getChat(chatId?)` | Get the current or specified chat (`chat_messages` on the returned chat) |
| `stopChat()` | Stop generation for the current chat (no-op if no active chat) |
| `submitToolResult(toolId, resultOrAction)` | Submit result for a client tool (string or `{action, form_data}`) |
| `startStreaming(options?)` | Manually attach to `/chats/{id}/stream` for the current chat |
| `disconnect()` | Stop active stream/poll connections |
| `reset()` | Disconnect and clear chat state so the next message starts a new chat |

Messages that arrive through a channel integration (Slack, Telegram, a wearable) can carry `channel_context` so the reply is routed back the same way. The API records it on the chat the first time it sees it, so later turns inherit it:

```typescript
await agent.sendMessage(text, {
  channel_context: { channel_type: 'slack', channel_metadata: { channel: 'C123', thread_ts: '1700000000.000100' } },
});
```

## Sandboxes

A sandbox is a box on inference.sh engines you run commands on. `Sandbox` is the handle:

```typescript
import { Sandbox } from '@inferencesh/sdk'; // reads INFERENCE_API_KEY

await using sb = await Sandbox.create({ name: 'build', vcpus: 2 }); // waits until ready; stops at the end of the scope

const r = await sb.run('python3 -c "print(1+1)"');
console.log(r.stdout, r.stderr, r.exitCode, r.ok);
r.check(); // throws CommandError unless it exited 0

await sb.files.write('/work/a.py', "print('hi')"); // string | Uint8Array | Blob
await sb.files.readText('/work/a.py'); // read() returns bytes
await sb.files.list('/work');
await sb.files.delete('/work/a.py');

const p = await sb.run('npm run dev', { background: true, cwd: '/work' });
for await (const chunk of p.output()) process.stdout.write(chunk.text); // { stream, text }
await p.kill();
const done = await p.wait(); // Result with the whole output
```

- `sb.run(cmd, { cwd, env, timeout, stdin, background })`: a string runs through `sh -c`, an array (`['ls', '-la']`) runs as given. `timeout` is seconds. It waits for the sandbox to be ready first.
- `Sandbox.get('build')` finds one by id, remote id or name; `Sandbox.list()` returns all of yours.
- `sb.stop()`, `sb.start()`, `sb.delete()`, `sb.refresh()`; `sb.id`, `sb.name`, `sb.status`.
- `sb.stop()` lets running commands finish, for up to 2 minutes, and refuses new ones meanwhile; `sb.stop({ force: true })` stops at once, ending them. Dispose is a plain stop. `client.sandboxes.stop(id, { force: true })` is the same call.
- `Sandbox.create({ keep: true })` is not stopped on dispose. Without `await using`, call `sb.stop()` yourself.
- Failures throw `SandboxError` (`statusCode` when the API refused); `CommandError` carries the `Result`.
- With an explicit client, pass it last: `Sandbox.create({ name: 'build' }, client)`, `Sandbox.get('build', client)`.
- Logins (egress grants): `Sandbox.create({ credentials: [{ slug: 'github-app' }] })` gives them at create. On a sandbox made already, the owner calls `sb.credentials.add('github-app', { slug: 'gcp', mode: 'ask' })` (the shape create takes; a running box gets them without a restart), `sb.credentials.list()` and `sb.credentials.revoke('gcp')`. Inside the box, with its own token, `sb.credentials.request('gcp')` asks the owner; it never grants, and the answer carries `interrupt_id` while the owner decides.

The id-based layer is `client.sandboxes` (`create`, `get`, `exec`, `startExec`, `waitExec`, `execOutput`, `killExec`, `readFile`, `writeFile`, `importFile`, `exportFile`, `listGrants`, `addGrants`, `revokeGrant`, `requestGrant`, `limits`, ...), returning the API's records. Commands and file transfers run as exec runs that the SDK polls (from 300 ms, backing off to 2 s); no request is held open. A transfer whose run does not exit 0 throws `SandboxTransferError` with the run's stderr.

## API Reference

### `inference(config)`

Creates a new inference client.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `config.apiKey` | `string` | Yes | Your inference.sh API key |
| `config.baseUrl` | `string` | No | Custom API URL (default: `https://api.inference.sh`) |
| `config.stream` | `boolean` | No | Use NDJSON streaming (`true`, default) or status polling (`false`) |
| `config.pollIntervalMs` | `number` | No | Poll interval when `stream: false` (default: `2000`) |
| `config.proxyUrl` | `string` | No | Proxy base URL for frontend apps (keeps API keys server-side) |

### `client.tasks.run(params, options?)`

Runs a task on inference.sh.

**Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `params.app` | `string` | Yes | App identifier (e.g., `'username/app-name'`) |
| `params.input` | `object` | Yes | Input parameters for the app |
| `params.setup` | `object` | No | Setup parameters (affects worker warmth/scheduling) |
| `params.infra` | `string` | No | Infrastructure: `'cloud'` or `'private'` |
| `params.session` | `string` | No | Session ID or `'new'` to start a new session |
| `params.session_timeout` | `number` | No | Session timeout in seconds (1-3600, only with `session: 'new'`) |

**Options:**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `wait` | `boolean` | `true` | Wait for task completion |
| `stream` | `boolean` | client default | Use NDJSON streaming or status polling |
| `pollIntervalMs` | `number` | client default | Poll interval when `stream: false` |
| `onUpdate` | `function` | - | Callback for task updates (full fetch on status change when polling) |
| `onPartialUpdate` | `function` | - | Callback for partial NDJSON stream updates `(task, fields)` |
| `maxReconnects` | `number` | `5` | Max poll retries when `stream: false` |

**Returns:** the completed task. Rejects with `TaskFailedError` when the task fails and `TaskCancelledError` when it is cancelled; both carry the task as `error.task`, so a cancelled task's output (when its app returned one) is `error.task.output`.

### `client.tasks.get(taskId)`

Gets a task by ID.

### `client.tasks.cancel(taskId)`

Cancels a running task.

### `client.files.upload(data, options?)`

Uploads a file to inference.sh.

**Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `data` | `string \| Blob` | Base64 string, data URI, or Blob |
| `options.filename` | `string` | Filename |
| `options.contentType` | `string` | MIME type |
| `options.public` | `boolean` | Make file publicly accessible |

### `client.agents.create(templateOrConfig)` / `client.agent(...)`

Creates an agent instance from a template or ad-hoc configuration. `client.agent(...)` is an alias for `client.agents.create(...)`.

**`sendMessage` options:** `onMessage`, `onChat`, `onToolCall`, `files`, `stream`, `pollIntervalMs`. Client tools with status `awaiting_input` are dispatched once per invocation ID via `onToolCall`.

**Template mode:**
```typescript
const agent = client.agents.create('namespace/name@version');
```

**Ad-hoc mode:**
```typescript
const agent = client.agents.create({
  core_app: { ref: 'infsh/claude-sonnet-4@abc123' },
  system_prompt: 'You are helpful.',
  tools: [...],
});
```

### `client.sessions`

| Method | HTTP | Description |
|--------|------|-------------|
| `get(sessionId)` | `GET /sessions/{id}` | Session metadata (`status`, `expires_at`, `call_count`, …) |
| `list()` | `GET /sessions` | All sessions (empty array if none) |
| `keepalive(sessionId)` | `POST /sessions/{id}/keepalive` | Reset idle expiration |
| `end(sessionId)` | `DELETE /sessions/{id}` | End session and release worker |

### `client.sockets`

| Method | HTTP | Description |
|--------|------|-------------|
| `open(taskOrId, handlers?, options?)` | — | Dial a stream task's socket; returns a `LiveSession` |
| `get(socketId)` | `GET /sockets/{id}` | The socket and what is known of its life |
| `forTask(taskId)` | `POST /sockets/list` | The task's socket, or null |
| `access(socketId)` | `POST /sockets/{id}/access` | A fresh credential for the caller's end |
| `delete(socketId)` | `DELETE /sockets/{id}` | Delete the record |

`client.live(params, handlers?, options?)` is `tasks.run(params, { wait: false })` followed by `sockets.open`.

## Task Status Constants

```typescript
import {
  TaskStatusQueued,
  TaskStatusRunning,
  TaskStatusCompleted,
  TaskStatusFailed,
  TaskStatusCancelled
} from '@inferencesh/sdk';

if (task.status === TaskStatusCompleted) {
  console.log('Done!');
}
```

## Credential Constants

`CredentialDTO` fields (`provider`, `type`, `status`) use typed string unions exported as constants:

```typescript
import type { CredentialDTO } from '@inferencesh/sdk';
import {
  CredentialProviderGoogle,
  CredentialTypeOAuth,
  CredentialStatusConnected,
  CredentialStatusDisconnected,
  CredentialStatusExpired,
  CredentialStatusError,
  RequirementTypeCredential,
  isRequirementsNotMetException,
} from '@inferencesh/sdk';

function isGoogleConnected(credential: CredentialDTO): boolean {
  return (
    credential.provider === CredentialProviderGoogle &&
    credential.status === CredentialStatusConnected
  );
}

// HTTP 412 when an app requires a missing secret, credential, or scope
try {
  await client.run({ app: 'my-app', input: {} });
} catch (error) {
  if (isRequirementsNotMetException(error)) {
    for (const req of error.errors) {
      if (req.type === RequirementTypeCredential && req.action?.provider === CredentialProviderGoogle) {
        // User must connect Google — see https://inference.sh/docs/extend/credentials
      }
    }
  }
}
```

| Constant group | Values |
|----------------|--------|
| `CredentialProvider*` | `google`, `google-sa`, `slack`, `notion`, `github`, `x`, `microsoft`, `salesforce`, `discord`, `gcp`, `reddit` |
| `CredentialType*` | `service_account`, `oauth`, `api_key`, `wif` |
| `CredentialStatus*` | `connected`, `disconnected`, `expired`, `error` |

## Instance Status Constants

Use when working with engine instance APIs (`InstanceDTO.status`):

```typescript
import {
  InstanceStatusCreating,
  InstanceStatusPendingProvider,
  InstanceStatusPending,
  InstanceStatusActive,
  InstanceStatusError,
  InstanceStatusDeleting,
  InstanceStatusDeleted,
} from '@inferencesh/sdk';
```

## Tool Parameter Types

When building `AgentTool` schemas manually (outside the tool builder), use `ToolParamType*` for JSON Schema `type` fields:

```typescript
import {
  ToolParamTypeObject,
  ToolParamTypeString,
  ToolParamTypeInteger,
  ToolParamTypeNumber,
  ToolParamTypeBoolean,
  ToolParamTypeArray,
  ToolParamTypeNull,
} from '@inferencesh/sdk';

const schema = {
  type: ToolParamTypeObject,
  properties: {
    city: { type: ToolParamTypeString, description: 'City name' },
  },
  required: ['city'],
};
```

The fluent tool builder (`string()`, `number()`, `object()`, …) infers these types automatically.

## TypeScript Support

This SDK is written in TypeScript and includes full type definitions. All types are exported:

```typescript
import type {
  Task,
  ApiAppRunRequest,
  RunOptions,
  CredentialDTO,
  AgentTool,
} from '@inferencesh/sdk';
```

## Requirements

- Node.js 18.0.0 or higher
- Modern browsers with `fetch` support

## Development

`src/types.ts` and `src/proxy/endpoints.json` are generated in go/api. Don't edit them by hand.

- `src/types.ts` is gotypegen output from the API's types ([`internal/models/gen/README.md`](https://github.com/inference-sh/api/blob/dev/internal/models/gen/README.md)).
- `src/proxy/endpoints.json` is the server-proxy endpoint list with its scopes, written by the API's `make proxy-endpoints` from the route table (`TestProxyEndpointsManifest`).

The API's `make types` regenerates both and copies them here.

After any dependency change run `make relock`: it regenerates `pnpm-lock.yaml` outside the monorepo workspace, which is the lockfile CI and the publish job install from.

## Releasing

Release from `dev`:

```bash
make patch     # or minor / major
make release
```

- `make patch|minor|major` (`scripts/bump.sh`) bumps the version in `package.json`, the only place it lives (`src/version.ts` imports it), commits, and tags `vX.Y.Z` at HEAD. The current version is read from `package.json`, never from a tag, because this repo also carries `app-v*` tags.
- `make release` refuses to run off `dev` or when HEAD is not tagged with the package version. It pushes `dev` and the tag, opens a `dev` → `main` PR, retries `git push origin HEAD:main` every 15 s for up to 10 minutes until the PR's required checks pass, then runs `gh release create --generate-notes`.

The published release starts `.github/workflows/npm-publish.yml`: Node 24, `pnpm install --frozen-lockfile`, a check that the tag matches `package.json`, `pnpm test`, the build, `check:exports` (every export of the packed tarball loads in plain Node, ESM and require), then `pnpm publish --provenance` under `@inferencesh/sdk` and `@maku-ai/sdk`. Publishing uses npm trusted publishing (OIDC, `id-token: write`); there is no npm token. A name already at the version is skipped, and `@maku-ai/sdk` is skipped with a notice until it exists on npm with this workflow as its trusted publisher.

## resources

- [documentation](https://inference.sh/docs) — getting started guides and api reference
- [blog](https://inference.sh/blog) — tutorials on ai agents, image generation, and more
- [app store](https://app.inference.sh) — browse ai models
- [discord](https://discord.gg/inference) — community support
- [github](https://github.com/inference-sh) — open source projects

## license

MIT © [inference.sh](https://inference.sh)
