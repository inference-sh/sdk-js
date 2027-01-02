/**
 * Unit tests for streamable HTTP client
 */

import { streamable, streamableRaw, StreamableManager } from './streamable.js';

// Mock fetch for unit tests
const mockFetch = (chunks: string[]) => {
  let chunkIndex = 0;

  const mockReader = {
    read: jest.fn().mockImplementation(async () => {
      if (chunkIndex >= chunks.length) {
        return { done: true, value: undefined };
      }
      const chunk = chunks[chunkIndex++];
      return { done: false, value: new TextEncoder().encode(chunk) };
    }),
    releaseLock: jest.fn(),
  };

  return jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    body: {
      getReader: () => mockReader,
    },
  });
};

describe('streamable', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('should parse NDJSON lines', async () => {
    global.fetch = mockFetch([
      '{"id":1,"name":"first"}\n',
      '{"id":2,"name":"second"}\n',
    ]) as any;

    const results: any[] = [];
    for await (const item of streamable('http://test.com/stream')) {
      results.push(item);
    }

    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({ id: 1, name: 'first' });
    expect(results[1]).toEqual({ id: 2, name: 'second' });
  });

  it('should skip heartbeats by default', async () => {
    global.fetch = mockFetch([
      '{"id":1}\n',
      '{"type":"heartbeat"}\n',
      '{"id":2}\n',
    ]) as any;

    const results: any[] = [];
    for await (const item of streamable('http://test.com/stream')) {
      results.push(item);
    }

    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({ id: 1 });
    expect(results[1]).toEqual({ id: 2 });
  });

  it('should include heartbeats when skipHeartbeats is false', async () => {
    global.fetch = mockFetch([
      '{"id":1}\n',
      '{"type":"heartbeat"}\n',
      '{"id":2}\n',
    ]) as any;

    const results: any[] = [];
    for await (const item of streamable('http://test.com/stream', { skipHeartbeats: false })) {
      results.push(item);
    }

    expect(results).toHaveLength(3);
  });

  it('should unwrap data from wrapped messages', async () => {
    global.fetch = mockFetch([
      '{"data":{"id":1},"fields":["id"]}\n',
      '{"event":"update","data":{"id":2}}\n',
    ]) as any;

    const results: any[] = [];
    for await (const item of streamable('http://test.com/stream')) {
      results.push(item);
    }

    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({ id: 1 });
    expect(results[1]).toEqual({ id: 2 });
  });

  it('should handle chunked data across multiple reads', async () => {
    global.fetch = mockFetch([
      '{"id":1}\n{"id":',  // First chunk ends mid-JSON
      '2}\n',              // Second chunk completes it
    ]) as any;

    const results: any[] = [];
    for await (const item of streamable('http://test.com/stream')) {
      results.push(item);
    }

    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({ id: 1 });
    expect(results[1]).toEqual({ id: 2 });
  });

  it('should handle empty lines', async () => {
    global.fetch = mockFetch([
      '{"id":1}\n',
      '\n',
      '{"id":2}\n',
      '\n\n',
    ]) as any;

    const results: any[] = [];
    for await (const item of streamable('http://test.com/stream')) {
      results.push(item);
    }

    expect(results).toHaveLength(2);
  });

  it('should set correct headers', async () => {
    const mockFetchFn = mockFetch(['{"ok":true}\n']);
    global.fetch = mockFetchFn as any;

    const results: any[] = [];
    for await (const item of streamable('http://test.com/stream', {
      headers: { 'Authorization': 'Bearer token' },
    })) {
      results.push(item);
    }

    expect(mockFetchFn).toHaveBeenCalledWith('http://test.com/stream', expect.objectContaining({
      method: 'GET',
      headers: expect.objectContaining({
        'Accept': 'application/x-ndjson',
        'Authorization': 'Bearer token',
      }),
    }));
  });

  it('should use POST when body is provided', async () => {
    const mockFetchFn = mockFetch(['{"ok":true}\n']);
    global.fetch = mockFetchFn as any;

    const results: any[] = [];
    for await (const item of streamable('http://test.com/stream', {
      body: { query: 'test' },
    })) {
      results.push(item);
    }

    expect(mockFetchFn).toHaveBeenCalledWith('http://test.com/stream', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({ query: 'test' }),
    }));
  });

  it('should throw on HTTP error', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => 'Unauthorized',
    }) as any;

    await expect(async () => {
      for await (const _ of streamable('http://test.com/stream')) {
        // consume
      }
    }).rejects.toThrow('HTTP 401: Unauthorized');
  });

  it('should throw when the response has no body', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      body: null,
    }) as typeof fetch;

    await expect(async () => {
      for await (const _ of streamable('http://test.com/stream')) {
        // consume
      }
    }).rejects.toThrow('No response body');
  });

  // Edge cases for chunking/buffering
  describe('chunking edge cases', () => {
    it('should handle message split across many chunks', async () => {
      // Split a single JSON object into 5 tiny chunks
      global.fetch = mockFetch([
        '{"id":',
        '123,',
        '"name"',
        ':"test',
        '"}\n',
      ]) as any;

      const results: any[] = [];
      for await (const item of streamable('http://test.com/stream')) {
        results.push(item);
      }

      expect(results).toHaveLength(1);
      expect(results[0]).toEqual({ id: 123, name: 'test' });
    });

    it('should handle single-byte chunks', async () => {
      const json = '{"id":1}\n';
      const chunks = json.split('').map(c => c); // One char per chunk
      global.fetch = mockFetch(chunks) as any;

      const results: any[] = [];
      for await (const item of streamable('http://test.com/stream')) {
        results.push(item);
      }

      expect(results).toHaveLength(1);
      expect(results[0]).toEqual({ id: 1 });
    });

    it('should handle newline exactly at chunk boundary', async () => {
      global.fetch = mockFetch([
        '{"id":1}',
        '\n',
        '{"id":2}\n',
      ]) as any;

      const results: any[] = [];
      for await (const item of streamable('http://test.com/stream')) {
        results.push(item);
      }

      expect(results).toHaveLength(2);
    });

    it('should handle multiple messages in single chunk', async () => {
      global.fetch = mockFetch([
        '{"id":1}\n{"id":2}\n{"id":3}\n',
      ]) as any;

      const results: any[] = [];
      for await (const item of streamable('http://test.com/stream')) {
        results.push(item);
      }

      expect(results).toHaveLength(3);
    });

    it('should handle empty chunks', async () => {
      global.fetch = mockFetch([
        '{"id":1}\n',
        '',
        '',
        '{"id":2}\n',
      ]) as any;

      const results: any[] = [];
      for await (const item of streamable('http://test.com/stream')) {
        results.push(item);
      }

      expect(results).toHaveLength(2);
    });

    it('should handle trailing data without final newline', async () => {
      global.fetch = mockFetch([
        '{"id":1}\n',
        '{"id":2}', // No trailing newline
      ]) as any;

      const results: any[] = [];
      for await (const item of streamable('http://test.com/stream')) {
        results.push(item);
      }

      expect(results).toHaveLength(2);
    });
  });

  describe('unicode handling', () => {
    it('should handle unicode in messages', async () => {
      global.fetch = mockFetch([
        '{"text":"Hello 世界 🎉"}\n',
      ]) as any;

      const results: any[] = [];
      for await (const item of streamable('http://test.com/stream')) {
        results.push(item);
      }

      expect(results[0]).toEqual({ text: 'Hello 世界 🎉' });
    });

    it('should handle unicode split across chunks', async () => {
      // 世 is 3 bytes in UTF-8: E4 B8 96
      // Split it across chunks
      const encoder = new TextEncoder();
      const fullText = '{"text":"世"}\n';
      const bytes = encoder.encode(fullText);

      // Create mock that returns raw bytes split mid-character
      let chunkIndex = 0;
      const chunks = [
        bytes.slice(0, 10),  // '{"text":"' + first byte of 世
        bytes.slice(10),     // rest of 世 + '"}\n'
      ];

      const mockReader = {
        read: jest.fn().mockImplementation(async () => {
          if (chunkIndex >= chunks.length) {
            return { done: true, value: undefined };
          }
          return { done: false, value: chunks[chunkIndex++] };
        }),
        releaseLock: jest.fn(),
      };

      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        body: { getReader: () => mockReader },
      }) as any;

      const results: any[] = [];
      for await (const item of streamable('http://test.com/stream')) {
        results.push(item);
      }

      expect(results[0]).toEqual({ text: '世' });
    });
  });

  describe('error handling', () => {
    it('should handle invalid JSON gracefully', async () => {
      global.fetch = mockFetch([
        '{"id":1}\n',
        'not valid json\n',
        '{"id":2}\n',
      ]) as any;

      const results: any[] = [];
      await expect(async () => {
        for await (const item of streamable('http://test.com/stream')) {
          results.push(item);
        }
      }).rejects.toThrow(); // Should throw on invalid JSON

      // First valid message should have been processed
      expect(results).toHaveLength(1);
    });

    it('should handle network error mid-stream', async () => {
      let readCount = 0;
      const mockReader = {
        read: jest.fn().mockImplementation(async () => {
          readCount++;
          if (readCount === 1) {
            return { done: false, value: new TextEncoder().encode('{"id":1}\n') };
          }
          throw new Error('Network error');
        }),
        releaseLock: jest.fn(),
      };

      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        body: { getReader: () => mockReader },
      }) as any;

      const results: any[] = [];
      await expect(async () => {
        for await (const item of streamable('http://test.com/stream')) {
          results.push(item);
        }
      }).rejects.toThrow('Network error');

      expect(results).toHaveLength(1);
    });
  });

  it('should pass credentials to fetch', async () => {
    const fetchMock = mockFetch(['{"id":1}\n']);
    global.fetch = fetchMock as typeof fetch;

    const results: unknown[] = [];
    for await (const item of streamable('http://test.com/stream', { credentials: 'include' })) {
      results.push(item);
    }

    expect(results).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://test.com/stream',
      expect.objectContaining({ credentials: 'include' })
    );
  });
});

