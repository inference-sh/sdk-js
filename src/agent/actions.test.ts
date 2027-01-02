import {
  ChatStatusAwaitingInput,
  ChatStatusBusy,
  ChatStatusCompleted,
  ChatStatusIdle,
  AgentRunStateWorking,
  AgentRunStateSubmitted,
  AgentRunStateInputRequired,
  AgentRunStateAuthRequired,
  AgentRunStateCompleted,
  ChatMessageRoleUser,
  ChatMessageStatusReady,
  ToolInvocationStatusAwaitingInput,
  ToolInvocationStatusInProgress,
  ToolTypeClient,
  ChatMessageRoleEvent,
  ChatMessageContentTypeEvent,
  ChatEventTypeHook,
  HookEventToolCall,
  HookHandlerGate,
} from '../types.js';
import type { ActionsContext, AgentChatState, AgentOptions, UpdateManager } from './types.js';
import type { ChatDTO, ChatMessageDTO, AgentRunDTO } from '../types.js';

const workingRun = { state: AgentRunStateWorking } as AgentRunDTO;
const submittedRun = { state: AgentRunStateSubmitted } as AgentRunDTO;
const inputRequiredRun = { state: AgentRunStateInputRequired } as AgentRunDTO;
const authRequiredRun = { state: AgentRunStateAuthRequired } as AgentRunDTO;
const completedRun = { state: AgentRunStateCompleted } as AgentRunDTO;
import { actionsFor, createActions, getClientToolHandlers } from './actions.js';
import { InferenceError } from '../http/errors.js';
import * as agentApi from './api.js';
import { chatReducer, initialState } from './reducer.js';
import { PollManager } from '../http/poll.js';
import { StreamableManager } from '../http/streamable.js';

jest.mock('./api');
jest.mock('../http/streamable');
jest.mock('../http/poll');

const mockAgentApi = agentApi as jest.Mocked<typeof agentApi>;

function makeMessage(overrides: Record<string, unknown> = {}): ChatMessageDTO {
  return {
    id: 'msg-1',
    chat_id: 'chat-full-id-123',
    role: 'assistant',
    content: 'hello',
    ...overrides,
  } as unknown as ChatMessageDTO;
}

