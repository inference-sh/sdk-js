import React, { StrictMode, useContext } from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { ChatStatusIdle } from '../types.js';
import type { ChatDTO } from '../types.js';
import type { AgentClient, AgentOptions } from './types.js';
import { AgentChatContext, type AgentChatContextValue } from './context.js';
import { AgentChatProvider } from './provider.js';
import * as agentApi from './api.js';

jest.mock('./api');
jest.mock('../http/streamable');
jest.mock('../http/poll');

const mockAgentApi = agentApi as jest.Mocked<typeof agentApi>;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chat = {
  id: 'chat-1',
  status: ChatStatusIdle,
  chat_messages: [],
} as unknown as ChatDTO;

const agentConfig: AgentOptions = {
  core_app: { ref: 'openrouter/claude@abc' },
  system_prompt: 'test',
};

function makeClient(): AgentClient {
  return {
    http: {
      request: jest.fn(),
      fetch: jest.fn(),
      getStreamDefault: jest.fn(() => false),
      getPollIntervalMs: jest.fn(() => 50),
    },
    files: { upload: jest.fn() },
  } as unknown as AgentClient;
}

describe('AgentChatProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAgentApi.fetchChat.mockResolvedValue(chat);
  });

  // StrictMode (and <Activity>) unmount and remount effects with the same
  // actions. The chat given as a prop must still load: the remount runs the
  // effects again in order, and actions retired by the simulated unmount have
  // to be active again before the chatId effect uses them.
  it('loads the initial chat under StrictMode', async () => {
    const client = makeClient();
    let ctx: AgentChatContextValue | null = null;
    const Probe = () => {
      ctx = useContext(AgentChatContext);
      return null;
    };

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        React.createElement(
          StrictMode,
          null,
          React.createElement(AgentChatProvider, {
            client, agentConfig, chatId: 'chat-1', stream: false, children: React.createElement(Probe),
          }),
        ),
      );
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    expect(mockAgentApi.fetchChat).toHaveBeenCalledWith(client, 'chat-1');
    expect(ctx!.state.chatId).toBe('chat-1');
    expect(ctx!.state.chat?.id).toBe('chat-1');

    await act(async () => renderer.unmount());
  });
});