describe('streamable with a StreamRequest', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('should send the request through it instead of fetch', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as typeof fetch;
    const request = mockFetch(['{"id":1}\n', '{"type":"heartbeat"}\n', '{"data":{"id":2}}\n']);
    const controller = new AbortController();

    const results: unknown[] = [];
    for await (const item of streamable(request, { body: { q: 1 }, signal: controller.signal })) {
      results.push(item);
    }

    expect(results).toEqual([{ id: 1 }, { id: 2 }]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledWith({
      method: 'POST',
      headers: { Accept: 'application/x-ndjson', 'Content-Type': 'application/json' },
      body: '{"q":1}',
      signal: controller.signal,
    });
  });

  it('should propagate what the request throws', async () => {
    const refused = new Error('refused');
    const request = jest.fn().mockRejectedValue(refused);

    await expect(async () => {
      for await (const _ of streamableRaw(request)) {
        // drain
      }
    }).rejects.toBe(refused);
  });
});

describe('streamableRaw', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('should preserve event and fields in raw mode', async () => {
    global.fetch = mockFetch([
      '{"event":"update","data":{"id":1},"fields":["id"]}\n',
    ]) as any;

    const results: any[] = [];
    for await (const item of streamableRaw('http://test.com/stream')) {
      results.push(item);
    }

    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({
      event: 'update',
      data: { id: 1 },
      fields: ['id'],
    });
  });

  it('should pass credentials to fetch', async () => {
    const fetchMock = mockFetch([
      '{"event":"update","data":{"id":1},"fields":["id"]}\n',
    ]);
    global.fetch = fetchMock as typeof fetch;

    const results: unknown[] = [];
    for await (const item of streamableRaw('http://test.com/stream', { credentials: 'same-origin' })) {
      results.push(item);
    }

    expect(results).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://test.com/stream',
      expect.objectContaining({ credentials: 'same-origin' })
    );
  });
});