/** Let pending promise chains (fetches, resyncs) run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const idleChat = {
  id: 'chat-full-id-123',
  status: ChatStatusIdle,
  active_run: completedRun,
  chat_messages: [],
} as unknown as ChatDTO;

function createTestContext(overrides: Partial<ActionsContext> = {}): {
  ctx: ActionsContext;
  dispatch: jest.Mock;
  setStreamManager: jest.Mock;
} {
  const dispatch = jest.fn();
  let streamManager: UpdateManager | undefined;
  const getStreamManager = (): UpdateManager | undefined => streamManager;
  const setStreamManager = jest.fn((manager: UpdateManager | undefined) => {
    streamManager = manager;
  });

  const adHocConfig: AgentOptions = {
    core_app: { ref: 'openrouter/claude@abc' },
    system_prompt: 'test',
  };

  const ctx: ActionsContext = {
    client: {
      http: {
        request: jest.fn(),
        fetch: jest.fn(),
        getStreamDefault: jest.fn(() => true),
        getPollIntervalMs: jest.fn(() => 50),
      },
      files: { upload: jest.fn() },
    },
    dispatch,
    getState: () => ({ chatId: 'chat-short', messages: [], connectionStatus: 'idle' as const, chat: null }),
    getConfig: () => adHocConfig,
    getChatId: () => 'chat-short',
    getClientToolHandlers: () => new Map(),
    getStreamManager,
    setStreamManager,
    getStreamEnabled: () => true,
    getPollIntervalMs: () => 50,
    callbacks: {},
    ...overrides,
  };

  return { ctx, dispatch, setStreamManager };
}

describe('createActions', () => {
  const chatStream = jest.fn();
  let pollInstances: Array<{
    options: ConstructorParameters<typeof PollManager>[0];
    start: jest.Mock;
    stop: jest.Mock;
  }>;
  let streamInstances: Array<{
    options: ConstructorParameters<typeof StreamableManager>[0];
    addEventListener: jest.Mock;
    start: jest.Mock;
    stop: jest.Mock;
  }>;

  beforeEach(() => {
    jest.clearAllMocks();
    pollInstances = [];
    streamInstances = [];

    (PollManager as jest.Mock).mockImplementation((options) => {
      const instance = {
        options,
        start: jest.fn(),
        stop: jest.fn(),
      };
      pollInstances.push(instance);
      return instance;
    });

    (StreamableManager as jest.Mock).mockImplementation((options) => {
      const instance = {
        options,
        addEventListener: jest.fn(),
        start: jest.fn(),
        stop: jest.fn(),
      };
      streamInstances.push(instance);
      return instance;
    });

    mockAgentApi.fetchChat.mockResolvedValue({
      id: 'chat-full-id-123',
      status: ChatStatusBusy,
      active_run: workingRun,
      chat_messages: [],
    } as unknown as ChatDTO);
    mockAgentApi.fetchMessages.mockResolvedValue([]);
    mockAgentApi.fetchMessagesPage.mockResolvedValue({ items: [], next_cursor: '', has_next: false });
    mockAgentApi.chatStreamRequest.mockReturnValue(chatStream);
    mockAgentApi.sendMessage.mockResolvedValue({
      chatId: 'chat-full-id-123',
      userMessage: makeMessage({ id: 'u1', role: 'user' }),
    });
    mockAgentApi.submitToolResult.mockResolvedValue(undefined);
    mockAgentApi.submitToolError.mockResolvedValue(undefined);
    mockAgentApi.resolveInterrupt.mockResolvedValue({
      id: 'int-1',
      status: 'resolved',
      resolution: 'allow',
      resource_type: 'tool_invocation',
    } as never);
    mockAgentApi.alwaysAllowTool.mockResolvedValue({ rules: [] });
    mockAgentApi.getAlwaysAllowOptions.mockResolvedValue({ options: [], default: '' } as never);
    mockAgentApi.explainTool.mockResolvedValue({ risk_level: 'low', explanation: 'e', reasoning: 'r', risk: 'x' } as never);
    mockAgentApi.setAgent.mockResolvedValue({ chat_id: 'chat-full', agent_id: 'agent-2', agent_version_id: 'version-2' } as never);
    mockAgentApi.updateChatSettings.mockResolvedValue({
      chat_id: 'chat-full', name: 'a chat', visibility: 'private', allow_all_tools: true, disable_hooks: false, memory: {},
    } as never);
    mockAgentApi.cancelMessage.mockResolvedValue(undefined);
    mockAgentApi.uploadFile.mockResolvedValue({
      id: 'file-1',
      uri: 'inf://files/uploaded',
      filename: 'notes.txt',
      content_type: 'text/plain',
    });
  });

  describe('updateMessage (via stream listeners)', () => {
    it('should ignore messages for a different chat when IDs do not prefix-match', async () => {
      const { ctx, dispatch } = createTestContext({ getChatId: () => 'other-chat' });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      onMessage(makeMessage({ chat_id: 'unrelated-chat-id' }));
      expect(dispatch).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'UPDATE_MESSAGE' })
      );
    });

    it('should accept messages when chat_id is a prefix extension of the short chatId', async () => {
      const { ctx, dispatch } = createTestContext({ getChatId: () => 'chat-short' });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-short');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      onMessage(makeMessage({ chat_id: 'chat-short-full-suffix' }));
      expect(dispatch).toHaveBeenCalledWith({
        type: 'UPDATE_MESSAGE',
        payload: expect.objectContaining({ chat_id: 'chat-short-full-suffix' }),
      });
    });

    it('should accept partial SSE updates that omit chat_id', async () => {
      const { ctx, dispatch } = createTestContext({ getChatId: () => 'chat-short' });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-short');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      const partialUpdate = makeMessage({ chat_id: undefined, content: 'streaming chunk' });
      onMessage(partialUpdate);

      expect(dispatch).toHaveBeenCalledWith({
        type: 'UPDATE_MESSAGE',
        payload: expect.objectContaining({ content: 'streaming chunk' }),
      });
    });

    it('should forward display-only event-role hook messages into UPDATE_MESSAGE', async () => {
      const { ctx, dispatch } = createTestContext({ getChatId: () => 'chat-short' });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-short');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      const hook = {
        event: HookEventToolCall,
        handler_type: HookHandlerGate,
        handler: 'policy-gate',
        duration_ms: 7,
      };
      const eventMessage = makeMessage({
        id: 'msg-event',
        chat_id: 'chat-short',
        role: ChatMessageRoleEvent,
        content: [
          {
            type: ChatMessageContentTypeEvent,
            event: { type: ChatEventTypeHook, hook },
          },
        ],
      });
      onMessage(eventMessage);

      expect(dispatch).toHaveBeenCalledWith({
        type: 'UPDATE_MESSAGE',
        payload: expect.objectContaining({
          id: 'msg-event',
          role: 'event',
          content: [
            expect.objectContaining({
              type: 'event',
              event: { type: ChatEventTypeHook, hook },
            }),
          ],
        }),
      });
      expect(mockAgentApi.submitToolResult).not.toHaveBeenCalled();
    });

    it('should run the handler and submit its result when a client tool is available', async () => {
      const handler = jest.fn().mockResolvedValue('tool ok');
      const { ctx } = createTestContext({
        getClientToolHandlers: () => new Map([['my_tool', handler]]),
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      onMessage(
        makeMessage({
          chat_id: 'chat-short',
          tool_invocations: [
            {
              id: 'tool-inv-ok',
              type: ToolTypeClient,
              status: ToolInvocationStatusAwaitingInput,
              function: { name: 'my_tool', arguments: { x: 1 } },
            },
          ],
        })
      );

      await Promise.resolve();

      expect(handler).toHaveBeenCalledWith({ x: 1 });
      expect(mockAgentApi.submitToolResult).toHaveBeenCalledWith(
        ctx.client,
        'tool-inv-ok',
        'tool ok'
      );
    });

    it('should submit attachments when the handler returns { result, attachments }', async () => {
      const ref = { id: 'f1', uri: 'https://cdn/shot.png', filename: 'shot.png', content_type: 'image/png' };
      const handler = jest.fn().mockResolvedValue({ result: 'screenshot taken', attachments: [ref] });
      const { ctx } = createTestContext({
        getClientToolHandlers: () => new Map([['screenshot', handler]]),
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      onMessage(
        makeMessage({
          chat_id: 'chat-short',
          tool_invocations: [
            {
              id: 'tool-inv-shot',
              type: ToolTypeClient,
              status: ToolInvocationStatusInProgress,
              function: { name: 'screenshot', arguments: {} },
            },
          ],
        })
      );

      await Promise.resolve();
      await Promise.resolve();

      expect(mockAgentApi.submitToolResult).toHaveBeenCalledWith(
        ctx.client,
        'tool-inv-shot',
        'screenshot taken',
        [ref]
      );
    });

    it('omits attachments when the handler returns an empty attachments array', async () => {
      const handler = jest.fn().mockResolvedValue({ result: 'no files', attachments: [] });
      const { ctx } = createTestContext({
        getClientToolHandlers: () => new Map([['screenshot', handler]]),
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      onMessage(
        makeMessage({
          chat_id: 'chat-short',
          tool_invocations: [
            {
              id: 'tool-inv-empty-files',
              type: ToolTypeClient,
              status: ToolInvocationStatusInProgress,
              function: { name: 'screenshot', arguments: {} },
            },
          ],
        })
      );

      await Promise.resolve();
      await Promise.resolve();

      expect(mockAgentApi.submitToolResult).toHaveBeenCalledWith(
        ctx.client,
        'tool-inv-empty-files',
        'no files'
      );
      expect(mockAgentApi.submitToolResult).not.toHaveBeenCalledWith(
        ctx.client,
        'tool-inv-empty-files',
        'no files',
        []
      );
    });

    it('sends a client tool result again when the network drops it', async () => {
      jest.useFakeTimers();
      try {
        const handler = jest.fn().mockResolvedValue('tool ok');
        mockAgentApi.submitToolResult
          .mockRejectedValueOnce(new TypeError('Failed to fetch'))
          .mockResolvedValueOnce(undefined);
        const { ctx } = createTestContext({
          getClientToolHandlers: () => new Map([['my_tool', handler]]),
        });
        const { internalActions } = createActions(ctx);

        internalActions.streamChat('chat-full-id-123');
        await Promise.resolve();

        const onMessage = streamInstances[0].addEventListener.mock.calls.find(
          ([event]) => event === 'chat_messages'
        )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

        onMessage(
          makeMessage({
            chat_id: 'chat-short',
            tool_invocations: [
              {
                id: 'tool-inv-retry',
                type: ToolTypeClient,
                status: ToolInvocationStatusInProgress,
                function: { name: 'my_tool', arguments: {} },
              },
            ],
          })
        );

        await jest.advanceTimersByTimeAsync(0);
        expect(mockAgentApi.submitToolResult).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1000);
        expect(mockAgentApi.submitToolResult).toHaveBeenCalledTimes(2);
        expect(mockAgentApi.submitToolResult).toHaveBeenLastCalledWith(ctx.client, 'tool-inv-retry', 'tool ok');
      } finally {
        jest.useRealTimers();
      }
    });

    it('retries a dropped tool result with attachments on the successful attempt', async () => {
      jest.useFakeTimers();
      try {
        const ref = {
          id: 'f1',
          uri: 'https://cdn/shot.png',
          filename: 'shot.png',
          content_type: 'image/png',
        };
        const handler = jest.fn().mockResolvedValue({ result: 'screenshot taken', attachments: [ref] });
        mockAgentApi.submitToolResult
          .mockRejectedValueOnce(Object.assign(new Error('upstream'), { statusCode: 503 }))
          .mockResolvedValueOnce(undefined);
        const { ctx } = createTestContext({
          getClientToolHandlers: () => new Map([['screenshot', handler]]),
        });
        const { internalActions } = createActions(ctx);

        internalActions.streamChat('chat-full-id-123');
        await Promise.resolve();

        const onMessage = streamInstances[0].addEventListener.mock.calls.find(
          ([event]) => event === 'chat_messages'
        )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

        onMessage(
          makeMessage({
            chat_id: 'chat-short',
            tool_invocations: [
              {
                id: 'tool-inv-retry-files',
                type: ToolTypeClient,
                status: ToolInvocationStatusInProgress,
                function: { name: 'screenshot', arguments: {} },
              },
            ],
          })
        );

        await jest.advanceTimersByTimeAsync(0);
        expect(mockAgentApi.submitToolResult).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1000);
        expect(mockAgentApi.submitToolResult).toHaveBeenCalledTimes(2);
        expect(mockAgentApi.submitToolResult).toHaveBeenLastCalledWith(
          ctx.client,
          'tool-inv-retry-files',
          'screenshot taken',
          [ref]
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('retries on HTTP 408 request timeouts', async () => {
      jest.useFakeTimers();
      try {
        const handler = jest.fn().mockResolvedValue('tool ok');
        mockAgentApi.submitToolResult
          .mockRejectedValueOnce(Object.assign(new Error('gateway timeout'), { statusCode: 408 }))
          .mockResolvedValueOnce(undefined);
        const { ctx } = createTestContext({
          getClientToolHandlers: () => new Map([['my_tool', handler]]),
        });
        const { internalActions } = createActions(ctx);

        internalActions.streamChat('chat-full-id-123');
        await Promise.resolve();

        const onMessage = streamInstances[0].addEventListener.mock.calls.find(
          ([event]) => event === 'chat_messages'
        )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

        onMessage(
          makeMessage({
            chat_id: 'chat-short',
            tool_invocations: [
              {
                id: 'tool-inv-408',
                type: ToolTypeClient,
                status: ToolInvocationStatusInProgress,
                function: { name: 'my_tool', arguments: {} },
              },
            ],
          })
        );

        await jest.advanceTimersByTimeAsync(0);
        expect(mockAgentApi.submitToolResult).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1000);
        expect(mockAgentApi.submitToolResult).toHaveBeenCalledTimes(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it('retries on HTTP 429 rate limits', async () => {
      jest.useFakeTimers();
      try {
        const handler = jest.fn().mockResolvedValue('tool ok');
        mockAgentApi.submitToolResult
          .mockRejectedValueOnce(Object.assign(new Error('slow down'), { statusCode: 429 }))
          .mockResolvedValueOnce(undefined);
        const { ctx } = createTestContext({
          getClientToolHandlers: () => new Map([['my_tool', handler]]),
        });
        const { internalActions } = createActions(ctx);

        internalActions.streamChat('chat-full-id-123');
        await Promise.resolve();

        const onMessage = streamInstances[0].addEventListener.mock.calls.find(
          ([event]) => event === 'chat_messages'
        )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

        onMessage(
          makeMessage({
            chat_id: 'chat-short',
            tool_invocations: [
              {
                id: 'tool-inv-429',
                type: ToolTypeClient,
                status: ToolInvocationStatusInProgress,
                function: { name: 'my_tool', arguments: {} },
              },
            ],
          })
        );

        await jest.advanceTimersByTimeAsync(0);
        expect(mockAgentApi.submitToolResult).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1000);
        expect(mockAgentApi.submitToolResult).toHaveBeenCalledTimes(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not send a refused client tool result again', async () => {
      jest.useFakeTimers();
      try {
        const handler = jest.fn().mockResolvedValue('tool ok');
        mockAgentApi.submitToolResult.mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode: 404 }));
        const { ctx } = createTestContext({
          getClientToolHandlers: () => new Map([['my_tool', handler]]),
        });
        const { internalActions } = createActions(ctx);

        internalActions.streamChat('chat-full-id-123');
        await Promise.resolve();

        const onMessage = streamInstances[0].addEventListener.mock.calls.find(
          ([event]) => event === 'chat_messages'
        )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

        onMessage(
          makeMessage({
            chat_id: 'chat-short',
            tool_invocations: [
              {
                id: 'tool-inv-refused',
                type: ToolTypeClient,
                status: ToolInvocationStatusInProgress,
                function: { name: 'my_tool', arguments: {} },
              },
            ],
          })
        );

        await jest.advanceTimersByTimeAsync(60_000);
        expect(mockAgentApi.submitToolResult).toHaveBeenCalledTimes(1);
      } finally {
        jest.useRealTimers();
      }
    });

    it('should dispatch client tool handlers when status is in_progress', async () => {
      const handler = jest.fn().mockResolvedValue('in progress ok');
      const { ctx } = createTestContext({
        getClientToolHandlers: () => new Map([['my_tool', handler]]),
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      onMessage(
        makeMessage({
          chat_id: 'chat-short',
          tool_invocations: [
            {
              id: 'tool-inv-progress',
              type: ToolTypeClient,
              status: ToolInvocationStatusInProgress,
              function: { name: 'my_tool', arguments: { y: 2 } },
            },
          ],
        })
      );

      await Promise.resolve();

      expect(handler).toHaveBeenCalledWith({ y: 2 });
      expect(mockAgentApi.submitToolResult).toHaveBeenCalledWith(
        ctx.client,
        'tool-inv-progress',
        'in progress ok'
      );
    });

    it('fails the call when a client tool handler throws', async () => {
      const handler = jest.fn().mockRejectedValue(new Error('handler boom'));
      const { ctx } = createTestContext({
        getClientToolHandlers: () => new Map([['my_tool', handler]]),
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      onMessage(
        makeMessage({
          chat_id: 'chat-short',
          tool_invocations: [
            {
              id: 'tool-inv-err',
              type: ToolTypeClient,
              status: ToolInvocationStatusAwaitingInput,
              function: { name: 'my_tool', arguments: {} },
            },
          ],
        })
      );

      await new Promise((resolve) => setImmediate(resolve));

      expect(mockAgentApi.submitToolError).toHaveBeenCalledWith(
        ctx.client,
        'tool-inv-err',
        expect.stringContaining('handler boom')
      );
    });

    it('fails the call when a client tool has no handler', async () => {
      const { ctx } = createTestContext({
        getClientToolHandlers: () =>
          new Map([['other_tool', jest.fn().mockResolvedValue('ok')]]),
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      onMessage(
        makeMessage({
          chat_id: 'chat-short',
          tool_invocations: [
            {
              id: 'tool-missing-handler',
              type: ToolTypeClient,
              status: ToolInvocationStatusAwaitingInput,
              function: { name: 'missing_tool', arguments: {} },
            },
          ],
        })
      );

      await Promise.resolve();

      expect(mockAgentApi.submitToolError).toHaveBeenCalledWith(
        ctx.client,
        'tool-missing-handler',
        expect.stringContaining('not available')
      );
      expect(mockAgentApi.submitToolResult).not.toHaveBeenCalled();
    });

    it('fails the call when a handler returns { error }', async () => {
      const { ctx } = createTestContext({
        getClientToolHandlers: () =>
          new Map([['missing_tool', jest.fn().mockResolvedValue({ error: 'node "x" does not exist' })]]),
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      onMessage(
        makeMessage({
          chat_id: 'chat-short',
          tool_invocations: [
            {
              id: 'tool-handler-error',
              type: ToolTypeClient,
              status: ToolInvocationStatusAwaitingInput,
              function: { name: 'missing_tool', arguments: {} },
            },
          ],
        })
      );

      await Promise.resolve();
      await Promise.resolve();

      expect(mockAgentApi.submitToolError).toHaveBeenCalledWith(
        ctx.client,
        'tool-handler-error',
        'node "x" does not exist'
      );
      expect(mockAgentApi.submitToolResult).not.toHaveBeenCalled();
    });
  });

  describe('streamChat', () => {
    it('should use PollManager when streaming is disabled', async () => {
      const { ctx } = createTestContext({
        getStreamEnabled: () => false,
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      expect(PollManager).toHaveBeenCalled();
      expect(StreamableManager).not.toHaveBeenCalled();
      expect(pollInstances[0].options.pollFunction).toBeDefined();
      expect(pollInstances[0].start).toHaveBeenCalled();
    });

    it('polling refetches on a status change, and on updated_at only while awaiting input (a card answered elsewhere)', async () => {
      const { ctx } = createTestContext({ getStreamEnabled: () => false });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await flush();
      const poller = pollInstances[0];
      mockAgentApi.fetchChat.mockClear();

      // Mid-turn every message moves updated_at: one refetch for the status,
      // none for the updated_at moves.
      await poller.options.onData?.({ status: ChatStatusBusy, updated_at: '2026-12-31T10:00:00Z' } as never);
      expect(mockAgentApi.fetchChat).toHaveBeenCalledTimes(1);
      await poller.options.onData?.({ status: ChatStatusBusy, updated_at: '2026-12-31T10:00:01Z' } as never);
      await poller.options.onData?.({ status: ChatStatusBusy, updated_at: '2026-12-31T10:00:02Z' } as never);
      expect(mockAgentApi.fetchChat).toHaveBeenCalledTimes(1);

      // The status changing refetches.
      const asked = { status: ChatStatusAwaitingInput, updated_at: '2026-12-31T10:00:03Z' };
      await poller.options.onData?.(asked as never);
      expect(mockAgentApi.fetchChat).toHaveBeenCalledTimes(2);

      // Nothing moved: no refetch.
      await poller.options.onData?.({ ...asked } as never);
      expect(mockAgentApi.fetchChat).toHaveBeenCalledTimes(2);

      // The card was answered in another tab: still awaiting input (another
      // card waits), updated_at moved.
      await poller.options.onData?.({ ...asked, updated_at: '2026-12-31T10:00:05Z' } as never);
      expect(mockAgentApi.fetchChat).toHaveBeenCalledTimes(3);

      await poller.options.onData?.({ status: ChatStatusIdle, updated_at: '2026-12-31T10:00:05Z' } as never);
      expect(mockAgentApi.fetchChat).toHaveBeenCalledTimes(4);
    });

    it('should stop an existing stream manager before starting a new connection', async () => {
      const { ctx, dispatch } = createTestContext();
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const firstManager = streamInstances[0];
      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      expect(firstManager.stop).toHaveBeenCalled();
      expect(streamInstances).toHaveLength(2);
      expect(streamInstances[1].start).toHaveBeenCalled();
      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'connecting',
      });
    });

    it('should dispatch streaming status when the stream manager starts', async () => {
      const onStatusChange = jest.fn();
      const { ctx, dispatch } = createTestContext({ callbacks: { onStatusChange } });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      streamInstances[0].options.onStart?.();

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'streaming',
      });
      expect(onStatusChange).toHaveBeenCalledWith('streaming');
    });

    it('should ignore DeltaEvent.end completion frames that carry no delta payload', async () => {
      const { ctx, dispatch } = createTestContext();
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onDelta = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'delta'
      )?.[1] as (evt: { delta?: Record<string, unknown>; seq: number; end?: string; resource_id?: string }) => void;

      onDelta({ delta: { response: 'partial' }, seq: 1, resource_id: 'msg-1' });
      onDelta({ seq: 2, end: 'msg-1' });

      const deltaTokens = dispatch.mock.calls.filter(
        ([action]) => action.type === 'DELTA_TOKEN'
      );
      expect(deltaTokens).toHaveLength(1);
      expect(deltaTokens[0][0].payload).toEqual({
        messageId: 'msg-1',
        output: { response: 'partial' },
      });
    });
  });

  describe('stopStream', () => {
    it('should clear the manager ref before stop so onEnd does not double-dispatch idle', async () => {
      const { ctx, dispatch, setStreamManager } = createTestContext();
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const manager = streamInstances[0];
      internalActions.stopStream();

      expect(setStreamManager).toHaveBeenCalledWith(undefined);
      expect(manager.stop).toHaveBeenCalled();

      manager.options.onEnd?.();
      const idleDispatches = dispatch.mock.calls.filter(
        ([action]) =>
          action.type === 'SET_CONNECTION_STATUS' && action.payload === 'idle'
      );
      // Only the explicit stopStream dispatch, not a second from onEnd
      expect(idleDispatches).toHaveLength(1);
    });

    it('should refetch the chat when the stream ends and go idle when the turn is over', async () => {
      const onStatusChange = jest.fn();
      const { ctx, dispatch, setStreamManager } = createTestContext({ callbacks: { onStatusChange } });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await flush();
      mockAgentApi.fetchChat.mockResolvedValueOnce(idleChat);

      streamInstances[0].options.onEnd?.();
      await flush();

      expect(mockAgentApi.fetchChat).toHaveBeenCalledTimes(2);
      expect(dispatch).toHaveBeenCalledWith({ type: 'UPDATE_CHAT', payload: idleChat });
      expect(dispatch).toHaveBeenLastCalledWith({ type: 'SET_CONNECTION_STATUS', payload: 'idle' });
      expect(onStatusChange).toHaveBeenLastCalledWith('idle');
      expect(setStreamManager).toHaveBeenLastCalledWith(undefined);
      expect(pollInstances).toHaveLength(0);
    });

    it('should poll until idle when the stream ends while the chat is still busy', async () => {
      const onTurnEnd = jest.fn();
      const { ctx: baseCtx } = createTestContext();
      const request = jest.fn().mockResolvedValue({ data: { status: ChatStatusIdle } });
      const { ctx, dispatch, setStreamManager } = createTestContext({
        callbacks: { onTurnEnd },
        client: { ...baseCtx.client, http: { ...baseCtx.client.http, request } },
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await flush();
      // The refetch still shows the run working.
      streamInstances[0].options.onEnd?.();
      await flush();

      expect(pollInstances).toHaveLength(1);
      const poller = pollInstances[0];
      expect(setStreamManager).toHaveBeenLastCalledWith(poller);

      mockAgentApi.fetchChat.mockResolvedValueOnce(idleChat);
      await poller.options.onData?.({ status: ChatStatusIdle });

      expect(onTurnEnd).toHaveBeenCalledTimes(1);
      expect(poller.stop).toHaveBeenCalled();
      expect(setStreamManager).toHaveBeenLastCalledWith(undefined);
      expect(dispatch).toHaveBeenLastCalledWith({ type: 'SET_CONNECTION_STATUS', payload: 'idle' });
    });

    it('should clear the manager ref before poll stop so onStop does not double-dispatch idle', async () => {
      const onStatusChange = jest.fn();
      const { ctx, dispatch, setStreamManager } = createTestContext({
        getStreamEnabled: () => false,
        callbacks: { onStatusChange },
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const manager = pollInstances[0];
      internalActions.stopStream();

      expect(setStreamManager).toHaveBeenCalledWith(undefined);
      expect(manager.stop).toHaveBeenCalled();

      manager.options.onStop?.();
      const idleDispatches = dispatch.mock.calls.filter(
        ([action]) =>
          action.type === 'SET_CONNECTION_STATUS' && action.payload === 'idle'
      );
      expect(idleDispatches).toHaveLength(1);
      expect(onStatusChange).toHaveBeenCalledWith('idle');
    });

    it('should reset to idle when poll transport stops unexpectedly with manager still set', async () => {
      const onStatusChange = jest.fn();
      const { ctx, dispatch } = createTestContext({
        getStreamEnabled: () => false,
        callbacks: { onStatusChange },
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      pollInstances[0].options.onStop?.();

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'idle',
      });
      expect(onStatusChange).toHaveBeenCalledWith('idle');
    });
  });

  describe('stream and poll error callbacks', () => {
    it('should forward the error the stream gave up with to onError and mark the connection failed', async () => {
      const onError = jest.fn();
      const { ctx, dispatch } = createTestContext({ callbacks: { onError } });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await flush();

      const streamError = new Error('stream connection lost');
      streamInstances[0].options.onError?.(streamError);

      expect(onError).toHaveBeenCalledWith(streamError);
      expect(dispatch).toHaveBeenCalledWith({ type: 'SET_CONNECTION_STATUS', payload: 'error' });
      expect(dispatch).toHaveBeenCalledWith({ type: 'SET_ERROR', payload: 'stream connection lost' });
    });

    it('should forward poll manager errors to onError callback', async () => {
      const onError = jest.fn();
      const { ctx } = createTestContext({
        getStreamEnabled: () => false,
        callbacks: { onError },
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const pollError = new Error('poll transport failed');
      pollInstances[0].options.onError?.(pollError);

      expect(onError).toHaveBeenCalledWith(pollError);
    });
  });

  // A message sent while the agent waits ends the wait, so the server takes it
  // up (queued -> ready) within about 100 ms of storing it.
  describe('a queued message taken up at once', () => {
    const busyChat = (status: string | null) => ({
      ...idleChat,
      status: ChatStatusBusy,
      active_run: workingRun,
      chat_messages: status ? [makeMessage({ id: 'u1', chat_id: 'chat-short-full', role: ChatMessageRoleUser, content: [], status })] : [],
    }) as unknown as ChatDTO;

    /** A context whose state is the real reducer's. */
    const withState = (overrides: Partial<ActionsContext> = {}) => {
      let state: AgentChatState = { ...initialState, chatId: 'chat-short' };
      const made = createTestContext({
        dispatch: (action) => { state = chatReducer(state, action); },
        getState: () => state,
        ...overrides,
      });
      return { ...made, statusOf: (id: string) => state.messages.find((m) => m.id === id)?.status };
    };

    it('is read again once the first stream connects', async () => {
      const { ctx, statusOf } = withState();
      mockAgentApi.fetchChat.mockResolvedValueOnce(busyChat('queued'));
      createActions(ctx).internalActions.streamChat('chat-full-id-123');
      await flush();
      expect(statusOf('u1')).toBe('queued');

      // Taken up after the fetch and before the stream was open: no event.
      mockAgentApi.fetchChat.mockResolvedValueOnce(busyChat('ready'));
      await streamInstances[0].options.onConnect?.();
      expect(statusOf('u1')).toBe('ready');
    });

    it('an idle chat is not read twice on open', async () => {
      const { ctx } = withState();
      mockAgentApi.fetchChat.mockResolvedValueOnce(idleChat);
      createActions(ctx).internalActions.streamChat('chat-full-id-123');
      await flush();
      await streamInstances[0].options.onConnect?.();
      expect(mockAgentApi.fetchChat).toHaveBeenCalledTimes(1);
    });

    it('polling: a send response older than the last refetch does not put it back in the queue', async () => {
      const { ctx, statusOf } = withState({ getStreamEnabled: () => false });
      const { internalActions, publicActions } = createActions(ctx);
      mockAgentApi.fetchChat.mockResolvedValueOnce(busyChat(null));
      internalActions.streamChat('chat-full-id-123');
      await flush();

      let respond!: (v: unknown) => void;
      mockAgentApi.sendMessage.mockReturnValueOnce(new Promise((r) => { respond = r; }) as never);
      const sending = publicActions.sendMessage('hello');
      mockAgentApi.fetchChat.mockResolvedValueOnce(busyChat('ready'));
      await pollInstances[0].options.onData?.({ status: ChatStatusBusy, updated_at: '2027-01-02T07:05:54Z' } as never);
      expect(statusOf('u1')).toBe('ready');

      respond({ chatId: 'chat-full-id-123', userMessage: busyChat('queued').chat_messages![0] });
      await sending;
      expect(statusOf('u1')).toBe('ready');
    });

    it('polling: while a message shows as queued, updated_at moving refetches', async () => {
      const { ctx, statusOf } = withState({ getStreamEnabled: () => false });
      createActions(ctx).internalActions.streamChat('chat-full-id-123');
      await flush();
      const poll = (at: string) => pollInstances[0].options.onData?.({ status: ChatStatusBusy, updated_at: at } as never);
      mockAgentApi.fetchChat.mockClear();
      mockAgentApi.fetchChat.mockResolvedValueOnce(busyChat('queued'));
      await poll('2027-01-02T07:05:54Z');
      expect(statusOf('u1')).toBe('queued');

      mockAgentApi.fetchChat.mockResolvedValueOnce(busyChat('ready'));
      await poll('2027-01-02T07:05:55Z');
      expect(statusOf('u1')).toBe('ready');

      // Nothing queued: the turn's own messages do not refetch.
      await poll('2027-01-02T07:05:56Z');
      expect(mockAgentApi.fetchChat).toHaveBeenCalledTimes(2);
    });
  });

  describe('stream reconnect', () => {
    const listener = <E,>(event: string) =>
      streamInstances[0].addEventListener.mock.calls.find(([name]) => name === event)?.[1] as (data: E) => void;

    it('should open the chat stream with reconnect on', async () => {
      const { ctx } = createTestContext();
      createActions(ctx).internalActions.streamChat('chat-full-id-123');
      await flush();

      expect(streamInstances[0].options.reconnect).toBe(true);
    });

    it('should show connecting while the stream waits to retry', async () => {
      const onStatusChange = jest.fn();
      const { ctx, dispatch } = createTestContext({ callbacks: { onStatusChange } });
      createActions(ctx).internalActions.streamChat('chat-full-id-123');
      await flush();
      jest.spyOn(console, 'warn').mockImplementation(() => {});

      streamInstances[0].options.onRetry?.(new TypeError('network error'), 1, 1000);

      expect(dispatch).toHaveBeenLastCalledWith({ type: 'SET_CONNECTION_STATUS', payload: 'connecting' });
      expect(onStatusChange).toHaveBeenLastCalledWith('connecting');
    });

    it('should refetch on reconnect so a turn that finished while disconnected ends', async () => {
      const onTurnEnd = jest.fn();
      const { ctx, dispatch } = createTestContext({ callbacks: { onTurnEnd } });
      createActions(ctx).internalActions.streamChat('chat-full-id-123');
      await flush();
      expect(onTurnEnd).not.toHaveBeenCalled();

      // The run completed and the final message landed while the stream was down.
      const final = makeMessage({ id: 'msg-final', chat_id: 'chat-short-full', status: ChatMessageStatusReady });
      const finished = { ...idleChat, chat_messages: [final] } as ChatDTO;
      mockAgentApi.fetchChat.mockResolvedValueOnce(finished);

      await streamInstances[0].options.onReconnect?.(1);

      expect(mockAgentApi.fetchChat).toHaveBeenCalledTimes(2);
      expect(dispatch).toHaveBeenCalledWith({ type: 'SET_CONNECTION_STATUS', payload: 'streaming' });
      expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'UPDATE_MESSAGE', payload: final }));
      expect(dispatch).toHaveBeenLastCalledWith({ type: 'UPDATE_CHAT', payload: finished });
      expect(onTurnEnd).toHaveBeenCalledTimes(1);
      expect(onTurnEnd).toHaveBeenCalledWith(finished);
    });

    it('should drop partial delta text on reconnect', async () => {
      const { ctx, dispatch } = createTestContext();
      createActions(ctx).internalActions.streamChat('chat-full-id-123');
      await flush();
      const onDelta = listener<{ delta: Record<string, unknown>; seq: number; resource_id: string }>('delta');

      onDelta({ delta: { response: 'Hel' }, seq: 1, resource_id: 'msg-1' });
      await streamInstances[0].options.onReconnect?.(1);
      onDelta({ delta: { response: 'lo' }, seq: 2, resource_id: 'msg-1' });

      expect(dispatch).toHaveBeenLastCalledWith({
        type: 'DELTA_TOKEN',
        payload: { messageId: 'msg-1', output: { response: 'lo' } },
      });
    });

    it('should fall back to polling when the stream gives up mid-turn', async () => {
      const onError = jest.fn();
      const { ctx, dispatch, setStreamManager } = createTestContext({ callbacks: { onError } });
      createActions(ctx).internalActions.streamChat('chat-full-id-123');
      await flush();
      jest.spyOn(console, 'warn').mockImplementation(() => {});

      const error = new TypeError('network error');
      streamInstances[0].options.onError?.(error);
      streamInstances[0].options.onEnd?.();
      await flush();

      expect(dispatch).toHaveBeenCalledWith({ type: 'SET_CONNECTION_STATUS', payload: 'error' });
      expect(dispatch).toHaveBeenCalledWith({ type: 'SET_ERROR', payload: 'network error' });
      expect(onError).toHaveBeenCalledWith(error);
      expect(pollInstances).toHaveLength(1);
      expect(setStreamManager).toHaveBeenLastCalledWith(pollInstances[0]);
      expect(pollInstances[0].start).toHaveBeenCalled();
    });

    it('should keep the error status when the stream gives up and the chat is idle', async () => {
      const { ctx, dispatch } = createTestContext();
      createActions(ctx).internalActions.streamChat('chat-full-id-123');
      await flush();
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      mockAgentApi.fetchChat.mockResolvedValueOnce(idleChat);

      streamInstances[0].options.onError?.(new Error('HTTP 404: gone'));
      streamInstances[0].options.onEnd?.();
      await flush();

      expect(pollInstances).toHaveLength(0);
      const statuses = dispatch.mock.calls
        .filter(([action]) => action.type === 'SET_CONNECTION_STATUS')
        .map(([action]) => action.payload);
      expect(statuses[statuses.length - 1]).toBe('error');
    });

    it('should ignore a stopped stream: no resync, status or polling after stopStream', async () => {
      const onStatusChange = jest.fn();
      const { ctx, dispatch } = createTestContext({ callbacks: { onStatusChange } });
      const { internalActions } = createActions(ctx);
      internalActions.streamChat('chat-full-id-123');
      await flush();
      const { options } = streamInstances[0];

      internalActions.stopStream();
      dispatch.mockClear();
      onStatusChange.mockClear();
      options.onRetry?.(new Error('late'), 1, 1000);
      await options.onReconnect?.(1);
      options.onError?.(new Error('late'));
      options.onEnd?.();
      await flush();

      expect(dispatch).not.toHaveBeenCalled();
      expect(onStatusChange).not.toHaveBeenCalled();
      expect(mockAgentApi.fetchChat).toHaveBeenCalledTimes(1);
      expect(pollInstances).toHaveLength(0);
    });

    it('should not apply a resync that returns after switching to another chat', async () => {
      const { ctx, dispatch } = createTestContext();
      const { internalActions } = createActions(ctx);
      internalActions.streamChat('chat-full-id-123');
      await flush();
      const { options } = streamInstances[0];

      let resolveFetch!: (chat: ChatDTO) => void;
      mockAgentApi.fetchChat.mockReturnValueOnce(new Promise((resolve) => { resolveFetch = resolve; }));
      const resync = options.onReconnect?.(1);
      internalActions.streamChat('chat-other');
      await flush();
      dispatch.mockClear();

      resolveFetch(idleChat);
      await resync;

      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'UPDATE_CHAT' }));
    });

    it('should not open a stream when stopped while the initial chat fetch is in flight', async () => {
      const { ctx } = createTestContext();
      const { internalActions } = createActions(ctx);
      internalActions.streamChat('chat-full-id-123');
      internalActions.stopStream();
      await flush();

      expect(streamInstances).toHaveLength(0);
    });
  });

  describe('publicActions.sendMessage', () => {
    it('should call onChatCreated and start streaming for a new chat', async () => {
      const onChatCreated = jest.fn();
      const { ctx } = createTestContext({
        getChatId: () => null,
        callbacks: { onChatCreated },
      });
      const { publicActions } = createActions(ctx);

      await publicActions.sendMessage('hello');

      expect(onChatCreated).toHaveBeenCalledWith('chat-full-id-123');
      expect(mockAgentApi.chatStreamRequest).toHaveBeenCalledWith(expect.anything(), 'chat-full-id-123');
      expect(StreamableManager).toHaveBeenCalledWith(
        expect.objectContaining({ request: chatStream })
      );
    });

    it.each([
      ['no stream', undefined, true],
      ['polling', PollManager, true],
      ['an SSE stream', StreamableManager, false],
    ])('with %s, shows the sent message from the POST response: %s', async (_, Manager, shown) => {
      const { ctx, dispatch, setStreamManager } = createTestContext();
      if (Manager) setStreamManager(Object.create(Manager.prototype) as UpdateManager);
      await createActions(ctx).publicActions.sendMessage('hello');
      const sent = { type: 'UPDATE_MESSAGE', payload: expect.objectContaining({ id: 'u1' }) };
      if (shown) expect(dispatch).toHaveBeenCalledWith(sent);
      else expect(dispatch).not.toHaveBeenCalledWith(sent);
    });

    it('should reset connection status when the API returns no result', async () => {
      mockAgentApi.sendMessage.mockResolvedValueOnce(null);
      const onStatusChange = jest.fn();
      const { ctx, dispatch } = createTestContext({
        callbacks: { onStatusChange },
      });
      const { publicActions } = createActions(ctx);

      await publicActions.sendMessage('hello');

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'idle',
      });
      expect(onStatusChange).toHaveBeenCalledWith('idle');
    });

    it('should dispatch error state when sendMessage throws', async () => {
      mockAgentApi.sendMessage.mockRejectedValueOnce(new Error('send failed'));
      const onError = jest.fn();
      const { ctx, dispatch } = createTestContext({ callbacks: { onError } });
      const { publicActions } = createActions(ctx);

      await publicActions.sendMessage('hello');

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'error',
      });
      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_ERROR',
        payload: 'send failed',
      });
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'send failed' }));
    });

    it('should ignore whitespace-only messages', async () => {
      const { ctx } = createTestContext();
      const { publicActions } = createActions(ctx);

      await publicActions.sendMessage('   ');

      expect(mockAgentApi.sendMessage).not.toHaveBeenCalled();
    });

    it('should no-op when agent config is missing', async () => {
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
      const { ctx, dispatch } = createTestContext({ getConfig: () => null });
      const { publicActions } = createActions(ctx);

      await publicActions.sendMessage('hello');

      expect(mockAgentApi.sendMessage).not.toHaveBeenCalled();
      expect(dispatch).not.toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'streaming',
      });
      expect(consoleError).toHaveBeenCalledWith('[AgentSDK] No agent config provided');
      consoleError.mockRestore();
    });

    it('should not restart streaming when a stream manager already exists', async () => {
      const existingManager = { stop: jest.fn(), start: jest.fn() };
      const { ctx } = createTestContext({
        getChatId: () => 'chat-short',
        getStreamManager: () => existingManager as unknown as UpdateManager,
      });
      const { publicActions } = createActions(ctx);

      await publicActions.sendMessage('follow-up');

      expect(mockAgentApi.sendMessage).toHaveBeenCalled();
      expect(StreamableManager).not.toHaveBeenCalled();
    });
  });

  describe('delta stream listener', () => {
    function getDeltaListener() {
      return streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'delta'
      )?.[1] as (evt: {
        delta?: Record<string, unknown> | null;
        seq: number;
        resource_id?: string;
      }) => void;
    }

    function getChatMessageListener() {
      return streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (message: ChatMessageDTO) => void;
    }

    function lastDeltaTokenPayload(mockDispatch: jest.Mock) {
      return mockDispatch.mock.calls
        .filter(([action]) => action.type === 'DELTA_TOKEN')
        .map(([action]) => action.payload)
        .slice(-1)[0];
    }

    it('should register a delta listener and dispatch per-message DELTA_TOKEN actions', async () => {
      const { ctx, dispatch } = createTestContext();
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      expect(streamInstances[0].addEventListener).toHaveBeenCalledWith('delta', expect.any(Function));

      const onDelta = getDeltaListener();
      onDelta({ delta: { response: 'Hel' }, seq: 1, resource_id: 'msg-1' });
      onDelta({ delta: { response: 'lo' }, seq: 2, resource_id: 'msg-1' });

      expect(dispatch).toHaveBeenCalledWith({
        type: 'DELTA_TOKEN',
        payload: { messageId: 'msg-1', output: { response: 'Hel' } },
      });
      expect(dispatch).toHaveBeenCalledWith({
        type: 'DELTA_TOKEN',
        payload: { messageId: 'msg-1', output: { response: 'Hello' } },
      });
    });

    it('should keep per-message accumulators independent', async () => {
      const { ctx, dispatch } = createTestContext();
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onDelta = getDeltaListener();
      onDelta({ delta: { response: 'first' }, seq: 1, resource_id: 'msg-1' });
      onDelta({ delta: { response: 'second' }, seq: 2, resource_id: 'msg-2' });

      const payloads = dispatch.mock.calls
        .filter(([action]) => action.type === 'DELTA_TOKEN')
        .map(([action]) => action.payload);

      expect(payloads).toContainEqual({
        messageId: 'msg-1',
        output: { response: 'first' },
      });
      expect(payloads).toContainEqual({
        messageId: 'msg-2',
        output: { response: 'second' },
      });
    });

    it('should ignore delta events without a delta payload', async () => {
      const { ctx, dispatch } = createTestContext();
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onDelta = getDeltaListener();
      onDelta(null as never);
      onDelta({ seq: 1 });
      onDelta({ delta: null, seq: 2 });

      expect(dispatch).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'DELTA_TOKEN' })
      );
    });

    it('should not leak the previous message text into a tool-call-only turn', async () => {
      const { ctx, dispatch } = createTestContext();
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onDelta = getDeltaListener();
      onDelta({ delta: { response: 'Answer to the first question.' }, seq: 1, resource_id: 'msg-1' });
      onDelta({
        delta: {
          response: '',
          tool_calls: [
            {
              index: 0,
              id: 'call_1',
              type: 'function',
              function: { name: 'search', arguments: '{"q"' },
            },
          ],
        },
        seq: 2,
        resource_id: 'msg-2',
      });

      const lastPayload = lastDeltaTokenPayload(dispatch);
      expect(lastPayload?.messageId).toBe('msg-2');
      expect(lastPayload?.output.response).toBe('');
      expect(lastPayload?.output.tool_calls?.[0]?.function?.arguments).toBe('{"q"');
    });

    it('should drop deltas that omit resource_id instead of guessing a target', async () => {
      const { ctx, dispatch } = createTestContext();
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onDelta = getDeltaListener();
      const onChatMessage = getChatMessageListener();

      onDelta({ delta: { response: 'Answer to the first question.' }, seq: 1, resource_id: 'msg-1' });
      onChatMessage(
        makeMessage({ id: 'msg-2', role: 'assistant', content: '' }) as ChatMessageDTO
      );
      onDelta({
        delta: {
          response: '',
          tool_calls: [
            {
              index: 0,
              id: 'call_1',
              type: 'function',
              function: { name: 'search', arguments: '{"q"' },
            },
          ],
        },
        seq: 2,
      });

      expect(dispatch).not.toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'DELTA_TOKEN',
          payload: expect.objectContaining({ messageId: undefined }),
        })
      );
      expect(lastDeltaTokenPayload(dispatch)?.messageId).toBe('msg-1');
    });

    it('should release the per-message accumulator when the message reaches a terminal status', async () => {
      const { ctx, dispatch } = createTestContext();
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onDelta = getDeltaListener();
      const onChatMessage = getChatMessageListener();

      onDelta({ delta: { response: 'partial' }, seq: 1, resource_id: 'msg-1' });
      onChatMessage(
        makeMessage({
          id: 'msg-1',
          role: 'assistant',
          status: ChatMessageStatusReady,
        }) as ChatMessageDTO
      );
      onDelta({ delta: { response: 'fresh' }, seq: 2, resource_id: 'msg-1' });

      const lastPayload = lastDeltaTokenPayload(dispatch);
      expect(lastPayload?.messageId).toBe('msg-1');
      expect(lastPayload?.output.response).toBe('fresh');
    });
  });

  describe('streamChat error handling', () => {
    it('should reset to idle when initial fetchChat fails', async () => {
      mockAgentApi.fetchChat.mockRejectedValueOnce(new Error('fetch failed'));
      const onStatusChange = jest.fn();
      const { ctx, dispatch } = createTestContext({ callbacks: { onStatusChange } });
      const { internalActions } = createActions(ctx);

      await internalActions.streamChat('chat-full-id-123');

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'idle',
      });
      expect(onStatusChange).toHaveBeenCalledWith('idle');
      expect(StreamableManager).not.toHaveBeenCalled();
    });

    it('should dispatch UPDATE_CHAT when chats stream events arrive', async () => {
      const onStatusChange = jest.fn();
      const { ctx, dispatch } = createTestContext({ callbacks: { onStatusChange } });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onChat = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chats'
      )?.[1] as (chat: ChatDTO) => void;

      onChat({ id: 'chat-full-id-123', status: ChatStatusBusy, active_run: workingRun } as unknown as ChatDTO);

      expect(dispatch).toHaveBeenCalledWith({
        type: 'UPDATE_CHAT',
        payload: expect.objectContaining({ status: ChatStatusBusy }),
      });
      expect(onStatusChange).toHaveBeenCalledWith('streaming');
    });
  });

  // The provider retires its actions when its client is replaced (another key,
  // another account) or it unmounts. Work the old client still has in flight
  // must not land in the state now shown for the new client.
  describe('retire', () => {
    const lateChat = {
      id: 'chat-full-id-123',
      status: ChatStatusIdle,
      chat_messages: [makeMessage({ content: 'previous account data' })],
    } as unknown as ChatDTO;

    function deferFetchChat(): (chat: ChatDTO) => void {
      let resolve!: (chat: ChatDTO) => void;
      mockAgentApi.fetchChat.mockImplementationOnce(() => new Promise<ChatDTO>((r) => { resolve = r; }));
      return (chat) => resolve(chat);
    }

    it('drops a poll fetch that lands after the client was replaced', async () => {
      const onStatusChange = jest.fn();
      const onError = jest.fn();
      const { ctx, dispatch, setStreamManager } = createTestContext({
        getStreamEnabled: () => false,
        callbacks: { onStatusChange, onError },
      });
      const { internalActions, retire } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await flush();
      expect(pollInstances).toHaveLength(1);

      const resolveFetch = deferFetchChat();
      const pending = pollInstances[0].options.onData?.({ status: ChatStatusBusy });
      retire();
      dispatch.mockClear();
      onStatusChange.mockClear();
      setStreamManager.mockClear();

      resolveFetch(lateChat);
      await pending;
      await flush();

      expect(dispatch).not.toHaveBeenCalled();
      expect(onStatusChange).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
      expect(setStreamManager).not.toHaveBeenCalled();
    });

    it('drops a poll fetch that lands after the stream was stopped', async () => {
      const { ctx, dispatch } = createTestContext({ getStreamEnabled: () => false });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await flush();

      const resolveFetch = deferFetchChat();
      const pending = pollInstances[0].options.onData?.({ status: ChatStatusBusy });
      internalActions.stopStream();
      dispatch.mockClear();

      resolveFetch(lateChat);
      await pending;

      expect(dispatch).not.toHaveBeenCalled();
    });

    it('drops a poll fetch that lands after switching to another chat', async () => {
      const { ctx, dispatch } = createTestContext({
        getStreamEnabled: () => false,
        getChatId: () => 'chat-a',
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-a');
      await flush();
      expect(pollInstances).toHaveLength(1);

      const resolveFetch = deferFetchChat();
      const pending = pollInstances[0].options.onData?.({ status: ChatStatusBusy });
      internalActions.setChatId('chat-b');
      await flush();
      dispatch.mockClear();

      resolveFetch(lateChat);
      await pending;
      await flush();

      expect(dispatch).not.toHaveBeenCalled();
    });

    it('drops a send that lands after the client was replaced and opens no stream', async () => {
      const onChatCreated = jest.fn();
      const { ctx, dispatch, setStreamManager } = createTestContext({
        getChatId: () => null,
        callbacks: { onChatCreated },
      });
      const { publicActions, retire } = createActions(ctx);

      let resolveSend!: (v: Awaited<ReturnType<typeof agentApi.sendMessage>>) => void;
      mockAgentApi.sendMessage.mockImplementationOnce(() => new Promise((r) => { resolveSend = r; }));
      const pending = publicActions.sendMessage('hi');
      retire();
      dispatch.mockClear();
      setStreamManager.mockClear();

      resolveSend({ chatId: 'chat-new', userMessage: makeMessage({ id: 'u1', role: 'user' }) });
      await pending;
      await flush();

      expect(dispatch).not.toHaveBeenCalled();
      expect(onChatCreated).not.toHaveBeenCalled();
      expect(setStreamManager).not.toHaveBeenCalled();
      expect(StreamableManager).not.toHaveBeenCalled();
      expect(mockAgentApi.fetchChat).not.toHaveBeenCalled();
    });

    it('refuses API calls through retired actions instead of using the old client', async () => {
      const { ctx } = createTestContext();
      const { publicActions, retire } = createActions(ctx);
      retire();

      await expect(publicActions.uploadFile(new File(['x'], 'x.txt'))).rejects.toThrow(/replaced client/);
      expect(mockAgentApi.uploadFile).not.toHaveBeenCalled();
      expect(() => publicActions.listRunInterrupts('run-1')).toThrow(/replaced client/);
      expect(mockAgentApi.listRunInterrupts).not.toHaveBeenCalled();
    });

    it('leaves the stream ref to the new actions', () => {
      const { ctx, setStreamManager } = createTestContext();
      const { internalActions, retire } = createActions(ctx);
      retire();
      // The new client's actions own the shared ref now.
      const newManager = { start: jest.fn(), stop: jest.fn() };
      ctx.setStreamManager(newManager as unknown as UpdateManager);
      setStreamManager.mockClear();

      internalActions.stopStream();
      internalActions.streamChat('chat-full-id-123');

      expect(newManager.stop).not.toHaveBeenCalled();
      expect(setStreamManager).not.toHaveBeenCalled();
      expect(StreamableManager).not.toHaveBeenCalled();
    });

    it('works again after activate (a StrictMode remount of the same actions)', async () => {
      const { ctx } = createTestContext();
      const { publicActions, retire, activate } = createActions(ctx);
      retire();
      activate();
      const file = new File(['x'], 'x.txt');

      await publicActions.uploadFile(file);
      expect(mockAgentApi.uploadFile).toHaveBeenLastCalledWith(ctx.client, file);
    });
  });

  describe('pollChat', () => {
    it('should dispatch streaming status when the poll manager starts', async () => {
      const onStatusChange = jest.fn();
      const { ctx, dispatch } = createTestContext({
        getStreamEnabled: () => false,
        callbacks: { onStatusChange },
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      pollInstances[0].options.onStart?.();

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'streaming',
      });
      expect(onStatusChange).toHaveBeenCalledWith('streaming');
    });

    it('should fetch full chat when poll status changes', async () => {
      const { ctx: baseCtx } = createTestContext({ getStreamEnabled: () => false });
      const { ctx } = createTestContext({
        getStreamEnabled: () => false,
        client: {
          ...baseCtx.client,
          http: { ...baseCtx.client.http, request: jest.fn().mockResolvedValue({ status: ChatStatusBusy }) },
        },
      });
      const { internalActions } = createActions(ctx);

      mockAgentApi.fetchChat
        .mockResolvedValueOnce({
          id: 'chat-full-id-123',
          status: ChatStatusBusy,
          chat_messages: [],
        } as unknown as ChatDTO)
        .mockResolvedValueOnce({
          id: 'chat-full-id-123',
          status: ChatStatusBusy,
          chat_messages: [makeMessage()],
        } as unknown as ChatDTO);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      await pollInstances[0].options.onData?.({ status: 'idle' });
      await Promise.resolve();

      expect(mockAgentApi.fetchChat).toHaveBeenCalledTimes(2);
    });

    it('should call onError when poll fetch fails', async () => {
      const onError = jest.fn();
      const { ctx: baseCtx } = createTestContext({ getStreamEnabled: () => false });
      const { ctx } = createTestContext({
        getStreamEnabled: () => false,
        callbacks: { onError },
        client: {
          ...baseCtx.client,
          http: { ...baseCtx.client.http, request: jest.fn().mockResolvedValue({ status: ChatStatusBusy }) },
        },
      });
      const { internalActions } = createActions(ctx);

      mockAgentApi.fetchChat
        .mockResolvedValueOnce({
          id: 'chat-full-id-123',
          status: ChatStatusBusy,
          chat_messages: [],
        } as unknown as ChatDTO)
        .mockRejectedValueOnce(new Error('poll fetch failed'));

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      await pollInstances[0].options.onData?.({ status: 'idle' });
      await Promise.resolve();

      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'poll fetch failed' }));
    });

    it('should not refetch chat when poll status is unchanged', async () => {
      const { ctx: baseCtx } = createTestContext({ getStreamEnabled: () => false });
      const { ctx } = createTestContext({
        getStreamEnabled: () => false,
        client: {
          ...baseCtx.client,
          http: { ...baseCtx.client.http, request: jest.fn().mockResolvedValue({ status: ChatStatusBusy }) },
        },
      });
      const { internalActions } = createActions(ctx);

      mockAgentApi.fetchChat.mockResolvedValue({
        id: 'chat-full-id-123',
        status: ChatStatusBusy,
        chat_messages: [],
      } as unknown as ChatDTO);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      await pollInstances[0].options.onData?.({ status: ChatStatusBusy });
      await Promise.resolve();
      const fetchCountAfterFirst = mockAgentApi.fetchChat.mock.calls.length;

      await pollInstances[0].options.onData?.({ status: ChatStatusBusy });
      await Promise.resolve();

      expect(mockAgentApi.fetchChat).toHaveBeenCalledTimes(fetchCountAfterFirst);
    });

    it('should dispatch client tools from poll path when status changes', async () => {
      const handler = jest.fn().mockResolvedValue('poll ok');
      const toolMessage = makeMessage({
        chat_id: 'chat-short',
        tool_invocations: [
          {
            id: 'tool-inv-poll',
            type: ToolTypeClient,
            status: ToolInvocationStatusInProgress,
            function: { name: 'my_tool', arguments: { y: 2 } },
          },
        ],
      });

      const { ctx: baseCtx } = createTestContext({
        getStreamEnabled: () => false,
        getClientToolHandlers: () => new Map([['my_tool', handler]]),
      });
      const { ctx } = createTestContext({
        getStreamEnabled: () => false,
        getClientToolHandlers: () => new Map([['my_tool', handler]]),
        client: {
          ...baseCtx.client,
          http: {
            ...baseCtx.client.http,
            request: jest.fn().mockResolvedValue({ status: ChatStatusBusy }),
          },
        },
      });
      const { internalActions } = createActions(ctx);

      mockAgentApi.fetchChat
        .mockResolvedValueOnce({
          id: 'chat-full-id-123',
          status: ChatStatusBusy,
          chat_messages: [],
        } as unknown as ChatDTO)
        .mockResolvedValueOnce({
          id: 'chat-full-id-123',
          status: ChatStatusBusy,
          chat_messages: [toolMessage],
        } as unknown as ChatDTO);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      await pollInstances[0].options.onData?.({ status: 'idle' });
      await new Promise((resolve) => setImmediate(resolve));

      expect(handler).toHaveBeenCalledWith({ y: 2 });
      expect(mockAgentApi.submitToolResult).toHaveBeenCalledWith(
        ctx.client,
        'tool-inv-poll',
        'poll ok'
      );
    });
  });

  describe('client tool deduplication', () => {
    it('should isolate deduplication per createActions instance', async () => {
      const handlerA = jest.fn().mockResolvedValue('from-a');
      const handlerB = jest.fn().mockResolvedValue('from-b');

      const ctxA = createTestContext({
        getChatId: () => 'chat-a',
        getClientToolHandlers: () => new Map([['my_tool', handlerA]]),
      });
      const ctxB = createTestContext({
        getChatId: () => 'chat-b',
        getClientToolHandlers: () => new Map([['my_tool', handlerB]]),
      });

      const { internalActions: actionsA } = createActions(ctxA.ctx);
      const { internalActions: actionsB } = createActions(ctxB.ctx);

      actionsA.streamChat('chat-a-full');
      actionsB.streamChat('chat-b-full');
      await Promise.resolve();

      const onMessageA = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;
      const onMessageB = streamInstances[1].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      const sharedInvocationId = 'tool-inv-shared';
      const toolPayload = {
        tool_invocations: [
          {
            id: sharedInvocationId,
            type: ToolTypeClient,
            status: ToolInvocationStatusInProgress,
            function: { name: 'my_tool', arguments: {} },
          },
        ],
      };

      onMessageA(makeMessage({ chat_id: 'chat-a', ...toolPayload }));
      onMessageB(makeMessage({ chat_id: 'chat-b', ...toolPayload }));
      await new Promise((resolve) => setImmediate(resolve));

      expect(handlerA).toHaveBeenCalledTimes(1);
      expect(handlerB).toHaveBeenCalledTimes(1);
      expect(mockAgentApi.submitToolResult).toHaveBeenCalledTimes(2);
    });

    it('should not submit the same client tool invocation twice', async () => {
      const handler = jest.fn().mockResolvedValue('ok');
      const { ctx } = createTestContext({
        getClientToolHandlers: () => new Map([['my_tool', handler]]),
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      const toolMessage = makeMessage({
        chat_id: 'chat-short',
        tool_invocations: [
          {
            id: 'tool-inv-dup',
            type: ToolTypeClient,
            status: ToolInvocationStatusAwaitingInput,
            function: { name: 'my_tool', arguments: {} },
          },
        ],
      });

      onMessage(toolMessage);
      onMessage(toolMessage);
      await new Promise((resolve) => setImmediate(resolve));

      expect(handler).toHaveBeenCalledTimes(1);
      expect(mockAgentApi.submitToolResult).toHaveBeenCalledTimes(1);
    });

    it('should clear dedup on sendMessage so the same tool invocation can dispatch on a new turn', async () => {
      const handler = jest.fn().mockResolvedValue('ok');
      const { ctx } = createTestContext({
        getChatId: () => 'chat-short',
        getClientToolHandlers: () => new Map([['my_tool', handler]]),
      });
      const { publicActions, internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      const toolMessage = makeMessage({
        chat_id: 'chat-short',
        tool_invocations: [
          {
            id: 'tool-inv-turn',
            type: ToolTypeClient,
            status: ToolInvocationStatusAwaitingInput,
            function: { name: 'my_tool', arguments: {} },
          },
        ],
      });

      onMessage(toolMessage);
      await new Promise((resolve) => setImmediate(resolve));
      expect(handler).toHaveBeenCalledTimes(1);

      await publicActions.sendMessage('follow-up');

      onMessage(toolMessage);
      await new Promise((resolve) => setImmediate(resolve));

      expect(handler).toHaveBeenCalledTimes(2);
      expect(mockAgentApi.submitToolResult).toHaveBeenCalledTimes(2);
    });
  });

  describe('publicActions lifecycle', () => {
    it('uploadFile should delegate to the API layer', async () => {
      const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
      const { ctx } = createTestContext();
      const { publicActions } = createActions(ctx);

      const result = await publicActions.uploadFile(file);

      expect(mockAgentApi.uploadFile).toHaveBeenCalledWith(ctx.client, file);
      expect(result).toEqual(
        expect.objectContaining({ uri: 'inf://files/uploaded', filename: 'notes.txt' })
      );
    });

    it('reset should stop stream and dispatch RESET', async () => {
      const { ctx, dispatch } = createTestContext();
      const { publicActions } = createActions(ctx);

      await publicActions.sendMessage('hello');
      publicActions.reset();

      expect(dispatch).toHaveBeenCalledWith({ type: 'RESET' });
    });

    it('stopGeneration should call stopChat when chatId exists', async () => {
      const { ctx } = createTestContext({ getChatId: () => 'chat-short' });
      const { publicActions } = createActions(ctx);

      publicActions.stopGeneration();

      expect(mockAgentApi.stopChat).toHaveBeenCalledWith(ctx.client, 'chat-short');
    });

    it('stopGeneration should no-op when there is no chatId', () => {
      const { ctx } = createTestContext({ getChatId: () => null });
      const { publicActions } = createActions(ctx);

      publicActions.stopGeneration();

      expect(mockAgentApi.stopChat).not.toHaveBeenCalled();
    });

    it('submitToolResult should set error state when API fails', async () => {
      mockAgentApi.submitToolResult.mockRejectedValueOnce(new Error('submit failed'));
      const onError = jest.fn();
      const { ctx, dispatch } = createTestContext({ callbacks: { onError } });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.submitToolResult('inv-1', 'result')).rejects.toThrow(
        'submit failed'
      );

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'error',
      });
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'submit failed' }));
    });

    it('clearError should reset error and connection status to idle', () => {
      const { ctx, dispatch } = createTestContext();
      const { publicActions } = createActions(ctx);

      publicActions.clearError();

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_ERROR',
        payload: undefined,
      });
      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'idle',
      });
    });
    it('reset should allow the same client tool invocation to dispatch again', async () => {
      const handler = jest.fn().mockResolvedValue('ok');
      const { ctx } = createTestContext({
        getClientToolHandlers: () => new Map([['my_tool', handler]]),
      });
      const { publicActions, internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onMessage = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      const toolMessage = makeMessage({
        chat_id: 'chat-short',
        tool_invocations: [
          {
            id: 'tool-inv-reset',
            type: ToolTypeClient,
            status: ToolInvocationStatusAwaitingInput,
            function: { name: 'my_tool', arguments: {} },
          },
        ],
      });

      onMessage(toolMessage);
      await new Promise((resolve) => setImmediate(resolve));
      expect(handler).toHaveBeenCalledTimes(1);

      publicActions.reset();
      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onMessageAfterReset = streamInstances[1].addEventListener.mock.calls.find(
        ([event]) => event === 'chat_messages'
      )?.[1] as (msg: ReturnType<typeof makeMessage>) => void;

      onMessageAfterReset(toolMessage);
      await new Promise((resolve) => setImmediate(resolve));

      expect(handler).toHaveBeenCalledTimes(2);
      expect(mockAgentApi.submitToolResult).toHaveBeenCalledTimes(2);
    });
  });

  describe('HIL tool actions', () => {
    // A chat whose state carries the pending approval interrupt of a call.
    const chatAwaiting = (toolInvocationId: string, interruptId: string) => ({
      chatId: 'chat-short', messages: [], connectionStatus: 'idle' as const,
      chat: {
        id: 'chat-short',
        active_run: { id: 'run-1' },
        pending_interrupts: [{ id: interruptId, run_id: 'run-1', chat_id: 'chat-short', reason: 'tool_approval', status: 'pending', resource_id: toolInvocationId, resource_type: 'tool_invocation' }],
      } as never,
    });

    it("approveTool resolves the call's interrupt with allow", async () => {
      const { ctx } = createTestContext({ getState: () => chatAwaiting('inv-approve', 'int-approve') });
      const { publicActions } = createActions(ctx);

      await publicActions.approveTool('inv-approve');

      expect(mockAgentApi.resolveInterrupt).toHaveBeenCalledWith(ctx.client, 'int-approve', 'allow');
      expect(mockAgentApi.listRunInterrupts).not.toHaveBeenCalled();
    });

    it("rejectTool resolves the call's interrupt with deny and the reason", async () => {
      const { ctx } = createTestContext({ getState: () => chatAwaiting('inv-reject', 'int-reject') });
      const { publicActions } = createActions(ctx);

      await publicActions.rejectTool('inv-reject', 'unsafe');

      expect(mockAgentApi.resolveInterrupt).toHaveBeenCalledWith(ctx.client, 'int-reject', 'deny', 'unsafe');
    });

    it("approveTool reads the run's interrupts when the chat state has not caught up", async () => {
      const state = chatAwaiting('inv-other', 'int-other');
      mockAgentApi.listRunInterrupts.mockResolvedValueOnce([
        { id: 'int-late', run_id: 'run-1', reason: 'tool_approval', status: 'pending', resource_id: 'inv-late' },
      ] as never);
      const { ctx } = createTestContext({ getState: () => state });
      const { publicActions } = createActions(ctx);

      await publicActions.approveTool('inv-late');

      expect(mockAgentApi.listRunInterrupts).toHaveBeenCalledWith(ctx.client, 'run-1');
      expect(mockAgentApi.resolveInterrupt).toHaveBeenCalledWith(ctx.client, 'int-late', 'allow');
    });

    it('approveTool refuses a call that is not awaiting approval', async () => {
      mockAgentApi.listRunInterrupts.mockResolvedValueOnce([] as never);
      const onError = jest.fn();
      const { ctx } = createTestContext({ getState: () => chatAwaiting('inv-other', 'int-other'), callbacks: { onError } });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.approveTool('inv-gone')).rejects.toThrow('Tool call inv-gone is not awaiting approval');

      expect(mockAgentApi.resolveInterrupt).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalled();
    });

    it('alwaysAllowTool should no-op without a chatId', async () => {
      const { ctx } = createTestContext({ getChatId: () => null });
      const { publicActions } = createActions(ctx);

      await publicActions.alwaysAllowTool('inv-allow', 'my_tool');

      expect(mockAgentApi.alwaysAllowTool).not.toHaveBeenCalled();
    });

    it('updateChatSettings should no-op without a chatId', async () => {
      const { ctx } = createTestContext({ getChatId: () => null });
      const { publicActions } = createActions(ctx);

      await publicActions.updateChatSettings({ allow_all_tools: true });

      expect(mockAgentApi.updateChatSettings).not.toHaveBeenCalled();
    });

    it('updateChatSettings should send the settings and merge the settings it returns', async () => {
      const { ctx, dispatch } = createTestContext({ getChatId: () => 'chat-short' });
      const { publicActions } = createActions(ctx);

      await publicActions.updateChatSettings({ allow_all_tools: true });

      expect(mockAgentApi.updateChatSettings).toHaveBeenCalledWith(ctx.client, 'chat-short', { allow_all_tools: true });
      expect(dispatch).toHaveBeenCalledWith({
        type: 'MERGE_CHAT_SETTINGS',
        payload: { chat_id: 'chat-full', name: 'a chat', visibility: 'private', allow_all_tools: true, disable_hooks: false, memory: {} },
      });
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'SET_CHAT' }));
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'UPDATE_CHAT' }));
    });

    it('updateChatSettings should dispatch MERGE_CHAT_SETTINGS with strictness from the API', async () => {
      mockAgentApi.updateChatSettings.mockResolvedValueOnce({
        chat_id: 'chat-full',
        name: 'a chat',
        visibility: 'private',
        allow_all_tools: false,
        disable_hooks: false,
        memory: {},
        strictness: 'strict',
      } as never);
      const { ctx, dispatch } = createTestContext({ getChatId: () => 'chat-short' });
      const { publicActions } = createActions(ctx);

      await publicActions.updateChatSettings({ strictness: 'strict' });

      expect(mockAgentApi.updateChatSettings).toHaveBeenCalledWith(ctx.client, 'chat-short', { strictness: 'strict' });
      expect(dispatch).toHaveBeenCalledWith({
        type: 'MERGE_CHAT_SETTINGS',
        payload: expect.objectContaining({ strictness: 'strict' }),
      });
    });

    it('updateChatSettings should dispatch MERGE_CHAT_SETTINGS without strictness when the API clears it', async () => {
      mockAgentApi.updateChatSettings.mockResolvedValueOnce({
        chat_id: 'chat-full',
        name: 'a chat',
        visibility: 'private',
        allow_all_tools: false,
        disable_hooks: false,
        memory: {},
      } as never);
      const { ctx, dispatch } = createTestContext({ getChatId: () => 'chat-short' });
      const { publicActions } = createActions(ctx);

      await publicActions.updateChatSettings({ allow_all_tools: false });

      const merge = dispatch.mock.calls.find(([action]) => action.type === 'MERGE_CHAT_SETTINGS')?.[0];
      expect(merge?.payload).toEqual({
        chat_id: 'chat-full',
        name: 'a chat',
        visibility: 'private',
        allow_all_tools: false,
        disable_hooks: false,
        memory: {},
      });
      expect(merge?.payload).not.toHaveProperty('strictness');
    });

    it('updateChatSettings should rethrow on API failure', async () => {
      mockAgentApi.updateChatSettings.mockRejectedValueOnce(new Error('settings update failed'));
      const { ctx } = createTestContext({ getChatId: () => 'chat-short' });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.updateChatSettings({ allow_all_tools: true })).rejects.toThrow('settings update failed');
    });

    it('switchAgent should hand the chat to the agent and merge the agent it returns', async () => {
      const { ctx, dispatch } = createTestContext({ getChatId: () => 'chat-short' });
      const { publicActions } = createActions(ctx);

      await publicActions.switchAgent('okaris/editor');

      expect(mockAgentApi.setAgent).toHaveBeenCalledWith(ctx.client, 'chat-short', 'okaris/editor');
      expect(dispatch).toHaveBeenCalledWith({
        type: 'MERGE_CHAT_AGENT',
        payload: { chat_id: 'chat-full', agent_id: 'agent-2', agent_version_id: 'version-2' },
      });
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'SET_CHAT' }));
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'UPDATE_CHAT' }));
    });

    it('switchAgent should rethrow a refusal', async () => {
      mockAgentApi.setAgent.mockRejectedValueOnce(new Error('a chat can switch only to agents that run on inference'));
      const { ctx, dispatch } = createTestContext({ getChatId: () => 'chat-short' });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.switchAgent('okaris/claude')).rejects.toThrow('switch only');

      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'MERGE_CHAT_AGENT' }));
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'SET_CHAT' }));
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'UPDATE_CHAT' }));
    });

    it('updateChatSettings should not invoke setChat lifecycle hooks', async () => {
      const onStatusChange = jest.fn();
      const onTurnEnd = jest.fn();
      const { ctx } = createTestContext({
        getChatId: () => 'chat-short',
        callbacks: { onStatusChange, onTurnEnd },
      });
      const { publicActions } = createActions(ctx);

      await publicActions.updateChatSettings({ allow_all_tools: true });

      expect(onStatusChange).not.toHaveBeenCalled();
      expect(onTurnEnd).not.toHaveBeenCalled();
    });

    it('switchAgent should not invoke setChat lifecycle hooks', async () => {
      const onStatusChange = jest.fn();
      const onTurnEnd = jest.fn();
      const { ctx } = createTestContext({
        getChatId: () => 'chat-short',
        callbacks: { onStatusChange, onTurnEnd },
      });
      const { publicActions } = createActions(ctx);

      await publicActions.switchAgent('okaris/editor');

      expect(onStatusChange).not.toHaveBeenCalled();
      expect(onTurnEnd).not.toHaveBeenCalled();
    });

    it('updateChatSettings should not merge settings when the API fails', async () => {
      mockAgentApi.updateChatSettings.mockRejectedValueOnce(new Error('settings failed'));
      const onError = jest.fn();
      const { ctx, dispatch } = createTestContext({
        getChatId: () => 'chat-short',
        callbacks: { onError },
      });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.updateChatSettings({ allow_all_tools: true })).rejects.toThrow('settings failed');

      expect(dispatch).toHaveBeenCalledWith({ type: 'SET_ERROR', payload: 'settings failed' });
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'MERGE_CHAT_SETTINGS' }));
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'SET_CHAT' }));
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'UPDATE_CHAT' }));
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'settings failed' }));
    });

    it('switchAgent should not merge agent when the API fails', async () => {
      mockAgentApi.setAgent.mockRejectedValueOnce(new Error('switch failed'));
      const onError = jest.fn();
      const { ctx, dispatch } = createTestContext({
        getChatId: () => 'chat-short',
        callbacks: { onError },
      });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.switchAgent('okaris/editor')).rejects.toThrow('switch failed');

      expect(dispatch).toHaveBeenCalledWith({ type: 'SET_ERROR', payload: 'switch failed' });
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'MERGE_CHAT_AGENT' }));
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'SET_CHAT' }));
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'UPDATE_CHAT' }));
      expect(dispatch).not.toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'error',
      });
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'switch failed' }));
    });

    it('alwaysAllowTool should send the chosen option', async () => {
      const { ctx } = createTestContext({ getChatId: () => 'chat-short' });
      const { publicActions } = createActions(ctx);

      await publicActions.alwaysAllowTool('inv-allow', { option: 'prefix:abc' });

      expect(mockAgentApi.alwaysAllowTool).toHaveBeenCalledWith(ctx.client, 'chat-short', 'inv-allow', 'prefix:abc');
    });

    it('alwaysAllowTool with the old tool-name argument asks for the default', async () => {
      const { ctx } = createTestContext({ getChatId: () => 'chat-short' });
      const { publicActions } = createActions(ctx);

      await publicActions.alwaysAllowTool('inv-allow', 'my_tool');

      expect(mockAgentApi.alwaysAllowTool).toHaveBeenCalledWith(ctx.client, 'chat-short', 'inv-allow', undefined);
    });

    it('getAlwaysAllowOptions should read the options for the chat', async () => {
      const { ctx } = createTestContext({ getChatId: () => 'chat-short' });
      const { publicActions } = createActions(ctx);

      await publicActions.getAlwaysAllowOptions('inv-allow');

      expect(mockAgentApi.getAlwaysAllowOptions).toHaveBeenCalledWith(ctx.client, 'chat-short', 'inv-allow');
    });

    it('explainTool should ask for the call in this chat', async () => {
      const { ctx } = createTestContext({ getChatId: () => 'chat-short' });
      const { publicActions } = createActions(ctx);

      const out = await publicActions.explainTool('inv-x');

      expect(mockAgentApi.explainTool).toHaveBeenCalledWith(ctx.client, 'chat-short', 'inv-x');
      expect(out.risk_level).toBe('low');
    });

    it('explainTool should throw without a chatId', async () => {
      const { ctx } = createTestContext({ getChatId: () => null });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.explainTool('inv-x')).rejects.toThrow('without a chat');
      expect(mockAgentApi.explainTool).not.toHaveBeenCalled();
    });

    it('explainTool should not put the chat in the error state when the API fails', async () => {
      mockAgentApi.explainTool.mockRejectedValueOnce(new Error('explain failed'));
      const onError = jest.fn();
      const { ctx, dispatch } = createTestContext({
        getChatId: () => 'chat-short',
        callbacks: { onError },
      });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.explainTool('inv-x')).rejects.toThrow('explain failed');

      expect(dispatch).not.toHaveBeenCalledWith({ type: 'SET_CONNECTION_STATUS', payload: 'error' });
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'SET_ERROR' }));
      expect(onError).not.toHaveBeenCalled();
    });

    it('alwaysAllowTool with an empty choice object should request the api default', async () => {
      const { ctx } = createTestContext({ getChatId: () => 'chat-short' });
      const { publicActions } = createActions(ctx);

      await publicActions.alwaysAllowTool('inv-allow', {});

      expect(mockAgentApi.alwaysAllowTool).toHaveBeenCalledWith(ctx.client, 'chat-short', 'inv-allow', undefined);
    });

    it('alwaysAllowTool should return the saved rules from the API', async () => {
      const saved = {
        rules: [{ id: 'r1', kind: 'RemoteExec', specifier: 'npm run:*', label: 'npm run commands' }],
      };
      mockAgentApi.alwaysAllowTool.mockResolvedValueOnce(saved as never);
      const { ctx } = createTestContext({ getChatId: () => 'chat-short' });
      const { publicActions } = createActions(ctx);

      const out = await publicActions.alwaysAllowTool('inv-allow', { option: 'prefix:2' });

      expect(out).toEqual(saved);
    });

    it('getAlwaysAllowOptions should be null without a chat', async () => {
      const { ctx } = createTestContext({ getChatId: () => null });
      const { publicActions } = createActions(ctx);

      expect(await publicActions.getAlwaysAllowOptions('inv-allow')).toBeNull();
      expect(mockAgentApi.getAlwaysAllowOptions).not.toHaveBeenCalled();
    });

    it('getAlwaysAllowOptions should propagate API failures without putting the chat in the error state', async () => {
      mockAgentApi.getAlwaysAllowOptions.mockRejectedValueOnce(new Error('options failed'));
      const onError = jest.fn();
      const { ctx, dispatch } = createTestContext({
        getChatId: () => 'chat-short',
        callbacks: { onError },
      });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.getAlwaysAllowOptions('inv-allow')).rejects.toThrow('options failed');

      expect(dispatch).not.toHaveBeenCalledWith({ type: 'SET_ERROR', payload: 'options failed' });
      expect(dispatch).not.toHaveBeenCalledWith({ type: 'SET_CONNECTION_STATUS', payload: 'error' });
      expect(onError).not.toHaveBeenCalled();
    });

    it.each([409, 400])('alwaysAllowTool should leave the connection alone on a %i (the call still waits)', async (status) => {
      mockAgentApi.alwaysAllowTool.mockRejectedValueOnce(new InferenceError(status, 'option is no longer offered'));
      const onError = jest.fn();
      const { ctx, dispatch } = createTestContext({ getChatId: () => 'chat-short', callbacks: { onError } });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.alwaysAllowTool('inv-1', { option: 'prefix:old' })).rejects.toThrow('option is no longer offered');

      expect(dispatch).not.toHaveBeenCalledWith({ type: 'SET_CONNECTION_STATUS', payload: 'error' });
      expect(onError).not.toHaveBeenCalled();
    });

    it('approveTool should set error state when API fails', async () => {
      mockAgentApi.resolveInterrupt.mockRejectedValueOnce(new Error('approve failed'));
      const onError = jest.fn();
      const { ctx, dispatch } = createTestContext({ getState: () => chatAwaiting('inv-1', 'int-1'), callbacks: { onError } });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.approveTool('inv-1')).rejects.toThrow('approve failed');

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'error',
      });
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'approve failed' }));
    });

    it('rejectTool should set error state when API fails', async () => {
      mockAgentApi.resolveInterrupt.mockRejectedValueOnce(new Error('reject failed'));
      const onError = jest.fn();
      const { ctx, dispatch } = createTestContext({ getState: () => chatAwaiting('inv-1', 'int-1'), callbacks: { onError } });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.rejectTool('inv-1', 'unsafe')).rejects.toThrow('reject failed');

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'error',
      });
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'reject failed' }));
    });

    it('alwaysAllowTool should set error state when API fails', async () => {
      mockAgentApi.alwaysAllowTool.mockRejectedValueOnce(new Error('allow failed'));
      const onError = jest.fn();
      const { ctx, dispatch } = createTestContext({
        getChatId: () => 'chat-short',
        callbacks: { onError },
      });
      const { publicActions } = createActions(ctx);

      await expect(
        publicActions.alwaysAllowTool('inv-1', 'my_tool')
      ).rejects.toThrow('allow failed');

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'error',
      });
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'allow failed' }));
    });
  });

  describe('onTurnEnd lifecycle hook', () => {
    it('should call onTurnEnd when stream chat transitions from busy to idle', async () => {
      const onTurnEnd = jest.fn();
      const { ctx } = createTestContext({ callbacks: { onTurnEnd } });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onChat = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chats'
      )?.[1] as (chat: ChatDTO) => void;

      onChat({ id: 'chat-full-id-123', status: ChatStatusBusy, active_run: workingRun } as unknown as ChatDTO);
      expect(onTurnEnd).not.toHaveBeenCalled();

      const idleChat = {
        id: 'chat-full-id-123',
        status: ChatStatusIdle,
        chat_messages: [],
      } as unknown as ChatDTO;
      onChat(idleChat);

      expect(onTurnEnd).toHaveBeenCalledTimes(1);
      expect(onTurnEnd).toHaveBeenCalledWith(idleChat);
    });

    it('should call onTurnEnd when stream chat transitions from busy to completed', async () => {
      const onTurnEnd = jest.fn();
      const { ctx } = createTestContext({ callbacks: { onTurnEnd } });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onChat = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chats'
      )?.[1] as (chat: ChatDTO) => void;

      onChat({ id: 'chat-full-id-123', status: ChatStatusBusy, active_run: workingRun } as unknown as ChatDTO);

      const completedChat = {
        id: 'chat-full-id-123',
        status: ChatStatusCompleted,
        chat_messages: [],
      } as unknown as ChatDTO;
      onChat(completedChat);

      expect(onTurnEnd).toHaveBeenCalledTimes(1);
      expect(onTurnEnd).toHaveBeenCalledWith(completedChat);
    });

    it('should call onTurnEnd when active_run completes even if chat.status stays busy', async () => {
      const onTurnEnd = jest.fn();
      const { ctx } = createTestContext({ callbacks: { onTurnEnd } });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onChat = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chats'
      )?.[1] as (chat: ChatDTO) => void;

      onChat({ id: 'chat-full-id-123', status: ChatStatusBusy, active_run: workingRun } as unknown as ChatDTO);

      const staleBusyChat = {
        id: 'chat-full-id-123',
        status: ChatStatusBusy,
        active_run: completedRun,
        chat_messages: [],
      } as unknown as ChatDTO;
      onChat(staleBusyChat);

      expect(onTurnEnd).toHaveBeenCalledTimes(1);
      expect(onTurnEnd).toHaveBeenCalledWith(staleBusyChat);
    });

    it('should not call onTurnEnd when chat goes from idle to busy or stays busy', async () => {
      const onTurnEnd = jest.fn();
      mockAgentApi.fetchChat.mockResolvedValueOnce({
        id: 'chat-full-id-123',
        status: ChatStatusIdle,
        chat_messages: [],
      } as unknown as ChatDTO);

      const { ctx } = createTestContext({ callbacks: { onTurnEnd } });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onChat = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chats'
      )?.[1] as (chat: ChatDTO) => void;

      onChat({ id: 'chat-full-id-123', status: ChatStatusIdle } as ChatDTO);
      onChat({ id: 'chat-full-id-123', status: ChatStatusBusy, active_run: workingRun } as unknown as ChatDTO);
      onChat({ id: 'chat-full-id-123', status: ChatStatusBusy, active_run: workingRun } as unknown as ChatDTO);

      expect(onTurnEnd).not.toHaveBeenCalled();
    });

    it('should not call onTurnEnd on initial fetch when chat is already idle', async () => {
      const onTurnEnd = jest.fn();
      mockAgentApi.fetchChat.mockResolvedValueOnce({
        id: 'chat-full-id-123',
        status: ChatStatusIdle,
        chat_messages: [],
      } as unknown as ChatDTO);

      const { ctx } = createTestContext({ callbacks: { onTurnEnd } });
      const { internalActions } = createActions(ctx);

      await internalActions.streamChat('chat-full-id-123');

      expect(onTurnEnd).not.toHaveBeenCalled();
    });

    it('should call onTurnEnd again on subsequent busy-to-idle transitions', async () => {
      const onTurnEnd = jest.fn();
      const { ctx } = createTestContext({ callbacks: { onTurnEnd } });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onChat = streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chats'
      )?.[1] as (chat: ChatDTO) => void;

      const busyChat = { id: 'chat-full-id-123', status: ChatStatusBusy, active_run: workingRun } as unknown as ChatDTO;
      const idleChat = {
        id: 'chat-full-id-123',
        status: ChatStatusIdle,
        chat_messages: [],
      } as unknown as ChatDTO;

      onChat(busyChat);
      onChat(idleChat);
      onChat(busyChat);
      onChat(idleChat);

      expect(onTurnEnd).toHaveBeenCalledTimes(2);
      expect(onTurnEnd).toHaveBeenNthCalledWith(1, idleChat);
      expect(onTurnEnd).toHaveBeenNthCalledWith(2, idleChat);
    });

    it('should call onTurnEnd on poll path when chat transitions from busy to idle', async () => {
      const onTurnEnd = jest.fn();
      const { ctx: baseCtx } = createTestContext({ getStreamEnabled: () => false });
      const { ctx } = createTestContext({
        getStreamEnabled: () => false,
        callbacks: { onTurnEnd },
        client: {
          ...baseCtx.client,
          http: {
            ...baseCtx.client.http,
            request: jest.fn().mockResolvedValue({ status: ChatStatusBusy }),
          },
        },
      });
      const { internalActions } = createActions(ctx);

      mockAgentApi.fetchChat
        .mockResolvedValueOnce({
          id: 'chat-full-id-123',
          status: ChatStatusBusy,
          active_run: workingRun,
          chat_messages: [],
        } as unknown as ChatDTO)
        .mockResolvedValueOnce({
          id: 'chat-full-id-123',
          status: ChatStatusIdle,
          chat_messages: [],
        } as unknown as ChatDTO);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      expect(onTurnEnd).not.toHaveBeenCalled();

      await pollInstances[0].options.onData?.({ status: ChatStatusIdle });
      await Promise.resolve();

      expect(onTurnEnd).toHaveBeenCalledTimes(1);
      expect(onTurnEnd).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'chat-full-id-123', status: ChatStatusIdle })
      );
    });
  });

  describe('agent_runs SSE events', () => {
    function getAgentRunsListener() {
      return streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'agent_runs'
      )?.[1] as (run: AgentRunDTO) => void;
    }

    it('should dispatch UPDATE_ACTIVE_RUN when agent_runs event is received', async () => {
      const { ctx, dispatch } = createTestContext();
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      getAgentRunsListener()(workingRun);

      expect(dispatch).toHaveBeenCalledWith({
        type: 'UPDATE_ACTIVE_RUN',
        payload: workingRun,
      });
    });

    it('should call onStatusChange with streaming for active run states', async () => {
      const onStatusChange = jest.fn();
      const { ctx } = createTestContext({ callbacks: { onStatusChange } });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      onStatusChange.mockClear();

      const onAgentRun = getAgentRunsListener();
      onAgentRun(workingRun);
      onAgentRun(submittedRun);
      onAgentRun(inputRequiredRun);
      onAgentRun(authRequiredRun);

      expect(onStatusChange).toHaveBeenCalledWith('streaming');
      expect(onStatusChange).toHaveBeenCalledTimes(4);
    });

    it('should call onStatusChange with idle when agent run completes', async () => {
      const onStatusChange = jest.fn();
      const { ctx } = createTestContext({ callbacks: { onStatusChange } });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      onStatusChange.mockClear();

      getAgentRunsListener()(completedRun);

      expect(onStatusChange).toHaveBeenCalledWith('idle');
      expect(onStatusChange).toHaveBeenCalledTimes(1);
    });

    it('should call onTurnEnd when agent run completes via agent_runs SSE', async () => {
      const onTurnEnd = jest.fn();
      const busyChat = {
        id: 'chat-full-id-123',
        status: ChatStatusBusy,
        chat_messages: [],
      } as unknown as ChatDTO;
      const { ctx } = createTestContext({
        callbacks: { onTurnEnd },
        getState: () => ({
          chatId: 'chat-short',
          messages: [],
          connectionStatus: 'idle' as const,
          chat: busyChat,
        }),
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onAgentRun = getAgentRunsListener();
      onAgentRun(workingRun);
      onAgentRun(completedRun);

      expect(onTurnEnd).toHaveBeenCalledTimes(1);
      expect(onTurnEnd).toHaveBeenCalledWith({
        ...busyChat,
        active_run: completedRun,
      });
    });

    it('should not call onTurnEnd from agent_runs when chat is not loaded', async () => {
      const onTurnEnd = jest.fn();
      const { ctx } = createTestContext({ callbacks: { onTurnEnd } });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      getAgentRunsListener()(completedRun);

      expect(onTurnEnd).not.toHaveBeenCalled();
    });

    it('should not call onTurnEnd when the run parks on human input or authorization', async () => {
      const onTurnEnd = jest.fn();
      const busyChat = {
        id: 'chat-full-id-123',
        status: ChatStatusBusy,
        chat_messages: [],
      } as unknown as ChatDTO;
      const { ctx } = createTestContext({
        callbacks: { onTurnEnd },
        getState: () => ({
          chatId: 'chat-short',
          messages: [],
          connectionStatus: 'streaming' as const,
          chat: busyChat,
        }),
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      const onAgentRun = getAgentRunsListener();
      onAgentRun(workingRun);
      onAgentRun(inputRequiredRun);
      expect(onTurnEnd).not.toHaveBeenCalled();

      onAgentRun(workingRun);
      onAgentRun(authRequiredRun);
      expect(onTurnEnd).not.toHaveBeenCalled();
    });

    it('should not call onStatusChange or onTurnEnd for partial agent_runs (output-only)', async () => {
      const onStatusChange = jest.fn();
      const onTurnEnd = jest.fn();
      const busyChat = {
        id: 'chat-full-id-123',
        status: ChatStatusBusy,
        active_run: { id: 'run-1', state: AgentRunStateWorking },
        chat_messages: [],
      } as unknown as ChatDTO;
      const { ctx, dispatch } = createTestContext({
        callbacks: { onStatusChange, onTurnEnd },
        getState: () => ({
          chatId: 'chat-short',
          messages: [],
          connectionStatus: 'streaming' as const,
          chat: busyChat,
        }),
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      onStatusChange.mockClear();

      const onAgentRun = getAgentRunsListener() as (run: AgentRunDTO, fields?: string[]) => void;
      onAgentRun(
        { id: 'run-1', output: { answer: 42 } } as unknown as AgentRunDTO,
        ['id', 'output'],
      );

      expect(dispatch).toHaveBeenCalledWith({
        type: 'UPDATE_ACTIVE_RUN',
        payload: { id: 'run-1', output: { answer: 42 } },
        fields: ['id', 'output'],
      });
      expect(onStatusChange).not.toHaveBeenCalled();
      expect(onTurnEnd).not.toHaveBeenCalled();
    });
  });

  describe('partial stream chat updates', () => {
    function getChatsListener() {
      return streamInstances[0].addEventListener.mock.calls.find(
        ([event]) => event === 'chats',
      )?.[1] as (chat: ChatDTO, fields?: string[]) => void;
    }

    it('should dispatch UPDATE_CHAT with fields when the stream sends a partial chat', async () => {
      const { ctx, dispatch } = createTestContext();
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      getChatsListener()(
        { id: 'chat-full-id-123', agent_data: { plan_steps: [] } } as unknown as ChatDTO,
        ['id', 'agent_data'],
      );

      expect(dispatch).toHaveBeenCalledWith({
        type: 'UPDATE_CHAT',
        payload: { id: 'chat-full-id-123', agent_data: { plan_steps: [] } },
        fields: ['id', 'agent_data'],
      });
    });

    it('should keep streaming status when a plan step updates only agent_data', async () => {
      const onStatusChange = jest.fn();
      const onTurnEnd = jest.fn();
      const busyChat = {
        id: 'chat-full-id-123',
        status: ChatStatusBusy,
        active_run: workingRun,
        chat_messages: [],
      } as unknown as ChatDTO;
      const { ctx } = createTestContext({
        callbacks: { onStatusChange, onTurnEnd },
        getState: () => ({
          chatId: 'chat-short',
          messages: [],
          connectionStatus: 'streaming' as const,
          chat: busyChat,
        }),
      });
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      onStatusChange.mockClear();

      getChatsListener()(
        { id: 'chat-full-id-123', agent_data: { plan_steps: [{ id: 's1' }] } } as unknown as ChatDTO,
        ['id', 'agent_data'],
      );

      expect(onStatusChange).toHaveBeenCalledWith('streaming');
      expect(onTurnEnd).not.toHaveBeenCalled();
    });
  });

  describe('setChatId', () => {
    it('should no-op when the chat id is unchanged', async () => {
      const { ctx } = createTestContext({ getChatId: () => 'chat-short' });
      const { internalActions } = createActions(ctx);

      internalActions.setChatId('chat-short');
      await Promise.resolve();

      expect(StreamableManager).not.toHaveBeenCalled();
    });

    it('should reset and stop stream when chat id is cleared', async () => {
      const { ctx, dispatch } = createTestContext();
      const { internalActions } = createActions(ctx);

      internalActions.streamChat('chat-full-id-123');
      await Promise.resolve();

      internalActions.setChatId(null);

      expect(streamInstances[0].stop).toHaveBeenCalled();
      expect(dispatch).toHaveBeenCalledWith({ type: 'RESET' });
    });

    it('should start streaming when switching to a new chat id', async () => {
      const { ctx, dispatch } = createTestContext({ getChatId: () => null });
      const { internalActions } = createActions(ctx);

      internalActions.setChatId('chat-new');
      await Promise.resolve();

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CHAT_ID',
        payload: 'chat-new',
      });
      expect(StreamableManager).toHaveBeenCalled();
    });
  });

  describe('cancelMessage', () => {
    it('should delegate to the API layer', async () => {
      const { ctx } = createTestContext();
      const { publicActions } = createActions(ctx);

      await publicActions.cancelMessage('msg-queued');

      expect(mockAgentApi.cancelMessage).toHaveBeenCalledWith(ctx.client, 'msg-queued');
    });

    it('should set error state when API fails', async () => {
      mockAgentApi.cancelMessage.mockRejectedValueOnce(new Error('cancel failed'));
      const onError = jest.fn();
      const { ctx, dispatch } = createTestContext({ callbacks: { onError } });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.cancelMessage('msg-queued')).rejects.toThrow('cancel failed');

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_ERROR',
        payload: 'cancel failed',
      });
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'cancel failed' }));
    });
  });

  describe('resolveInterrupt', () => {
    it('should call API with interrupt id and decision', async () => {
      const { ctx } = createTestContext();
      const { publicActions } = createActions(ctx);

      await publicActions.resolveInterrupt('int-42', 'allow');

      expect(mockAgentApi.resolveInterrupt).toHaveBeenCalledWith(ctx.client, 'int-42', 'allow');
    });

    it('should set error state when API fails', async () => {
      mockAgentApi.resolveInterrupt.mockRejectedValueOnce(new Error('resolve failed'));
      const onError = jest.fn();
      const { ctx, dispatch } = createTestContext({ callbacks: { onError } });
      const { publicActions } = createActions(ctx);

      await expect(publicActions.resolveInterrupt('int-1', 'deny')).rejects.toThrow(
        'resolve failed'
      );

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CONNECTION_STATUS',
        payload: 'error',
      });
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'resolve failed' }));
    });
  });

  describe('loadOlderMessages', () => {
    it('should return false when chatId or cursor is missing', async () => {
      const { ctx } = createTestContext({
        getChatId: () => null,
        getState: () => ({
          chatId: null,
          messages: [],
          connectionStatus: 'idle' as const,
          chat: null,
        }),
      });
      const { publicActions } = createActions(ctx);

      const result = await publicActions.loadOlderMessages();

      expect(result).toBe(false);
      expect(mockAgentApi.fetchMessagesPage).not.toHaveBeenCalled();
    });

    it('should fetch next page and dispatch PREPEND_MESSAGES', async () => {
      const olderMessage = makeMessage({ id: 'msg-old', order: 0, role: 'user' });
      mockAgentApi.fetchMessagesPage.mockResolvedValueOnce({
        items: [olderMessage],
        next_cursor: 'cursor-2',
        has_next: true,
      });

      const { ctx, dispatch } = createTestContext({
        getState: () => ({
          chatId: 'chat-short',
          messages: [makeMessage({ id: 'msg-1', order: 1 })],
          connectionStatus: 'idle' as const,
          chat: null,
          messageCursor: 'cursor-1',
          hasOlderMessages: true,
        }),
      });
      const { publicActions } = createActions(ctx);

      const result = await publicActions.loadOlderMessages();

      expect(mockAgentApi.fetchMessagesPage).toHaveBeenCalledWith(
        ctx.client,
        'chat-short',
        { cursor: 'cursor-1' }
      );
      expect(dispatch).toHaveBeenCalledWith({
        type: 'PREPEND_MESSAGES',
        payload: {
          messages: [olderMessage],
          cursor: 'cursor-2',
          hasMore: true,
        },
      });
      expect(result).toBe(true);
    });

    it('hasOlderMessages getter should reflect state', () => {
      const { ctx } = createTestContext({
        getState: () => ({
          chatId: 'chat-short',
          messages: [],
          connectionStatus: 'idle' as const,
          chat: null,
          hasOlderMessages: true,
        }),
      });
      const { publicActions } = createActions(ctx);

      expect(publicActions.hasOlderMessages).toBe(true);
    });

    it('hasOlderMessages getter should default to false when unset', () => {
      const { ctx } = createTestContext();
      const { publicActions } = createActions(ctx);

      expect(publicActions.hasOlderMessages).toBe(false);
    });

    it('should return has_next without dispatching when the page has no items', async () => {
      mockAgentApi.fetchMessagesPage.mockResolvedValueOnce({
        items: [],
        next_cursor: 'cursor-end',
        has_next: false,
      });

      const { ctx, dispatch } = createTestContext({
        getState: () => ({
          chatId: 'chat-short',
          messages: [makeMessage({ id: 'msg-1', order: 1 })],
          connectionStatus: 'idle' as const,
          chat: null,
          messageCursor: 'cursor-1',
          hasOlderMessages: true,
        }),
      });
      const { publicActions } = createActions(ctx);

      const result = await publicActions.loadOlderMessages();

      expect(result).toBe(false);
      expect(dispatch).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'PREPEND_MESSAGES' })
      );
    });
  });

  describe('streamChat pagination metadata', () => {
    it('should propagate fetchChat pagination metadata through SET_CHAT', async () => {
      mockAgentApi.fetchChat.mockResolvedValueOnce({
        id: 'chat-full-id-123',
        status: ChatStatusIdle,
        chat_messages: [makeMessage({ id: 'msg-1', order: 1 })],
        _messageCursor: 'cursor-page-2',
        _hasOlderMessages: true,
      } as unknown as ChatDTO);

      const { ctx, dispatch } = createTestContext();
      const { internalActions } = createActions(ctx);

      await internalActions.streamChat('chat-full-id-123');

      expect(dispatch).toHaveBeenCalledWith({
        type: 'SET_CHAT',
        payload: expect.objectContaining({
          id: 'chat-full-id-123',
          _messageCursor: 'cursor-page-2',
          _hasOlderMessages: true,
        }),
      });
    });
  });
});

