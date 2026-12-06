/**
 * Agent Chat Provider
 *
 * React provider for agent chat state management.
 * Uses React useReducer + Context pattern.
 */

import React, { useReducer, useRef, useEffect, useMemo } from 'react';
import type { UpdateManager } from './types.js';
import { AgentChatContext, type AgentChatContextValue } from './context.js';
import { chatReducer, initialState } from './reducer.js';
import { actionsFor, getClientToolHandlers, type BoundActions } from './actions.js';
import { trackInternalActionsForStreaming } from './provider-client-bind.js';
import { fetchAgentInfo } from './api.js';
import type { ChatDTO } from '../types.js';
import type {
  AgentChatProviderProps,
  AgentOptions,
  ChatStatus,
  ClientToolHandlerFn,
  ActionsContext,
} from './types.js';
import { isTemplateConfig } from './types.js';

function mergeHandlers(
  base: Map<string, ClientToolHandlerFn>,
  extra?: Map<string, ClientToolHandlerFn>,
): Map<string, ClientToolHandlerFn> {
  if (!extra || extra.size === 0) return base;
  const merged = new Map(base);
  for (const [k, v] of extra) merged.set(k, v);
  return merged;
}

/**
 * AgentChatProvider - Provides chat state and actions to children
 *
 * @example
 * ```tsx
 * import { inference } from '@inferencesh/sdk';
 * import { AgentChatProvider, useAgentChat, useAgentActions } from '@inferencesh/sdk/agent';
 *
 * const client = inference({ apiKey: 'your-api-key' });
 *
 * function App() {
 *   return (
 *     <AgentChatProvider
 *       client={client}
 *       agentConfig={{ core_app: { ref: 'anthropic/claude-sonnet-5-5@abc123' } }}
 *     >
 *       <MyChatUI />
 *     </AgentChatProvider>
 *   );
 * }
 * ```
 */
export function AgentChatProvider({
  client,
  agentConfig,
  chatId,
  clientToolHandlers: extraHandlers,
  onChatCreated,
  onStatusChange,
  onError,
  onTurnEnd,
  stream,
  pollIntervalMs,
  children,
}: AgentChatProviderProps) {
  // Core state via useReducer
  const [state, dispatch] = useReducer(chatReducer, initialState);

  // Refs for mutable values that actions need access to
  const configRef = useRef<AgentOptions | null>(agentConfig);
  const chatIdRef = useRef<string | null>(chatId ?? null);
  const streamManagerRef = useRef<UpdateManager | undefined>(undefined);
  const streamRef = useRef<boolean | undefined>(stream);
  const pollIntervalMsRef = useRef<number | undefined>(pollIntervalMs);
  const clientToolHandlersRef = useRef<Map<string, ClientToolHandlerFn>>(
    mergeHandlers(getClientToolHandlers(agentConfig), extraHandlers)
  );
  const callbacksRef = useRef<{
    onChatCreated?: (chatId: string) => void;
    onStatusChange?: (status: ChatStatus) => void;
    onError?: (error: Error) => void;
    onTurnEnd?: (chat: ChatDTO) => void;
  }>({ onChatCreated, onStatusChange, onError, onTurnEnd });

  // Keep refs in sync with props
  useEffect(() => {
    configRef.current = agentConfig;
    clientToolHandlersRef.current = mergeHandlers(getClientToolHandlers(agentConfig), extraHandlers);
  }, [agentConfig, extraHandlers]);

  useEffect(() => {
    callbacksRef.current = { onChatCreated, onStatusChange, onError, onTurnEnd };
  }, [onChatCreated, onStatusChange, onError, onTurnEnd]);

  useEffect(() => {
    streamRef.current = stream;
    pollIntervalMsRef.current = pollIntervalMs;
  }, [stream, pollIntervalMs]);

  // Keep refs synced with state
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    chatIdRef.current = state.chatId;
  }, [state.chatId]);

  // Create actions once (they use refs internally)
  const actionsContext = useMemo<ActionsContext>(() => ({
    client,
    dispatch,
    getState: () => stateRef.current,
    getConfig: () => configRef.current,
    getChatId: () => chatIdRef.current,
    getClientToolHandlers: () => clientToolHandlersRef.current,
    getStreamManager: () => streamManagerRef.current,
    setStreamManager: (manager) => { streamManagerRef.current = manager; },
    getStreamEnabled: () => streamRef.current ?? client.http.getStreamDefault(),
    getPollIntervalMs: () => pollIntervalMsRef.current ?? client.http.getPollIntervalMs(),
    callbacks: callbacksRef.current,
  }), [client]);

  // Re-bind callbacks when they change
  useEffect(() => {
    actionsContext.callbacks = callbacksRef.current;
  }, [actionsContext, onChatCreated, onStatusChange, onError, onTurnEnd]);

  // One set of actions per client: actions call the API with the client they
  // were created with, so a replaced client (another key, another account)
  // gets new ones and the old client is not used again.
  const actionsResultRef = useRef<BoundActions | null>(null);
  actionsResultRef.current = actionsFor(actionsResultRef.current, actionsContext);
  const { publicActions, internalActions, retire, activate } = actionsResultRef.current.result;

  // Retire the actions on unmount and when the client is replaced: the stream
  // was opened with the old client's credentials, and anything the old client
  // still has in flight (a poll fetch, a send) must not land in this state.
  // Declared before every effect that uses the actions: a StrictMode or
  // <Activity> remount re-runs effects in order, and the actions retired by
  // its unmount must be active again before the chatId effect streams.
  useEffect(() => {
    activate();
    return retire;
  }, [activate, retire]);

  // Fetch agent info for template configs (example_prompts, description)
  const agentRef = isTemplateConfig(agentConfig) ? agentConfig.agent : null;
  useEffect(() => {
    if (!agentRef) return;
    let stale = false;
    fetchAgentInfo(client, agentRef).then((info) => {
      if (info && !stale) dispatch({ type: 'SET_AGENT_INFO', payload: info });
    });
    return () => { stale = true; };
  }, [client, agentRef]);

  // Handle initial chatId or chatId changes
  useEffect(() => {
    if (chatId && chatId !== state.chatId) {
      internalActions.setChatId(chatId);
    }
  }, [chatId, state.chatId, internalActions]);

  // A replaced client reopens the open chat with its own credentials.
  const streamingActionsRef = useRef(internalActions);
  useEffect(() => {
    streamingActionsRef.current = trackInternalActionsForStreaming(
      streamingActionsRef.current,
      internalActions,
      chatIdRef.current,
    );
  }, [internalActions]);

  const contextValue = useMemo<AgentChatContextValue>(() => ({
    state,
    actions: publicActions,
    client,
  }), [state, publicActions, client]);

  return (
    <AgentChatContext.Provider value={contextValue}>
      {children}
    </AgentChatContext.Provider>
  );
}

AgentChatProvider.displayName = 'AgentChatProvider';
