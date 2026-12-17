import { HttpClient } from '../http/client.js';
import { SandboxesAPI, SandboxTransferError } from './sandboxes.js';
import { FilesAPI } from './files.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

function mockJsonResponse(body: unknown) {
  mockFetch.mockResolvedValueOnce({
    ok: true,
    status: 200,
    text: () => Promise.resolve(JSON.stringify(body)),
    json: () => Promise.resolve(body),
  });
}

function lastCall(): [string, RequestInit] {
  return mockFetch.mock.calls[0] as [string, RequestInit];
}

describe('SandboxesAPI', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const api = () => new SandboxesAPI(new HttpClient({ apiKey: 'test-key' }));

  it('should POST /sandboxes/list for list()', async () => {
    const page = { items: [{ id: 'sb-1', name: 'dev' }], next_cursor: 'c2', has_next: true };
    mockJsonResponse(page);

    const result = await api().list({ limit: 1 });

    expect(result.data).toEqual(page);
    const [url, init] = lastCall();
    expect(url).toContain('/sandboxes/list');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ limit: 1 });
  });

  it('should GET /sandboxes/{id} for get()', async () => {
    mockJsonResponse({ id: 'sb-1', name: 'dev' });

    const result = await api().get('sb-1');

    expect(result.data).toEqual({ id: 'sb-1', name: 'dev' });
    const [url, init] = lastCall();
    expect(url).toContain('/sandboxes/sb-1');
    expect(init.method).toBe('GET');
  });

  it('should POST /sandboxes for create()', async () => {
    mockJsonResponse({ id: 'sb-new', name: 'dev' });

    await api().create({ name: 'dev', vcpus: 4, credentials: [{ slug: 'github-app', mode: 'ask' }] });

    const [url, init] = lastCall();
    expect(url).toMatch(/\/sandboxes$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ name: 'dev', vcpus: 4, credentials: [{ slug: 'github-app', mode: 'ask' }] });
  });

  it.each([
    ['start', '/sandboxes/sb-1/start'],
    ['stop', '/sandboxes/sb-1/stop'],
  ] as const)('should POST %s', async (method, path) => {
    mockJsonResponse({ id: 'sb-1', desired_state: method === 'start' ? 'running' : 'stopped' });

    await api()[method]('sb-1');

    const [url, init] = lastCall();
    expect(url).toContain(path);
    expect(init.method).toBe('POST');
  });

  it('stop sends no body; stop with force sends { force: true }', async () => {
    mockJsonResponse({ id: 'sb-1', desired_state: 'stopped' });
    await api().stop('sb-1');
    expect(lastCall()[1].body).toBeUndefined();

    mockFetch.mockClear();
    mockJsonResponse({ id: 'sb-1', desired_state: 'stopped' });
    await api().stop('sb-1', { force: false });
    expect(lastCall()[1].body).toBeUndefined();

    mockFetch.mockClear();
    mockJsonResponse({ id: 'sb-1', desired_state: 'stopped' });
    await api().stop('sb-1', { force: true });
    const [url, init] = lastCall();
    expect(url).toContain('/sandboxes/sb-1/stop');
    expect(JSON.parse(init.body as string)).toEqual({ force: true });
  });

  it('stop sends keep_disk when given, false included', async () => {
    mockJsonResponse({ id: 'sb-1', desired_state: 'stopped' });
    await api().stop('sb-1', { keep_disk: false });
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({ keep_disk: false });

    mockFetch.mockClear();
    mockJsonResponse({ id: 'sb-1', desired_state: 'stopped' });
    await api().stop('sb-1', { force: true, keep_disk: true });
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({ force: true, keep_disk: true });
  });

  it('update PATCHes /sandboxes/{id} with the fields given', async () => {
    mockJsonResponse({ id: 'sb-1', keep_disk: true });
    await api().update('sb-1', { keep_disk: true });
    const [url, init] = lastCall();
    expect(url).toMatch(/\/sandboxes\/sb-1$/);
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body as string)).toEqual({ keep_disk: true });
  });

  it('should DELETE /sandboxes/{id} for delete()', async () => {
    mockJsonResponse(null);

    await api().delete('sb-1');

    const [url, init] = lastCall();
    expect(url).toContain('/sandboxes/sb-1');
    expect(init.method).toBe('DELETE');
  });
});