describe('getClientToolHandlers', () => {
  it('returns an empty map when config is null', () => {
    expect(getClientToolHandlers(null)).toEqual(new Map());
  });

  it('returns an empty map for template agent refs', () => {
    expect(getClientToolHandlers({ agent: 'inference/my-agent' })).toEqual(new Map());
  });

  it('returns an empty map when ad-hoc config has no tools', () => {
    expect(
      getClientToolHandlers({
        core_app: { ref: 'openrouter/claude@abc' },
        system_prompt: 'test',
      })
    ).toEqual(new Map());
  });

  it('extracts client tool handlers from ad-hoc config tools', () => {
    const handler = jest.fn();
    const map = getClientToolHandlers({
      core_app: { ref: 'openrouter/claude@abc' },
      system_prompt: 'test',
      tools: [
        {
          schema: { name: 'browser', type: ToolTypeClient, description: 'browse' },
          handler,
        },
      ],
    });

    expect(map.size).toBe(1);
    expect(map.get('browser')).toBe(handler);
  });
});

describe('submitMCPInput', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('submits the responses as the tool result', async () => {
    mockAgentApi.submitToolResult.mockResolvedValue(undefined);
    const { ctx, dispatch } = createTestContext();
    const { publicActions } = createActions(ctx);

    await publicActions.submitMCPInput('inv-1', {
      login: { action: 'accept' },
      details: { action: 'accept', content: { name: 'ada' } },
    });

    expect(mockAgentApi.submitToolResult).toHaveBeenCalledWith(
      ctx.client,
      'inv-1',
      JSON.stringify({ login: { action: 'accept' }, details: { action: 'accept', content: { name: 'ada' } } }),
    );
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('rethrows a 400 without marking the connection as failed', async () => {
    mockAgentApi.submitToolResult.mockRejectedValue(new InferenceError(400, 'missing response for "login"'));
    const onError = jest.fn();
    const { ctx, dispatch } = createTestContext({ callbacks: { onError } });
    const { publicActions } = createActions(ctx);

    await expect(publicActions.submitMCPInput('inv-1', {})).rejects.toThrow('missing response');
    expect(dispatch).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports other failures like submitToolResult does', async () => {
    mockAgentApi.submitToolResult.mockRejectedValue(new InferenceError(500, 'boom'));
    const onError = jest.fn();
    const { ctx, dispatch } = createTestContext({ callbacks: { onError } });
    const { publicActions } = createActions(ctx);

    await expect(publicActions.submitMCPInput('inv-1', { a: { action: 'cancel' } })).rejects.toThrow('boom');
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_CONNECTION_STATUS', payload: 'error' });
    expect(onError).toHaveBeenCalled();
  });
});

describe('actionsFor', () => {
  beforeEach(() => jest.clearAllMocks());

  it('keeps the actions while the context is the same', () => {
    const { ctx } = createTestContext();
    const bound = actionsFor(null, ctx);
    expect(actionsFor(bound, ctx)).toBe(bound);
  });

  // The provider's context is rebuilt when its client prop changes (a new API
  // key, another account). Actions kept from the first client would go on
  // calling the API with its credentials.
  it('creates actions on the new client once the context is replaced', async () => {
    const first = createTestContext();
    const second = createTestContext();
    expect(second.ctx.client).not.toBe(first.ctx.client);
    const file = new File(['x'], 'x.txt');

    const bound = actionsFor(null, first.ctx);
    await bound.result.publicActions.uploadFile(file);
    expect(mockAgentApi.uploadFile).toHaveBeenLastCalledWith(first.ctx.client, file);

    const rebound = actionsFor(bound, second.ctx);
    expect(rebound).not.toBe(bound);
    await rebound.result.publicActions.uploadFile(file);
    expect(mockAgentApi.uploadFile).toHaveBeenLastCalledWith(second.ctx.client, file);
  });
});