describe('StreamableManager', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('should call onData for each message', async () => {
    global.fetch = mockFetch([
      '{"id":1}\n',
      '{"id":2}\n',
    ]) as any;

    const messages: any[] = [];
    const manager = new StreamableManager({
      url: 'http://test.com/stream',
      onData: (data) => messages.push(data),
    });

    await manager.start();

    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({ id: 1 });
    expect(messages[1]).toEqual({ id: 2 });
  });

  it('should call onPartialData for partial updates', async () => {
    global.fetch = mockFetch([
      '{"data":{"id":1},"fields":["id"]}\n',
    ]) as any;

    const partials: Array<{ data: any; fields: string[] }> = [];
    const manager = new StreamableManager({
      url: 'http://test.com/stream',
      onPartialData: (data, fields) => partials.push({ data, fields }),
    });

    await manager.start();

    expect(partials).toHaveLength(1);
    expect(partials[0]).toEqual({ data: { id: 1 }, fields: ['id'] });
  });

  it('should unwrap data wrapper without fields via onData', async () => {
    global.fetch = mockFetch([
      '{"data":{"id":"task-1","status":"running"}}\n',
    ]) as typeof fetch;

    const onData = jest.fn();
    const manager = new StreamableManager({
      url: 'http://test.com/stream',
      onData,
    });

    await manager.start();

    expect(onData).toHaveBeenCalledWith({ id: 'task-1', status: 'running' });
  });

  it('should call lifecycle callbacks', async () => {
    global.fetch = mockFetch(['{"ok":true}\n']) as any;

    const events: string[] = [];
    const manager = new StreamableManager({
      url: 'http://test.com/stream',
      onStart: () => events.push('start'),
      onEnd: () => events.push('end'),
      onData: () => events.push('data'),
    });

    await manager.start();

    expect(events).toEqual(['start', 'data', 'end']);
  });

  it('should route typed events without subscribers to onData', async () => {
    global.fetch = mockFetch([
      '{"event":"unknown_event","data":{"id":"evt-1"}}\n',
    ]) as typeof fetch;

    const onData = jest.fn();
    const manager = new StreamableManager({
      url: 'http://test.com/stream',
      onData,
    });

    await manager.start();

    expect(onData).toHaveBeenCalledWith({ id: 'evt-1' });
  });

  it('should dispatch typed events to addEventListener subscribers', async () => {
    global.fetch = mockFetch([
      '{"event":"chats","data":{"id":"chat-1","status":"busy"}}\n',
      '{"event":"chat_messages","data":{"id":"msg-1","content":"hi"}}\n',
    ]) as typeof fetch;

    const onChat = jest.fn();
    const onMessage = jest.fn();
    const manager = new StreamableManager({
      url: 'http://test.com/stream',
      onData: jest.fn(),
    });

    manager.addEventListener('chats', onChat);
    manager.addEventListener('chat_messages', onMessage);

    await manager.start();

    expect(onChat).toHaveBeenCalledWith({ id: 'chat-1', status: 'busy' }, undefined);
    expect(onMessage).toHaveBeenCalledWith({ id: 'msg-1', content: 'hi' }, undefined);
  });

  it('should stop dispatching to an unsubscribed listener', async () => {
    global.fetch = mockFetch([
      '{"event":"chats","data":{"id":"chat-1"}}\n',
    ]) as typeof fetch;

    const removedListener = jest.fn();
    const activeListener = jest.fn();
    const manager = new StreamableManager({
      url: 'http://test.com/stream',
    });

    const unsubscribe = manager.addEventListener('chats', removedListener);
    manager.addEventListener('chats', activeListener);
    unsubscribe();

    await manager.start();

    expect(removedListener).not.toHaveBeenCalled();
    expect(activeListener).toHaveBeenCalledWith({ id: 'chat-1' }, undefined);
  });

  it('should ignore start() when a stream is already running', async () => {
    let readCount = 0;
    const mockReader = {
      read: jest.fn().mockImplementation(async () => {
        readCount++;
        if (readCount > 3) {
          return { done: true, value: undefined };
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { done: false, value: new TextEncoder().encode('{"id":1}\n') };
      }),
      releaseLock: jest.fn(),
    };

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      body: { getReader: () => mockReader },
    }) as typeof fetch;

    const onStart = jest.fn();
    const manager = new StreamableManager({
      url: 'http://test.com/stream',
      onStart,
      onData: () => {},
    });

    const firstStart = manager.start();
    await manager.start();
    await firstStart;

    expect(onStart).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('should handle stop()', async () => {
    let readCount = 0;
    const mockReader = {
      read: jest.fn().mockImplementation(async () => {
        readCount++;
        if (readCount > 10) {
          return { done: true, value: undefined };
        }
        await new Promise(resolve => setTimeout(resolve, 10));
        return { done: false, value: new TextEncoder().encode('{"id":1}\n') };
      }),
      releaseLock: jest.fn(),
    };

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      body: { getReader: () => mockReader },
    }) as any;

    const manager = new StreamableManager({
      url: 'http://test.com/stream',
      onData: () => {},
    });

    // Start and immediately stop
    const startPromise = manager.start();
    setTimeout(() => manager.stop(), 25);

    await startPromise;

    // Should have stopped before reading all 10
    expect(readCount).toBeLessThan(10);
  });

  it('should not call onError when stop() aborts the stream', async () => {
    let abortSignal: AbortSignal | undefined;
    const mockReader = {
      read: jest.fn().mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        if (abortSignal?.aborted) {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          throw err;
        }
        return { done: false, value: new TextEncoder().encode('{"id":1}\n') };
      }),
      releaseLock: jest.fn(),
    };

    global.fetch = jest.fn().mockImplementation((_url, init) => {
      abortSignal = init?.signal ?? undefined;
      return Promise.resolve({
        ok: true,
        body: { getReader: () => mockReader },
      });
    }) as typeof fetch;

    const onError = jest.fn();
    const onEnd = jest.fn();
    const manager = new StreamableManager({
      url: 'http://test.com/stream',
      onData: () => {},
      onError,
      onEnd,
    });

    const startPromise = manager.start();
    setTimeout(() => manager.stop(), 10);
    await startPromise;

    expect(onError).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalled();
  });

  it('should call onError when the stream request fails', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      text: async () => 'Service unavailable',
    }) as typeof fetch;

    const onError = jest.fn();
    const manager = new StreamableManager({
      url: 'http://test.com/stream',
      onError,
    });

    await manager.start();

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'HTTP 503: Service unavailable' }));
  });

  it('should coerce non-Error stream failures into Error for onError', async () => {
    global.fetch = jest.fn().mockRejectedValue('connection dropped') as typeof fetch;

    const onError = jest.fn();
    const manager = new StreamableManager({
      url: 'http://test.com/stream',
      onError,
    });

    await manager.start();

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'connection dropped' }));
    expect(onError.mock.calls[0][0]).toBeInstanceOf(Error);
  });

  it('should route partial updates to onData when onPartialData is not provided', async () => {
    global.fetch = mockFetch([
      '{"data":{"id":1,"status":"busy"},"fields":["status"]}\n',
    ]) as typeof fetch;

    const onData = jest.fn();
    const manager = new StreamableManager({
      url: 'http://test.com/stream',
      onData,
    });

    await manager.start();

    expect(onData).toHaveBeenCalledWith({ id: 1, status: 'busy' });
  });

  it('should pass credentials to fetch', async () => {
    const fetchMock = mockFetch(['{"id":1}\n']);
    global.fetch = fetchMock as typeof fetch;

    const manager = new StreamableManager({
      url: 'http://test.com/stream',
      credentials: 'include',
      onData: () => {},
    });

    await manager.start();

    expect(fetchMock).toHaveBeenCalledWith(
      'http://test.com/stream',
      expect.objectContaining({ credentials: 'include' })
    );
  });
  it('should stream through a StreamRequest', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as typeof fetch;
    const request = mockFetch(['{"id":1}\n']);
    const onData = jest.fn();

    await new StreamableManager({ request, onData }).start();

    expect(onData).toHaveBeenCalledWith({ id: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: 'GET', signal: expect.any(AbortSignal) }));
  });

  it('should call onError with what a StreamRequest throws', async () => {
    const refused = new Error('refused');
    const onError = jest.fn();

    await new StreamableManager({ request: jest.fn().mockRejectedValue(refused), onError }).start();

    expect(onError).toHaveBeenCalledWith(refused);
  });
});

