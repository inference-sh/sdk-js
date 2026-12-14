import { HttpClient } from '../http/client.js';
import { FilesAPI } from './files.js';
import { SandboxesAPI } from './sandboxes.js';
import { CommandError, Process, Sandbox, SandboxError } from './sandbox.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

function ok(data: unknown) {
  mockFetch.mockResolvedValueOnce({
    ok: true,
    status: 200,
    text: () => Promise.resolve(JSON.stringify({ success: true, data })),
  });
}

function fail(status: number, message: string) {
  mockFetch.mockResolvedValueOnce({
    ok: false,
    status,
    text: () => Promise.resolve(JSON.stringify({ error: { code: 'x', message } })),
  });
}

const call = (i: number): [string, RequestInit] => mockFetch.mock.calls[i] as [string, RequestInit];
const body = (i: number) => JSON.parse(call(i)[1].body as string);
const b64 = (s: string) => Buffer.from(s).toString('base64');

/** Answers a started run, its end, and its output in one page. */
function finished(run: Record<string, unknown>, stdout = '', stderr = '') {
  ok({ id: run.id, status: 'pending' });
  ok(run);
  const out = [];
  if (stdout) out.push({ seq: 1, stream: 'stdout', data: b64(stdout) });
  if (stderr) out.push({ seq: 2, stream: 'stderr', data: b64(stderr) });
  ok(out);
}

const running = { id: 'sb1', name: 'build', status: 'running', desired_state: 'running', remote_id: 'rm1' };

function client() {
  const http = new HttpClient({ apiKey: 'k', baseUrl: 'https://api.test' });
  return { sandboxes: new SandboxesAPI(http, new FilesAPI(http)) };
}

/** A handle on a running sandbox, its get already answered. */
async function handle() {
  ok(running);
  const sb = await Sandbox.get('sb1', client());
  mockFetch.mockClear();
  return sb;
}