function mockBytesResponse(bytes: Uint8Array) {
  mockFetch.mockResolvedValueOnce({
    ok: true,
    status: 200,
    arrayBuffer: () => Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)),
  });
}

describe('SandboxesAPI exec, files, limits', () => {
  const api = () => {
    const http = new HttpClient({ apiKey: 'k', baseUrl: 'https://api.test' });
    return new SandboxesAPI(http, new FilesAPI(http));
  };

  beforeEach(() => jest.clearAllMocks());

  const pollFirst = SandboxesAPI.pollFirstMs;
  beforeAll(() => {
    SandboxesAPI.pollFirstMs = 0;
  });
  afterAll(() => {
    SandboxesAPI.pollFirstMs = pollFirst;
  });

  const b64 = (s: string) => Buffer.from(s).toString('base64');
  const sandbox = { id: 'sb1', remote_id: 'rm1', status: 'running' };
  const ok = (data: unknown) => mockJsonResponse({ success: true, data });

  it('exec starts the run without a wait, polls it until it ends, then reads its output', async () => {
    ok(sandbox);
    ok({ id: 'ex1', status: 'queued' });
    ok({ id: 'ex1', status: 'running' });
    ok({ id: 'ex1', status: 'exited', exit_code: 0 });
    ok([
      { seq: 1, stream: 'stdout', data: b64('hi\n') },
      { seq: 2, stream: 'stderr', data: b64('warn') },
    ]);
    const res = await api().exec('sb1', 'echo', { args: ['hi'], waitSeconds: 30, timeoutMs: 5000 });
    expect(res).toEqual({ run: { id: 'ex1', status: 'exited', exit_code: 0 }, done: true, stdout: 'hi\n', stderr: 'warn' });
    const [url, init] = mockFetch.mock.calls[1];
    expect(url).toBe('https://api.test/remotes/rm1/execs');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ command: 'echo', args: ['hi'], timeout_ms: 5000 });
    expect(mockFetch.mock.calls[2][0]).toBe('https://api.test/execs/ex1');
    expect(mockFetch.mock.calls[3][0]).toBe('https://api.test/execs/ex1');
    expect(mockFetch.mock.calls[4][0]).toBe('https://api.test/execs/ex1/output?after_seq=0');
    expect(mockFetch).toHaveBeenCalledTimes(5);
  });

  it('exec returns done: false with the output so far when the wait runs out', async () => {
    ok(sandbox);
    ok({ id: 'ex1', status: 'running' });
    mockFetch.mockImplementation((url: string) => {
      const data = url.includes('/output') ? [{ seq: 1, stream: 'stdout', data: b64('partial') }] : { id: 'ex1', status: 'running' };
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify({ success: true, data })) });
    });
    try {
      const res = await api().exec('sb1', 'sleep', { args: ['999'], waitSeconds: 0.05 });
      expect(res.done).toBe(false);
      expect(res.run.status).toBe('running');
      expect(res.stdout).toBe('partial');
    } finally {
      mockFetch.mockReset();
    }
  });

  it('exec pages the output and keeps the last MiB of each stream', async () => {
    const MiB = 1 << 20;
    ok(sandbox);
    ok({ id: 'ex1', status: 'exited', exit_code: 0 });
    // A full page of 2000 chunks, then a short one: 2001 chunks of 1 KiB of stdout.
    const kib = (i: number) => String.fromCharCode(97 + (i % 26)).repeat(1024);
    ok(Array.from({ length: 2000 }, (_, i) => ({ seq: i + 1, stream: 'stdout', data: b64(kib(i)) })));
    ok([{ seq: 2001, stream: 'stdout', data: b64(kib(2000)) }]);
    const res = await api().exec('sb1', 'yes');
    expect(res.stdout.length).toBe(MiB);
    expect(res.stdout.endsWith(kib(2000))).toBe(true);
    expect(res.stdout.startsWith(kib(2001 - 1024))).toBe(true);
    expect(res.stderr).toBe('');
    expect(mockFetch.mock.calls[3][0]).toBe('https://api.test/execs/ex1/output?after_seq=2000');
  });

  it('startExec dispatches without a wait and returns the run; stdin is sent', async () => {
    ok(sandbox);
    ok({ id: 'ex1', status: 'pending' });
    const run = await api().startExec('sb1', 'cat', { stdin: 'hello' });
    expect(run.id).toBe('ex1');
    const [url, init] = mockFetch.mock.calls[1];
    expect(url).toBe('https://api.test/remotes/rm1/execs');
    expect(JSON.parse(init.body)).toEqual({ command: 'cat', stdin: 'hello' });
  });

  it('getExec, execOutput and killExec use the exec-run endpoints', async () => {
    const sandboxes = api();
    ok({ id: 'ex1', status: 'exited', exit_code: 0 });
    ok([{ id: 'o3', exec_run_id: 'ex1', seq: 3, stream: 'stdout', data: 'aGk=' }]);
    ok(null);
    mockJsonResponse({ ok: true });
    expect((await sandboxes.getExec('ex1')).exit_code).toBe(0);
    expect((await sandboxes.execOutput('ex1', 2))[0].seq).toBe(3);
    expect(await sandboxes.execOutput('ex1')).toEqual([]);
    await sandboxes.killExec('ex1');
    expect(mockFetch.mock.calls[0][0]).toBe('https://api.test/execs/ex1');
    expect(mockFetch.mock.calls[1][0]).toBe('https://api.test/execs/ex1/output?after_seq=2');
    expect(mockFetch.mock.calls[2][0]).toBe('https://api.test/execs/ex1/output?after_seq=0');
    expect(mockFetch.mock.calls[3][0]).toBe('https://api.test/execs/ex1/signal');
    expect(mockFetch.mock.calls[3][1].method).toBe('POST');
  });

  describe('waitExec', () => {
    it('uses the run passed in and polls until it has ended', async () => {
      ok({ id: 'ex1', status: 'exited', exit_code: 0 });
      const run = await api().waitExec('ex1', { run: { id: 'ex1', status: 'running' } });
      expect(run).toEqual({ id: 'ex1', status: 'exited', exit_code: 0 });
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][0]).toBe('https://api.test/execs/ex1');
    });

    it('returns the run as last read once timeoutMs has passed', async () => {
      ok({ id: 'ex1', status: 'running' });
      mockFetch.mockImplementation((url: string) =>
        Promise.resolve({
          ok: true,
          status: 200,
          text: () =>
            Promise.resolve(
              JSON.stringify({
                success: true,
                data: url.includes('/output') ? [] : { id: 'ex1', status: 'running' },
              })
            ),
        })
      );
      try {
        const run = await api().waitExec('ex1', { run: { id: 'ex1', status: 'running' }, timeoutMs: 1 });
        expect(run.status).toBe('running');
      } finally {
        mockFetch.mockReset();
      }
    });
  });

  it('exec with a denied run is done and carries the final status', async () => {
    ok(sandbox);
    ok({ id: 'ex1', status: 'denied' });
    ok([]);
    const res = await api().exec('sb1', 'bash', { args: ['-c', 'exit 1'] });
    expect(res).toMatchObject({ done: true, run: { id: 'ex1', status: 'denied' }, stdout: '', stderr: '' });
  });

  it.each([0, -1, NaN, Infinity])('exec refuses waitSeconds %p before any request', async (waitSeconds) => {
    await expect(api().exec('sb1', 'ls', { waitSeconds })).rejects.toThrow(RangeError);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('exec takes a wait past the old 600 s cap', async () => {
    ok(sandbox);
    ok({ id: 'ex1', status: 'exited', exit_code: 0 });
    ok([]);
    expect((await api().exec('sb1', 'make', { waitSeconds: 3600 })).done).toBe(true);
    expect(mockFetch.mock.calls[1][0]).toBe('https://api.test/remotes/rm1/execs');
  });

  it('exec keeps the remote id: the next exec on the sandbox does not look it up', async () => {
    const sandboxes = api();
    ok(sandbox);
    ok({ id: 'ex1', status: 'exited' });
    ok([]);
    ok({ id: 'ex2', status: 'killed' });
    ok([]);
    await sandboxes.exec('sb1', 'true');
    expect((await sandboxes.exec('sb1', 'true')).done).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(5);
    expect(mockFetch.mock.calls[3][0]).toBe('https://api.test/remotes/rm1/execs');
  });

  it.each([404, 409])('exec looks the remote up again once when the kept one answers %p', async (status) => {
    const sandboxes = api();
    ok(sandbox);
    ok({ id: 'ex1', status: 'exited' });
    ok([]);
    await sandboxes.exec('sb1', 'true');
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status,
      text: () => Promise.resolve(JSON.stringify({ title: 'gone', status, detail: 'remote gone' })),
    });
    ok({ id: 'sb1', remote_id: 'rm2', status: 'running' });
    ok({ id: 'ex2', status: 'exited' });
    ok([{ seq: 1, stream: 'stdout', data: b64('ok') }]);
    expect((await sandboxes.exec('sb1', 'true')).stdout).toBe('ok');
    expect(mockFetch.mock.calls[4][0]).toBe('https://api.test/sandboxes/sb1');
    expect(mockFetch.mock.calls[5][0]).toBe('https://api.test/remotes/rm2/execs');
  });

  it('exec refuses a sandbox that is not running', async () => {
    mockJsonResponse({ success: true, data: { id: 'sb1', status: 'stopped', remote_id: 'rm1' } });
    await expect(api().exec('sb1', 'ls')).rejects.toThrow('stopped, not running');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('exec refuses a sandbox with no remote', async () => {
    mockJsonResponse({ success: true, data: { id: 'sb1', status: 'running' } });
    await expect(api().exec('sb1', 'ls')).rejects.toThrow('no remote yet');
  });

  it('lists, and escapes the path', async () => {
    mockJsonResponse({ success: true, data: [{ name: 'a b', kind: 'file', size: 1, mode: '644' }] });
    const res = await api().listFiles('sb1', '/home/user/a b');
    expect(res.data[0].name).toBe('a b');
    expect(mockFetch.mock.calls[0][0]).toBe('https://api.test/sandboxes/sb1/files?path=%2Fhome%2Fuser%2Fa%20b');
  });

  // The API (from no-held on) answers the export at once with the run that uploads the bytes.
  it('reads a binary file: the export, its run followed to exit 0, then the download, then the storage copy deleted', async () => {
    ok({ path: '/bin/x', file: { id: 'f1', size: 4 }, download_url: 'https://store.test/f1?sig=1', run: { id: 'ex1', status: 'pending' } });
    ok({ id: 'ex1', status: 'running' });
    ok({ id: 'ex1', status: 'exited', exit_code: 0 });
    mockBytesResponse(new Uint8Array([0, 255, 10, 128]));
    ok(null);
    const got = await api().readFile('sb1', '/bin/x');
    expect(Array.from(got)).toEqual([0, 255, 10, 128]);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('https://api.test/sandboxes/sb1/files/export');
    expect(JSON.parse(init.body)).toEqual({ path: '/bin/x' });
    expect(mockFetch.mock.calls[1][0]).toBe('https://api.test/execs/ex1');
    expect(mockFetch.mock.calls[2][0]).toBe('https://api.test/execs/ex1');
    expect(mockFetch.mock.calls[3][0]).toBe('https://store.test/f1?sig=1');
    expect(mockFetch.mock.calls[3][1]).toBeUndefined();
    expect(mockFetch.mock.calls[4][0]).toBe('https://api.test/files/f1');
    expect(mockFetch.mock.calls[4][1].method).toBe('DELETE');
  });

  it('readFile waits for the export run to exit 0 before downloading from storage', async () => {
    ok({ path: '/a', file: { id: 'f1', size: 1 }, download_url: 'https://store.test/f1', run: { id: 'ex1', status: 'running' } });
    ok({ id: 'ex1', status: 'running' });
    ok({ id: 'ex1', status: 'exited', exit_code: 0 });
    mockBytesResponse(new Uint8Array([42]));
    ok(null);
    await api().readFile('sb1', '/a');
    const downloadAt = mockFetch.mock.calls.findIndex((c) => c[0] === 'https://store.test/f1');
    const lastExecAt = mockFetch.mock.calls
      .map((c) => c[0] as string)
      .lastIndexOf('https://api.test/execs/ex1');
    expect(downloadAt).toBeGreaterThan(lastExecAt);
  });

  // An older API held the request and answered once the bytes had moved, with no run.
  it('reads a file from an API that answers the finished export (no run)', async () => {
    ok({ path: '/bin/x', file: { id: 'f1', size: 2 }, download_url: 'https://store.test/f1' });
    mockBytesResponse(new Uint8Array([1, 2]));
    ok(null);
    expect(Array.from(await api().readFile('sb1', '/bin/x'))).toEqual([1, 2]);
    expect(mockFetch.mock.calls[1][0]).toBe('https://store.test/f1');
  });

  it('an export of an empty file has no run and is done', async () => {
    const t = { path: '/empty', file: { id: 'f1', size: 0 }, download_url: 'https://store.test/f1' };
    ok(t);
    expect(await api().exportFile('sb1', '/empty')).toEqual(t);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('reads a text file as UTF-8, keeping a BOM', async () => {
    ok({ path: '/a.txt', file: { id: 'f1', size: 8 }, download_url: 'https://store.test/f1' });
    mockBytesResponse(new TextEncoder().encode('\ufeffhéllo'));
    ok(null);
    expect(await api().readTextFile('sb1', '/a.txt')).toBe('\ufeffhéllo');
  });

  it('a refused read throws the API message', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      text: () => Promise.resolve(JSON.stringify({ error: { code: 'not_found', message: 'no such path: /nope' } })),
    });
    await expect(api().readFile('sb1', '/nope')).rejects.toThrow('no such path');
  });

  it('an export whose run fails throws its stderr, does not download, and deletes the storage copy', async () => {
    ok({ path: '/a', file: { id: 'f1', size: 9 }, download_url: 'https://store.test/f1', run: { id: 'ex1', status: 'running' } });
    ok({ id: 'ex1', status: 'exited', exit_code: 1 });
    ok([{ seq: 1, stream: 'stderr', data: b64('/a changed size during the transfer; try again\n') }]);
    ok(null);
    const err = await api().readFile('sb1', '/a').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SandboxTransferError);
    expect((err as SandboxTransferError).message).toBe(
      'the export of /a failed: its command exited with code 1: /a changed size during the transfer; try again'
    );
    expect((err as SandboxTransferError).run?.exit_code).toBe(1);
    expect((err as SandboxTransferError).stderr).toBe('/a changed size during the transfer; try again');
    expect(mockFetch.mock.calls[2][0]).toBe('https://api.test/execs/ex1/output?after_seq=0');
    expect(mockFetch.mock.calls[3][0]).toBe('https://api.test/files/f1');
    expect(mockFetch.mock.calls[3][1].method).toBe('DELETE');
    expect(mockFetch).toHaveBeenCalledTimes(4);
  });

  it('a killed transfer run throws', async () => {
    ok({ path: '/a', file: { id: 'f1' }, run: { id: 'ex1', status: 'running' } });
    ok({ id: 'ex1', status: 'killed' });
    ok([]);
    await expect(api().exportFile('sb1', '/a')).rejects.toThrow('the export of /a failed: its command was killed');
  });

  // An older API's late failure: a problem body under its 200, with neither run nor file.
  it('an export that answered neither run nor file throws', async () => {
    mockJsonResponse({ type: 'about:blank', title: 'Conflict', status: 409, detail: '/a changed size during the transfer; try again' });
    await expect(api().exportFile('sb1', '/a')).rejects.toThrow('the export of the file failed: /a changed size');
  });

  it('importFile follows the run and throws SandboxTransferError when the command is denied', async () => {
    ok({ path: '/secret', run: { id: 'ex1', status: 'running' } });
    ok({ id: 'ex1', status: 'denied' });
    ok([]);
    const err = await api().importFile('sb1', '/secret', 'f-upload').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SandboxTransferError);
    expect((err as SandboxTransferError).path).toBe('/secret');
    expect((err as SandboxTransferError).message).toBe('the import of /secret failed: its command was denied');
  });

  it('writes bytes: an upload, the import followed to exit 0, then the storage copy deleted', async () => {
    ok([{ id: 'f9', upload_url: 'https://store.test/put/f9' }]);
    mockFetch.mockResolvedValueOnce({ ok: true, status: 200, statusText: 'OK' });
    ok({ path: '/tmp/a', file: { id: 'f9', size: 3 }, run: { id: 'ex1', status: 'pending' } });
    ok({ id: 'ex1', status: 'exited', exit_code: 0 });
    ok(null);
    expect(await api().writeFile('sb1', '/tmp/a', new Uint8Array([1, 2, 3]))).toEqual({
      path: '/tmp/a',
      file: { id: 'f9', size: 3 },
      run: { id: 'ex1', status: 'exited', exit_code: 0 },
    });
    const create = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(create.files[0].filename).toBe('a');
    expect(create.files[0].size).toBe(3);
    expect(mockFetch.mock.calls[1][0]).toBe('https://store.test/put/f9');
    expect(mockFetch.mock.calls[1][1].method).toBe('PUT');
    const [url, init] = mockFetch.mock.calls[2];
    expect(url).toBe('https://api.test/sandboxes/sb1/files/import');
    expect(JSON.parse(init.body)).toEqual({ path: '/tmp/a', file_id: 'f9' });
    // The storage copy is deleted only after the run that reads it has ended.
    expect(mockFetch.mock.calls[3][0]).toBe('https://api.test/execs/ex1');
    expect(mockFetch.mock.calls[4][0]).toBe('https://api.test/files/f9');
    expect(mockFetch.mock.calls[4][1].method).toBe('DELETE');
  });

  it('writes against an API that answers the finished import (no run)', async () => {
    ok([{ id: 'f9', upload_url: 'https://store.test/put/f9' }]);
    mockFetch.mockResolvedValueOnce({ ok: true, status: 200, statusText: 'OK' });
    ok({ path: '/tmp/a', file: { id: 'f9', size: 2 } });
    ok(null);
    expect(await api().writeFile('sb1', '/tmp/a', 'hi')).toEqual({ path: '/tmp/a', file: { id: 'f9', size: 2 } });
    expect(mockFetch.mock.calls[3][0]).toBe('https://api.test/files/f9');
  });

  it('an import whose run fails throws its stderr, then deletes the storage copy', async () => {
    ok([{ id: 'f9', upload_url: 'https://store.test/put/f9' }]);
    mockFetch.mockResolvedValueOnce({ ok: true, status: 200, statusText: 'OK' });
    ok({ path: '/ro/a', file: { id: 'f9', size: 2 }, run: { id: 'ex1', status: 'running' } });
    ok({ id: 'ex1', status: 'exited', exit_code: 1 });
    ok([{ seq: 1, stream: 'stderr', data: b64('mkdir: /ro: Read-only file system\n') }]);
    ok(null);
    const err = await api().writeFile('sb1', '/ro/a', 'hi').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SandboxTransferError);
    expect((err as SandboxTransferError).stderr).toBe('mkdir: /ro: Read-only file system');
    expect((err as SandboxTransferError).message).toBe(
      'the import of /ro/a failed: its command exited with code 1: mkdir: /ro: Read-only file system'
    );
    expect(mockFetch.mock.calls[5][0]).toBe('https://api.test/files/f9');
    expect(mockFetch.mock.calls[5][1].method).toBe('DELETE');
  });

  it('deletes the storage copy when the import is refused', async () => {
    ok([{ id: 'f9', upload_url: 'https://store.test/put/f9' }]);
    mockFetch.mockResolvedValueOnce({ ok: true, status: 200, statusText: 'OK' });
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 409,
      text: () => Promise.resolve(JSON.stringify({ error: { code: 'conflict', message: 'the sandbox is not running; start it first' } })),
    });
    ok(null);
    await expect(api().writeFile('sb1', '/tmp/a', 'hi')).rejects.toThrow('not running');
    expect(mockFetch.mock.calls[3][0]).toBe('https://api.test/files/f9');
  });

  it('deletes the file record when the upload PUT fails', async () => {
    mockJsonResponse({ success: true, data: [{ id: 'f9', upload_url: 'https://store.test/put/f9' }] });
    mockFetch.mockResolvedValueOnce({ ok: false, status: 403, statusText: 'Forbidden' });
    mockJsonResponse({ success: true, data: null });
    await expect(api().writeFile('sb1', '/tmp/a', 'hi')).rejects.toThrow('Forbidden');
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(mockFetch.mock.calls[2][0]).toBe('https://api.test/files/f9');
    expect(mockFetch.mock.calls[2][1].method).toBe('DELETE');
  });

  // The export's storage copy could not be deleted after: nothing is sent.
  it('readFile on a bare SandboxesAPI refuses before exporting', async () => {
    const bare = new SandboxesAPI(new HttpClient({ apiKey: 'k', baseUrl: 'https://api.test' }));
    await expect(bare.readFile('sb1', '/etc/hosts')).rejects.toThrow('needs the files API');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('refuses an empty write before sending it', async () => {
    await expect(api().writeFile('sb1', '/tmp/empty', '')).rejects.toThrow(RangeError);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('deletes a file', async () => {
    mockJsonResponse({ success: true, data: null });
    await api().deleteFile('sb1', '/tmp/a');
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('https://api.test/sandboxes/sb1/files?path=%2Ftmp%2Fa');
    expect(init.method).toBe('DELETE');
  });

  it('reads limits', async () => {
    mockJsonResponse({
      success: true,
      data: {
        limits: [
          { resource: 'sandbox_vcpus', label: 'vCPUs', type: 'limit', usage: 2, limit: 0, unlimited: true, enabled: true, mode: 'block' },
          { resource: 'sandboxes', label: 'Sandboxes', type: 'limit', usage: 1, limit: 5, unlimited: false, enabled: true, mode: 'block' },
        ],
        vcpus_per_sandbox: { default: 2, max: 8 },
      },
    });
    const res = await api().limits();
    expect(res.data.limits.find((l) => l.resource === 'sandboxes')?.limit).toBe(5);
    expect(res.data.limits.find((l) => l.resource === 'sandbox_vcpus')?.unlimited).toBe(true);
    expect(mockFetch.mock.calls[0][0]).toBe('https://api.test/sandboxes/limits');
  });

  describe('grants', () => {
    const grant = { id: 'g1', provider: 'github-app', mode: 'ask', state: 'asked', interrupt_id: 'int1' };

    it('lists grants with GET /sandboxes/{id}/grants', async () => {
      mockJsonResponse({ success: true, data: [grant] });
      const res = await api().listGrants('sb1');
      expect(res.data).toEqual([grant]);
      const [url, init] = lastCall();
      expect(url).toMatch(/\/sandboxes\/sb1\/grants$/);
      expect(init.method).toBe('GET');
    });

    it('adds grants with POST /sandboxes/{id}/grants', async () => {
      mockJsonResponse({ success: true, data: [grant] });
      await api().addGrants('sb1', [{ slug: 'github-app', mode: 'ask' }]);
      const [url, init] = lastCall();
      expect(url).toMatch(/\/sandboxes\/sb1\/grants$/);
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body as string)).toEqual({ credentials: [{ slug: 'github-app', mode: 'ask' }] });
    });

    it('revokes a grant with DELETE /sandboxes/{id}/grants/{provider}', async () => {
      mockJsonResponse({ success: true, data: { ...grant, state: 'revoked' } });
      await api().revokeGrant('sb1', 'github-app');
      const [url, init] = lastCall();
      expect(url).toMatch(/\/sandboxes\/sb1\/grants\/github-app$/);
      expect(init.method).toBe('DELETE');
    });

    it('requests a grant with POST /sandboxes/{id}/grants/requests', async () => {
      mockJsonResponse({ success: true, data: grant });
      const res = await api().requestGrant('sb1', 'gcp');
      expect(res.data.interrupt_id).toBe('int1');
      const [url, init] = lastCall();
      expect(url).toMatch(/\/sandboxes\/sb1\/grants\/requests$/);
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body as string)).toEqual({ provider: 'gcp' });
    });
  });
});