describe('StreamableManager reconnect', () => {
  type Step = string | Error | 'hang' | { after: number; line: string };

  /** A stream response whose reads go through `steps` in order, then end. */
  const response = (steps: Step[]) => {
    let i = 0;
    const reader = {
      read: jest.fn(async () => {
        if (i >= steps.length) return { done: true, value: undefined };
        const step = steps[i++];
        if (step instanceof Error) throw step;
        if (step === 'hang') return new Promise(() => {});
        if (typeof step === 'object') {
          await new Promise((resolve) => setTimeout(resolve, step.after));
          return { done: false, value: new TextEncoder().encode(step.line) };
        }
        return { done: false, value: new TextEncoder().encode(step) };
      }),
      releaseLock: jest.fn(),
      cancel: jest.fn(async () => {}),
    };
    return { ok: true, status: 200, body: { getReader: () => reader, cancel: jest.fn(async () => {}) } } as unknown as Response;
  };
  const refused = (status: number) =>
    ({ ok: false, status, text: async () => 'refused' }) as unknown as Response;
  const networkError = () => new TypeError('network error');

  beforeEach(() => {
    jest.useFakeTimers();
    // Jitter off: every retry waits the full backoff step.
    jest.spyOn(Math, 'random').mockReturnValue(1);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    delete (globalThis as { window?: unknown }).window;
  });

  it('reconnects with exponential backoff after a mid-stream network error and resets the count on data', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(response(['{"id":1}\n', networkError()]))
      .mockResolvedValueOnce(response(['{"id":2}\n', networkError()]))
      .mockRejectedValueOnce(networkError())
      .mockResolvedValueOnce(response(['{"id":3}\n']));
    const onData = jest.fn();
    const onRetry = jest.fn();
    const onReconnect = jest.fn();
    const onError = jest.fn();
    const onEnd = jest.fn();
    const manager = new StreamableManager({ request, reconnect: true, onData, onRetry, onReconnect, onError, onEnd });

    const started = manager.start();
    await jest.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'network error' }), 1, 1000);

    await jest.advanceTimersByTimeAsync(999);
    expect(request).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(onReconnect).toHaveBeenLastCalledWith(1);
    // {"id":2} arrived, so the next failure is attempt 1 again.
    expect(onRetry).toHaveBeenLastCalledWith(expect.any(Error), 1, 1000);

    await jest.advanceTimersByTimeAsync(1000);
    expect(request).toHaveBeenCalledTimes(3);
    // The request itself failed: nothing arrived, so the delay doubles.
    expect(onRetry).toHaveBeenLastCalledWith(expect.any(Error), 2, 2000);

    await jest.advanceTimersByTimeAsync(2000);
    await started;
    expect(request).toHaveBeenCalledTimes(4);
    expect(onReconnect).toHaveBeenLastCalledWith(2);
    expect(onData.mock.calls.map(([d]) => d)).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(onError).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('reads the first stream only after onConnect settles, and calls it once', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(response(['{"id":1}\n', networkError()]))
      .mockResolvedValueOnce(response(['{"id":2}\n']));
    let fetched!: () => void;
    const onConnect = jest.fn(() => new Promise<void>((resolve) => { fetched = resolve; }));
    const onReconnect = jest.fn();
    const onData = jest.fn();
    const manager = new StreamableManager({ request, reconnect: true, onConnect, onReconnect, onData });

    const started = manager.start();
    await jest.advanceTimersByTimeAsync(0);
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onData).not.toHaveBeenCalled();

    fetched();
    await jest.advanceTimersByTimeAsync(1000);
    await started;
    expect(onData.mock.calls.map(([d]) => d)).toEqual([{ id: 1 }, { id: 2 }]);
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it('reads the new stream only after onReconnect settles', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(response([networkError()]))
      .mockResolvedValueOnce(response(['{"id":1}\n']));
    let resynced!: () => void;
    const onReconnect = jest.fn(() => new Promise<void>((resolve) => { resynced = resolve; }));
    const onData = jest.fn();
    const manager = new StreamableManager({ request, reconnect: true, onReconnect, onData });

    const started = manager.start();
    await jest.advanceTimersByTimeAsync(1000);
    expect(onReconnect).toHaveBeenCalledWith(1);
    expect(onData).not.toHaveBeenCalled();

    resynced();
    await started;
    expect(onData).toHaveBeenCalledWith({ id: 1 });
  });

  it('reconnects when nothing, not even a heartbeat, arrives for idleTimeoutMs', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(response(['{"type":"heartbeat"}\n', { after: 20_000, line: '{"type":"heartbeat"}\n' }, 'hang']))
      .mockResolvedValueOnce(response([]));
    const onRetry = jest.fn();
    const onError = jest.fn();
    const manager = new StreamableManager({ request, reconnect: true, onRetry, onError });

    const started = manager.start();
    // The heartbeat at 20s pushed the deadline to 50s.
    await jest.advanceTimersByTimeAsync(49_999);
    expect(onRetry).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ message: 'Stream received nothing for 30000ms' }), 1, 1000);

    await jest.advanceTimersByTimeAsync(1000);
    await started;
    expect(request).toHaveBeenCalledTimes(2);
    expect(onError).not.toHaveBeenCalled();
  });

  it('stop() during a pending retry cancels it without onError', async () => {
    const request = jest.fn().mockResolvedValue(response([networkError()]));
    const onError = jest.fn();
    const onEnd = jest.fn();
    const manager = new StreamableManager({ request, reconnect: true, onError, onEnd });

    const started = manager.start();
    await jest.advanceTimersByTimeAsync(0);
    manager.stop();
    await started;
    await jest.advanceTimersByTimeAsync(60_000);

    expect(request).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('stop() while connected aborts the read without a retry', async () => {
    const request = jest.fn().mockResolvedValue(response(['{"id":1}\n', 'hang']));
    const onRetry = jest.fn();
    const onError = jest.fn();
    const manager = new StreamableManager({ request, reconnect: true, onRetry, onError });

    const started = manager.start();
    await jest.advanceTimersByTimeAsync(0);
    manager.stop();
    await started;
    await jest.advanceTimersByTimeAsync(60_000);

    expect(request).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('does not retry a 4xx refusal', async () => {
    const request = jest.fn().mockResolvedValue(refused(404));
    const onRetry = jest.fn();
    const onError = jest.fn();
    await new StreamableManager({ request, reconnect: true, onRetry, onError }).start();

    expect(request).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'HTTP 404: refused' }));
  });

  it('does not retry an error that carries a 4xx statusCode', async () => {
    const error = Object.assign(new Error('unauthorized'), { statusCode: 401 });
    const request = jest.fn().mockRejectedValue(error);
    const onError = jest.fn();
    await new StreamableManager({ request, reconnect: true, onError }).start();

    expect(request).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(error);
  });

  it('retries 429 and 5xx refusals', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(refused(429))
      .mockResolvedValueOnce(refused(503))
      .mockResolvedValueOnce(response([]));
    const onError = jest.fn();
    const started = new StreamableManager({ request, reconnect: true, onError }).start();
    await jest.advanceTimersByTimeAsync(3000);
    await started;

    expect(request).toHaveBeenCalledTimes(3);
    expect(onError).not.toHaveBeenCalled();
  });

  it('gives up after maxAttempts failures in a row and calls onError once', async () => {
    const request = jest.fn().mockRejectedValue(networkError());
    const onRetry = jest.fn();
    const onError = jest.fn();
    const onEnd = jest.fn();
    const started = new StreamableManager({
      request,
      reconnect: { maxAttempts: 2, baseDelayMs: 100, maxDelayMs: 150 },
      onRetry,
      onError,
      onEnd,
    }).start();
    await jest.advanceTimersByTimeAsync(1000);
    await started;

    expect(request).toHaveBeenCalledTimes(3);
    expect(onRetry.mock.calls.map(([, attempt, delay]) => [attempt, delay])).toEqual([[1, 100], [2, 150]]);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'network error' }));
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("retries at once on the window's online event and removes the listener after", async () => {
    const win = new EventTarget();
    (globalThis as { window?: unknown }).window = win;
    const request = jest
      .fn()
      .mockResolvedValueOnce(response([networkError()]))
      .mockResolvedValueOnce(response(['hang']));
    const manager = new StreamableManager({ request, reconnect: { baseDelayMs: 10_000 } });

    const started = manager.start();
    await jest.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(1);

    win.dispatchEvent(new Event('online'));
    await jest.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(2);

    win.dispatchEvent(new Event('online'));
    await jest.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(2);

    manager.stop();
    await started;
  });

  it('does not retry without the reconnect option', async () => {
    const request = jest.fn().mockResolvedValue(response([networkError()]));
    const onError = jest.fn();
    await new StreamableManager({ request, onError }).start();

    expect(request).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'network error' }));
  });
});