describe('Sandbox', () => {
  const pollMs = Sandbox.pollIntervalMs;
  const pollFirst = SandboxesAPI.pollFirstMs;
  const envKey = process.env.INFERENCE_API_KEY;

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetch.mockReset();
    Sandbox.pollIntervalMs = 0;
    SandboxesAPI.pollFirstMs = 0;
  });

  afterAll(() => {
    Sandbox.pollIntervalMs = pollMs;
    SandboxesAPI.pollFirstMs = pollFirst;
    process.env.INFERENCE_API_KEY = envKey;
  });

  describe('create', () => {
    it('creates, then waits until it runs with its remote', async () => {
      ok({ id: 'sb1', name: 'build', status: 'pending', desired_state: 'running' });
      ok({ ...running, status: 'starting', remote_id: undefined });
      ok(running);

      const sb = await Sandbox.create({ name: 'build', vcpus: 2 }, client());

      expect(sb.id).toBe('sb1');
      expect(sb.name).toBe('build');
      expect(sb.status).toBe('running');
      expect(sb.remoteId).toBe('rm1');
      expect(call(0)[0]).toBe('https://api.test/sandboxes');
      expect(body(0)).toEqual({ name: 'build', vcpus: 2 });
      expect(call(2)[0]).toBe('https://api.test/sandboxes/sb1');
    });

    it('names the sandbox when no name is given, and sends no handle options', async () => {
      ok(running);
      await Sandbox.create({ keep: true, timeout: 10, memory_mib: 4096 }, client());
      const sent = body(0);
      expect(sent.name).toMatch(/^sandbox-[a-z0-9]{8}$/);
      expect(sent).toEqual({ name: sent.name, memory_mib: 4096 });
    });

    it('wait: false returns without polling', async () => {
      ok({ id: 'sb1', name: 'build', status: 'pending' });
      const sb = await Sandbox.create({ name: 'build', wait: false }, client());
      expect(sb.status).toBe('pending');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('a sandbox that fails throws SandboxError with its reason, and is stopped', async () => {
      ok({ id: 'sb1', name: 'build', status: 'pending' });
      ok({ id: 'sb1', name: 'build', status: 'failed', status_reason: 'no capacity' });
      ok({ id: 'sb1', name: 'build', status: 'stopping' });
      const err = await Sandbox.create({ name: 'build' }, client()).catch((e) => e);
      expect(err).toBeInstanceOf(SandboxError);
      expect(err.message).toContain('no capacity');
      expect(call(2)[0]).toBe('https://api.test/sandboxes/sb1/stop');
    });

    it('a failed sandbox with keep: true is not stopped', async () => {
      ok({ id: 'sb1', name: 'build', status: 'pending' });
      ok({ id: 'sb1', name: 'build', status: 'failed', status_reason: 'no capacity' });
      const err = await Sandbox.create({ name: 'build', keep: true }, client()).catch((e) => e);
      expect(err).toBeInstanceOf(SandboxError);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls.every(([url]) => !String(url).includes('/stop'))).toBe(true);
    });

    it('an API refusal is a SandboxError carrying the status', async () => {
      fail(402, 'not enough credit');
      const err = await Sandbox.create({ name: 'build' }, client()).catch((e) => e);
      expect(err).toBeInstanceOf(SandboxError);
      expect(err.statusCode).toBe(402);
      expect(err.message).toContain('not enough credit');
    });

    it('uses INFERENCE_API_KEY without a client', async () => {
      process.env.INFERENCE_API_KEY = 'env-key';
      ok(running);
      await Sandbox.create({ name: 'build' });
      const headers = call(0)[1].headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer env-key');
    });
  });

  describe('get and list', () => {
    it('gets by id', async () => {
      ok(running);
      const sb = await Sandbox.get('sb1', client());
      expect(sb.id).toBe('sb1');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('treats HTTP 400 like 404 and falls back to list by name', async () => {
      fail(400, 'not a sandbox id');
      ok({ items: [running], has_next: false });
      const sb = await Sandbox.get('build', client());
      expect(sb.id).toBe('sb1');
      expect(body(1).filters).toEqual([{ field: 'name', operator: 'eq', value: 'build' }]);
    });

    it('takes a SandboxesAPI as the client', async () => {
      ok(running);
      const sb = await Sandbox.get('sb1', client().sandboxes);
      expect(sb.name).toBe('build');
    });

    it('falls back to the name', async () => {
      fail(404, 'not found');
      ok({ items: [running], has_next: false });
      const sb = await Sandbox.get('build', client());
      expect(sb.id).toBe('sb1');
      expect(call(1)[0]).toBe('https://api.test/sandboxes/list');
      expect(body(1).filters).toEqual([{ field: 'name', operator: 'eq', value: 'build' }]);
    });

    it('then to the remote id', async () => {
      fail(404, 'not found');
      ok({ items: [], has_next: false });
      ok({ items: [running], has_next: false });
      const sb = await Sandbox.get('rm1', client());
      expect(sb.id).toBe('sb1');
      expect(body(2).filters).toEqual([{ field: 'remote_id', operator: 'eq', value: 'rm1' }]);
    });

    it('refuses a name two sandboxes share', async () => {
      fail(404, 'not found');
      ok({ items: [running, { ...running, id: 'sb2' }], has_next: false });
      await expect(Sandbox.get('build', client())).rejects.toThrow('use an id: sb1, sb2');
    });

    it('a miss is a SandboxError', async () => {
      fail(404, 'not found');
      ok({ items: [], has_next: false });
      ok({ items: [], has_next: false });
      await expect(Sandbox.get('nope', client())).rejects.toThrow(SandboxError);
    });

    it('lists every page', async () => {
      ok({ items: [running], has_next: true, next_cursor: 'c2' });
      ok({ items: [{ ...running, id: 'sb2' }], has_next: false });
      const all = await Sandbox.list({}, client());
      expect(all.map((s) => s.id)).toEqual(['sb1', 'sb2']);
      expect(body(1).cursor).toBe('c2');
    });
  });

  describe('run', () => {
    it('runs a string through sh -c and waits', async () => {
      const sb = await handle();
      finished({ id: 'ex1', status: 'exited', exit_code: 0 }, 'hi\n');

      const r = await sb.run('echo hi', { cwd: '/work', env: { CI: '1' }, timeout: 5, stdin: 'in' });

      expect(r).toMatchObject({ stdout: 'hi\n', stderr: '', exitCode: 0, ok: true, timedOut: false });
      expect(r.check()).toBe(r);
      expect(call(0)[0]).toBe('https://api.test/remotes/rm1/execs');
      expect(call(1)[0]).toBe('https://api.test/execs/ex1');
      expect(call(2)[0]).toBe('https://api.test/execs/ex1/output?after_seq=0');
      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(body(0)).toEqual({ command: 'sh', args: ['-c', 'echo hi'], cwd: '/work', env: ['CI=1'], stdin: 'in', timeout_ms: 5000 });
    });

    it('runs an array as given', async () => {
      const sb = await handle();
      finished({ id: 'ex1', status: 'exited', exit_code: 0 });
      await sb.run(['ls', '-la', '/a b']);
      expect(body(0)).toEqual({ command: 'ls', args: ['-la', '/a b'] });
    });

    it('refuses an empty argv array before any request', async () => {
      const sb = await handle();
      await expect(sb.run([])).rejects.toThrow('run needs a command');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it.each([0, -1])('refuses timeout %p before any request', async (timeout) => {
      const sb = await handle();
      await expect(sb.run('true', { timeout })).rejects.toThrow(/timeout is seconds above 0/);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('a failing command is not ok, and check throws CommandError with the result', async () => {
      const sb = await handle();
      finished({ id: 'ex1', status: 'exited', exit_code: 2 }, '', 'boom\n');
      const r = await sb.run('false');
      expect(r.ok).toBe(false);
      expect(r.exitCode).toBe(2);
      let err: unknown;
      try {
        r.check();
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(CommandError);
      expect(err).toBeInstanceOf(SandboxError);
      expect((err as CommandError).result).toBe(r);
      expect((err as CommandError).message).toBe('command exited with code 2: boom');
    });

    it('a killed command has exit code -1', async () => {
      const sb = await handle();
      finished({ id: 'ex1', status: 'killed', timed_out: true });
      const r = await sb.run('sleep 99', { timeout: 1 });
      expect(r).toMatchObject({ exitCode: -1, ok: false, timedOut: true });
      expect(() => r.check()).toThrow('command timed out');
    });

    it('a denied command has exit code -1 and check mentions its status', async () => {
      const sb = await handle();
      finished({ id: 'ex1', status: 'denied' }, '', 'blocked by policy');
      const r = await sb.run('rm -rf /');
      expect(r.exitCode).toBe(-1);
      expect(() => r.check()).toThrow('command was denied: blocked by policy');
    });

    it('polls a long command until it ends, then reads its whole output page by page', async () => {
      const sb = await handle();
      ok({ id: 'ex1', status: 'queued' });
      ok({ id: 'ex1', status: 'running' });
      ok({ id: 'ex1', status: 'running' });
      ok({ id: 'ex1', status: 'exited', exit_code: 0 });
      ok([
        ...Array.from({ length: 1999 }, (_, i) => ({ seq: i + 1, stream: 'stdout', data: b64('a') })),
        { seq: 2000, stream: 'stderr', data: b64('e') },
      ]);
      ok([{ seq: 2001, stream: 'stdout', data: b64('b') }]);

      const r = await sb.run('make');

      expect(r).toMatchObject({ stdout: 'a'.repeat(1999) + 'b', stderr: 'e', ok: true });
      expect(call(0)[0]).toBe('https://api.test/remotes/rm1/execs');
      expect(call(1)[0]).toBe('https://api.test/execs/ex1');
      expect(call(4)[0]).toBe('https://api.test/execs/ex1/output?after_seq=0');
      expect(call(5)[0]).toBe('https://api.test/execs/ex1/output?after_seq=2000');
      expect(mockFetch).toHaveBeenCalledTimes(6);
    });

    it('waits for a sandbox that is still starting', async () => {
      ok({ ...running, status: 'starting', remote_id: undefined });
      const sb = await Sandbox.get('sb1', client());
      ok(running);
      finished({ id: 'ex1', status: 'exited', exit_code: 0 });
      expect((await sb.run('true')).ok).toBe(true);
      expect(call(1)[0]).toBe('https://api.test/sandboxes/sb1');
      expect(call(2)[0]).toBe('https://api.test/remotes/rm1/execs');
    });

    it('retries while the remote is still connecting (409)', async () => {
      const sb = await handle();
      fail(409, 'the remote is not connected');
      ok(running); // refresh before the retry
      finished({ id: 'ex1', status: 'exited', exit_code: 0 }, 'ok');
      expect((await sb.run('true')).stdout).toBe('ok');
    });

    it('refuses a stopped sandbox', async () => {
      ok({ ...running, status: 'stopped', desired_state: 'stopped' });
      const sb = await Sandbox.get('sb1', client());
      ok({ ...running, status: 'stopped', desired_state: 'stopped' });
      await expect(sb.run('true')).rejects.toThrow('is stopped; start() starts it');
    });
  });

  describe('background', () => {
    it('starts without waiting and returns a Process', async () => {
      const sb = await handle();
      ok({ id: 'ex1', status: 'pending' });
      const p = await sb.run('npm run dev', { background: true });
      expect(p).toBeInstanceOf(Process);
      expect(p.id).toBe('ex1');
      expect(call(0)[0]).toBe('https://api.test/remotes/rm1/execs');
    });

    it('output() streams chunks in order until the run ends, keeping split characters whole', async () => {
      const sb = await handle();
      ok({ id: 'ex1', status: 'running' });
      const p = await sb.run('x', { background: true });
      const e = Buffer.from('é');
      ok([
        { seq: 1, stream: 'stdout', data: b64('one\n') },
        { seq: 2, stream: 'stdout', data: e.subarray(0, 1).toString('base64') },
      ]);
      ok({ id: 'ex1', status: 'running' });
      ok([{ seq: 3, stream: 'stdout', data: e.subarray(1).toString('base64') }]);
      ok({ id: 'ex1', status: 'running' });
      ok([{ seq: 4, stream: 'stderr', data: b64('warn') }]);
      ok({ id: 'ex1', status: 'exited', exit_code: 0 });
      ok([]);

      const got: string[] = [];
      for await (const c of p.output()) {
        got.push(`${c.stream}:${c.text}`);
      }

      expect(got).toEqual(['stdout:one\n', 'stdout:é', 'stderr:warn']);
      expect(call(3)[0]).toBe('https://api.test/execs/ex1/output?after_seq=2');
      expect(call(5)[0]).toBe('https://api.test/execs/ex1/output?after_seq=3');
      expect(call(7)[0]).toBe('https://api.test/execs/ex1/output?after_seq=4');
      expect(mockFetch).toHaveBeenCalledTimes(8);
    });

    it('kill() signals the run', async () => {
      const sb = await handle();
      ok({ id: 'ex1', status: 'running' });
      const p = await sb.run('x', { background: true });
      ok({ ok: true });
      await p.kill();
      expect(call(1)[0]).toBe('https://api.test/execs/ex1/signal');
      expect(call(1)[1].method).toBe('POST');
    });

    it('wait() returns the result', async () => {
      const sb = await handle();
      ok({ id: 'ex1', status: 'running' });
      const p = await sb.run('x', { background: true });
      ok({ id: 'ex1', status: 'running' });
      ok({ id: 'ex1', status: 'killed' });
      ok([{ seq: 1, stream: 'stdout', data: b64('bye') }]);
      expect(await p.wait()).toMatchObject({ stdout: 'bye', exitCode: -1, ok: false });
    });
  });

  describe('credentials', () => {
    const grant = { id: 'g1', provider: 'github-app', mode: 'auto', state: 'allowed' };

    it('lists the grants', async () => {
      const sb = await handle();
      ok([grant]);
      expect(await sb.credentials.list()).toEqual([grant]);
      expect(call(0)[0]).toBe('https://api.test/sandboxes/sb1/grants');
      expect(call(0)[1].method).toBe('GET');
    });

    it('adds slugs and { slug, mode } as create takes them', async () => {
      const sb = await handle();
      ok([grant]);
      await sb.credentials.add('github-app', { slug: 'gcp', mode: 'ask' });
      expect(call(0)[0]).toBe('https://api.test/sandboxes/sb1/grants');
      expect(call(0)[1].method).toBe('POST');
      expect(body(0)).toEqual({ credentials: [{ slug: 'github-app' }, { slug: 'gcp', mode: 'ask' }] });
    });

    it('add with nothing is refused before any call', async () => {
      const sb = await handle();
      await expect(sb.credentials.add()).rejects.toBeInstanceOf(SandboxError);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('revokes a provider', async () => {
      const sb = await handle();
      ok({ ...grant, state: 'revoked' });
      expect((await sb.credentials.revoke('github-app')).state).toBe('revoked');
      expect(call(0)[0]).toBe('https://api.test/sandboxes/sb1/grants/github-app');
      expect(call(0)[1].method).toBe('DELETE');
    });

    it('requests a provider from the owner', async () => {
      const sb = await handle();
      ok({ ...grant, provider: 'gcp', state: 'asked', interrupt_id: 'int1' });
      expect((await sb.credentials.request('gcp')).interrupt_id).toBe('int1');
      expect(call(0)[0]).toBe('https://api.test/sandboxes/sb1/grants/requests');
      expect(body(0)).toEqual({ provider: 'gcp' });
    });

    it('a refusal is a SandboxError with the status', async () => {
      const sb = await handle();
      fail(403, 'only the owner adds logins');
      const err = await sb.credentials.add('gcp').catch((e) => e);
      expect(err).toBeInstanceOf(SandboxError);
      expect(err.statusCode).toBe(403);
    });
  });

  describe('files', () => {
    it('writes text through storage', async () => {
      const sb = await handle();
      ok([{ id: 'f9', upload_url: 'https://store.test/put/f9' }]);
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200, statusText: 'OK' });
      ok({ path: '/work/a.py', file: { id: 'f9', size: 8 }, run: { id: 'ex1', status: 'pending' } });
      ok({ id: 'ex1', status: 'exited', exit_code: 0 });
      ok(null);
      await sb.files.write('/work/a.py', 'print(1)');
      expect(call(2)[0]).toBe('https://api.test/sandboxes/sb1/files/import');
      expect(body(2)).toEqual({ path: '/work/a.py', file_id: 'f9' });
      expect(call(3)[0]).toBe('https://api.test/execs/ex1');
      expect(call(4)[0]).toBe('https://api.test/files/f9');
    });

    it('a failed import is a SandboxError with the reason the box gave', async () => {
      const sb = await handle();
      ok([{ id: 'f9', upload_url: 'https://store.test/put/f9' }]);
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200, statusText: 'OK' });
      ok({ path: '/work/a.py', file: { id: 'f9', size: 8 }, run: { id: 'ex1', status: 'running' } });
      ok({ id: 'ex1', status: 'exited', exit_code: 1 });
      ok([{ seq: 1, stream: 'stderr', data: b64('No space left on device\n') }]);
      ok(null);
      const err = await sb.files.write('/work/a.py', 'print(1)').catch((e) => e);
      expect(err).toBeInstanceOf(SandboxError);
      expect(err.message).toBe('writing /work/a.py: the import of /work/a.py failed: its command exited with code 1: No space left on device');
    });

    it('writes an empty file with a command', async () => {
      const sb = await handle();
      finished({ id: 'ex1', status: 'exited', exit_code: 0 });
      await sb.files.write('/work/empty', '');
      expect(body(0).command).toBe('sh');
      expect(body(0).args.slice(-1)).toEqual(['/work/empty']);
    });

    it('reads bytes and text', async () => {
      const sb = await handle();
      for (let i = 0; i < 2; i++) {
        ok({ path: '/a', file: { id: 'f1' }, download_url: 'https://store.test/f1', run: { id: 'ex1', status: 'running' } });
        ok({ id: 'ex1', status: 'exited', exit_code: 0 });
        const bytes = new TextEncoder().encode('héllo');
        mockFetch.mockResolvedValueOnce({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(bytes.buffer) });
        ok(null);
      }
      expect(Array.from(await sb.files.read('/a'))).toEqual(Array.from(new TextEncoder().encode('héllo')));
      expect(await sb.files.readText('/a')).toBe('héllo');
    });

    it('lists and deletes', async () => {
      const sb = await handle();
      ok([{ name: 'a.py', kind: 'file', size: 8, mode: '644' }]);
      ok(null);
      expect((await sb.files.list('/work'))[0].name).toBe('a.py');
      await sb.files.delete('/work/a.py');
      expect(call(0)[0]).toBe('https://api.test/sandboxes/sb1/files?path=%2Fwork');
      expect(call(1)[0]).toBe('https://api.test/sandboxes/sb1/files?path=%2Fwork%2Fa.py');
      expect(call(1)[1].method).toBe('DELETE');
    });

    it('a refused read is a SandboxError', async () => {
      const sb = await handle();
      fail(404, 'no such path: /nope');
      const err = await sb.files.read('/nope').catch((e) => e);
      expect(err).toBeInstanceOf(SandboxError);
      expect(err.statusCode).toBe(404);
    });
  });

  describe('ready', () => {
    it('refreshes once before polling when the last read is stale', async () => {
      ok({ ...running, status: 'starting', remote_id: undefined });
      const sb = await Sandbox.get('sb1', client());
      mockFetch.mockClear();
      ok(running);
      await sb.ready();
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(sb.status).toBe('running');
      expect(sb.remoteId).toBe('rm1');
    });

    it('times out when the sandbox never becomes ready', async () => {
      ok({ ...running, status: 'starting', remote_id: undefined });
      const sb = await Sandbox.get('sb1', client());
      mockFetch.mockClear();
      ok({ ...running, status: 'starting', remote_id: undefined });
      await expect(sb.ready(0)).rejects.toThrow('not ready after 0s');
    });
  });

  describe('lifecycle', () => {
    it('start({ wait: false }) returns without polling for ready', async () => {
      const sb = await handle();
      ok({ ...running, status: 'pending', desired_state: 'running', remote_id: undefined });
      await sb.start({ wait: false });
      expect(sb.status).toBe('pending');
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(call(0)[0]).toBe('https://api.test/sandboxes/sb1/start');
    });

    it('stop, start (waits), refresh, delete', async () => {
      const sb = await handle();
      ok({ ...running, status: 'stopping', desired_state: 'stopped' });
      await sb.stop();
      expect(sb.status).toBe('stopping');
      ok({ ...running, status: 'pending', desired_state: 'running', remote_id: 'rm1' });
      ok(running);
      await sb.start();
      expect(sb.status).toBe('running');
      ok({ ...running, status: 'stopped' });
      expect((await sb.refresh()).status).toBe('stopped');
      ok(null);
      await sb.delete();
      expect(call(0)[0]).toBe('https://api.test/sandboxes/sb1/stop');
      expect(call(1)[0]).toBe('https://api.test/sandboxes/sb1/start');
      expect(call(4)[0]).toBe('https://api.test/sandboxes/sb1');
      expect(call(4)[1].method).toBe('DELETE');
    });

    it('stop({ force: true }) sends force; dispose is a plain stop', async () => {
      const sb = await handle();
      ok({ ...running, status: 'stopping', desired_state: 'stopped' });
      await sb.stop({ force: true });
      expect(call(0)[0]).toBe('https://api.test/sandboxes/sb1/stop');
      expect(body(0)).toEqual({ force: true });
      ok({ ...running, status: 'stopping', desired_state: 'stopped' });
      await sb[Symbol.asyncDispose]();
      expect(call(1)[0]).toBe('https://api.test/sandboxes/sb1/stop');
      expect(call(1)[1].body).toBeUndefined();
    });

    it('await using stops it', async () => {
      ok(running);
      {
        await using sb = await Sandbox.create({ name: 'build' }, client());
        expect(sb.id).toBe('sb1');
        ok({ ...running, status: 'stopping' });
      }
      expect(call(1)[0]).toBe('https://api.test/sandboxes/sb1/stop');
    });

    it('keep: true leaves it running', async () => {
      ok(running);
      {
        await using sb = await Sandbox.create({ name: 'build', keep: true }, client());
        expect(sb.id).toBe('sb1');
      }
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('a deleted sandbox is not stopped on dispose', async () => {
      ok(running);
      {
        await using sb = await Sandbox.create({ name: 'build' }, client());
        ok(null);
        await sb.delete();
      }
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });
});
