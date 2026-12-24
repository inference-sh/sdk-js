import { HttpClient } from '../http/client.js';
import { InferenceError } from '../http/errors.js';
import type {
  CreateSandboxRequest,
  CursorListRequest,
  DesktopAction,
  DesktopRegion,
  DesktopResult,
  EgressGrantDTO,
  SandboxCredential,
  SandboxDTO,
  SandboxStatus,
} from '../types.js';
import { base64ToBytes, FilesAPI } from './files.js';
import {
  EXEC_OUTPUT_PAGE,
  EXEC_RUN_FINISHED,
  SandboxesAPI,
  type SandboxExecOptions,
  type StopSandboxOptions,
  type SandboxExecRun,
  type SandboxFileEntry,
} from './sandboxes.js';

/**
 * The sandbox handle: a sandbox you can run commands on and move files to
 * and from, in a few lines. Built on {@link SandboxesAPI}.
 *
 * @example
 * ```typescript
 * import { Sandbox } from '@inferencesh/sdk';
 *
 * await using sb = await Sandbox.create({ name: 'build', vcpus: 2 }); // stops on dispose
 * const r = await sb.run('ls -la');
 * console.log(r.stdout, r.exitCode, r.ok);
 * ```
 */

/** Anything that carries the sandboxes API: an `Inference` client, or the API itself. */
export type SandboxClient = SandboxesAPI | { sandboxes: SandboxesAPI };

/** Any failure of the sandbox handle. `cause` holds the underlying error, if any. */
export class SandboxError extends Error {
  /** The HTTP status, when the API refused the call. */
  readonly statusCode?: number;

  constructor(message: string, options: { cause?: unknown; statusCode?: number } = {}) {
    super(message);
    this.name = 'SandboxError';
    if (options.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
    this.statusCode = options.statusCode;
  }
}

/** A command that did not exit 0, thrown by {@link Result.check}. */
export class CommandError extends SandboxError {
  readonly result: Result;

  constructor(result: Result) {
    const how = result.timedOut
      ? 'timed out'
      : result.run.status === 'exited'
        ? `exited with code ${result.exitCode}`
        : `was ${result.run.status}`;
    const tail = result.stderr.trim().split('\n').slice(-5).join('\n');
    super(`command ${how}${tail ? `: ${tail}` : ''}`);
    this.name = 'CommandError';
    this.result = result;
  }
}

/** A finished command. */
export interface Result {
  stdout: string;
  stderr: string;
  /** The command's exit code; -1 when it was killed or never ran. */
  exitCode: number;
  /** It exited 0. */
  ok: boolean;
  /** It was killed for running past `timeout`. */
  timedOut: boolean;
  /** The run as the API reports it. */
  run: SandboxExecRun;
  /** Throws {@link CommandError} unless `ok`; returns the result otherwise. */
  check(): Result;
}

/** One piece of a background command's output, in the order it was written. */
export interface OutputChunk {
  stream: 'stdout' | 'stderr';
  text: string;
}

export interface SandboxRunOptions {
  /** Working directory on the sandbox. */
  cwd?: string;
  /** Environment variables for the command. */
  env?: Record<string, string>;
  /** Kill the command after this many seconds. */
  timeout?: number;
  /** Written to the command's standard input, which is then closed. */
  stdin?: string;
  /** Return a {@link Process} at once instead of waiting for the command. */
  background?: boolean;
}

export interface SandboxCreateOptions extends Partial<CreateSandboxRequest> {
  /** Leave it running when the handle is disposed (`await using`). */
  keep?: boolean;
  /** Wait until it runs and its remote is connected (default true). */
  wait?: boolean;
  /** Seconds to wait for it to be ready (default 300). */
  timeout?: number;
}

/** A command string runs through `sh -c`; an array runs as given (program, then args). */
export type SandboxCommand = string | string[];

const DEFAULT_READY_TIMEOUT = 300;

let envClient: SandboxesAPI | undefined;

/**
 * The sandboxes API of a client made from the environment: INFERENCE_API_KEY
 * and, if set, INFERENCE_API_BASE_URL.
 */
function defaultSandboxes(): SandboxesAPI {
  if (envClient) {
    return envClient;
  }
  const env = typeof process !== 'undefined' ? process.env : {};
  const apiKey = env.INFERENCE_API_KEY;
  if (!apiKey) {
    throw new SandboxError('set INFERENCE_API_KEY, or pass a client: Sandbox.create(options, client)');
  }
  const http = new HttpClient({ apiKey, baseUrl: env.INFERENCE_API_BASE_URL || undefined });
  envClient = new SandboxesAPI(http, new FilesAPI(http));
  return envClient;
}

function sandboxesOf(client?: SandboxClient): SandboxesAPI {
  if (!client) {
    return defaultSandboxes();
  }
  return client instanceof SandboxesAPI ? client : client.sandboxes;
}

/** Wraps an API failure in a {@link SandboxError}; leaves one that already is. */
function wrap(err: unknown, what: string): SandboxError {
  if (err instanceof SandboxError) {
    return err;
  }
  return new SandboxError(`${what}: ${err instanceof Error ? err.message : String(err)}`, {
    cause: err,
    statusCode: err instanceof InferenceError ? err.statusCode : undefined,
  });
}

async function call<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw wrap(err, what);
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 10).padEnd(8, '0');
}

function toCommand(cmd: SandboxCommand): { command: string; args: string[] } {
  if (typeof cmd === 'string') {
    return { command: 'sh', args: ['-c', cmd] };
  }
  if (cmd.length === 0) {
    throw new SandboxError('run needs a command');
  }
  return { command: cmd[0], args: cmd.slice(1) };
}

function execOptions(cmd: SandboxCommand, opts: SandboxRunOptions): { command: string; options: SandboxExecOptions } {
  const { command, args } = toCommand(cmd);
  if (opts.timeout !== undefined && !(opts.timeout > 0)) {
    throw new SandboxError(`timeout is seconds above 0, not ${opts.timeout}`);
  }
  return {
    command,
    options: {
      args,
      cwd: opts.cwd,
      env: opts.env ? Object.entries(opts.env).map(([k, v]) => `${k}=${v}`) : undefined,
      stdin: opts.stdin,
      timeoutMs: opts.timeout !== undefined ? Math.ceil(opts.timeout * 1000) : undefined,
    },
  };
}

function makeResult(run: SandboxExecRun, stdout: string, stderr: string): Result {
  const exitCode = run.status === 'exited' && typeof run.exit_code === 'number' ? run.exit_code : -1;
  const result: Result = {
    stdout,
    stderr,
    exitCode,
    ok: run.status === 'exited' && exitCode === 0,
    timedOut: run.timed_out === true,
    run,
    check() {
      if (!result.ok) {
        throw new CommandError(result);
      }
      return result;
    },
  };
  return result;
}

/** Decodes a run's chunks into text per stream, keeping a character split across chunks whole. */
class OutputDecoder {
  private readonly decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };

  decode(stream: 'stdout' | 'stderr', b64: string): string {
    return this.decoders[stream].decode(base64ToBytes(b64), { stream: true });
  }
}

/** Where a read of a run's output is: its decoder and the last seq read. */
interface OutputCursor {
  decoder: OutputDecoder;
  after: number;
}

/** A command running in the background: follow its output, kill it, or wait for it. */
export class Process {
  /** @internal */
  constructor(
    private readonly api: SandboxesAPI,
    /** The run's id. */
    readonly id: string
  ) {}

  /**
   * Its stdout and stderr as written, from the start, until it ends. Each
   * call reads from the start again.
   */
  async *output(): AsyncGenerator<OutputChunk, void, undefined> {
    const cursor: OutputCursor = { decoder: new OutputDecoder(), after: 0 };
    for (;;) {
      yield* this.chunks(cursor);
      const run = await call('reading the run', () => this.api.getExec(this.id));
      if (EXEC_RUN_FINISHED.has(run.status)) {
        // Chunks written just before it ended may land after the empty read.
        yield* this.chunks(cursor);
        return;
      }
      await sleep(Sandbox.pollIntervalMs);
    }
  }

  /** The output past `cursor.after`, page by page until a page is not full. Advances the cursor. */
  private async *chunks(cursor: OutputCursor): AsyncGenerator<OutputChunk, void, undefined> {
    for (;;) {
      const page = await call('reading output', () => this.api.execOutput(this.id, cursor.after));
      for (const c of page) {
        cursor.after = Math.max(cursor.after, c.seq);
        const text = cursor.decoder.decode(c.stream, c.data);
        if (text) {
          yield { stream: c.stream, text };
        }
      }
      if (page.length < EXEC_OUTPUT_PAGE) {
        return;
      }
    }
  }

  /** Kill the command. */
  async kill(): Promise<void> {
    await call('killing the command', () => this.api.killExec(this.id));
  }

  /** Wait for it to end and return its whole output. */
  async wait(): Promise<Result> {
    const run = await call('reading the run', () => this.api.waitExec(this.id));
    const { stdout, stderr } = await this.collect();
    return makeResult(run, stdout, stderr);
  }

  /** Its whole kept output, page by page. */
  private async collect(): Promise<{ stdout: string; stderr: string }> {
    const out = { stdout: '', stderr: '' };
    for await (const c of this.chunks({ decoder: new OutputDecoder(), after: 0 })) {
      out[c.stream] += c.text;
    }
    return out;
  }
}

/** Files on a running sandbox. Paths are absolute. */
export class SandboxFiles {
  /** @internal */
  constructor(private readonly sandbox: Sandbox, private readonly api: SandboxesAPI) {}

  /** The file's bytes. */
  async read(path: string): Promise<Uint8Array> {
    await this.sandbox.ready();
    return call(`reading ${path}`, () => this.api.readFile(this.sandbox.id, path));
  }

  /** The file as UTF-8 text. */
  async readText(path: string): Promise<string> {
    await this.sandbox.ready();
    return call(`reading ${path}`, () => this.api.readTextFile(this.sandbox.id, path));
  }

  /** Write the file, making its directory. A string is written as UTF-8. */
  async write(path: string, content: string | Uint8Array | Blob): Promise<void> {
    await this.sandbox.ready();
    const size = content instanceof Blob ? content.size : typeof content === 'string' ? content.length : content.byteLength;
    if (size === 0) {
      // Storage takes no empty upload: make the empty file on the box.
      await this.sandbox.run(['sh', '-c', 'mkdir -p "$(dirname "$1")" && : > "$1"', 'sh', path]).then((r) => r.check());
      return;
    }
    await call(`writing ${path}`, () => this.api.writeFile(this.sandbox.id, path, content));
  }

  /** The entries of a directory. */
  async list(path: string): Promise<SandboxFileEntry[]> {
    await this.sandbox.ready();
    return call(`listing ${path}`, async () => (await this.api.listFiles(this.sandbox.id, path)).data ?? []);
  }

  /** Delete a file (not a directory). */
  async delete(path: string): Promise<void> {
    await this.sandbox.ready();
    await call(`deleting ${path}`, () => this.api.deleteFile(this.sandbox.id, path));
  }
}

/**
 * The sandbox's logins (its egress grants). The owner adds and revokes
 * them; the box itself can only ask for one ({@link request}). None of
 * these wait for the sandbox to run.
 */
export class SandboxCredentials {
  /** @internal */
  constructor(private readonly sandbox: Sandbox, private readonly api: SandboxesAPI) {}

  /** Every grant: provider, mode, state; an asked one carries `interrupt_id`. */
  async list(): Promise<EgressGrantDTO[]> {
    return call('listing logins', async () => (await this.api.listGrants(this.sandbox.id)).data ?? []);
  }

  /**
   * Add logins, in the shape create takes: a provider slug, or
   * `{ slug, mode }` (`mode: 'ask'` gives it on first use, once approved).
   * A running box gets them without a restart. Owner only.
   */
  async add(...credentials: (string | SandboxCredential)[]): Promise<EgressGrantDTO[]> {
    const list = credentials.map((c) => (typeof c === 'string' ? { slug: c } : c));
    if (list.length === 0) {
      throw new SandboxError('add needs a login: a provider slug or { slug, mode }');
    }
    return call('adding logins', async () => (await this.api.addGrants(this.sandbox.id, list)).data ?? []);
  }

  /** Take a provider's login away from the sandbox. Owner only. */
  async revoke(provider: string): Promise<EgressGrantDTO> {
    return call(`revoking ${provider}`, async () => (await this.api.revokeGrant(this.sandbox.id, provider)).data);
  }

  /**
   * Ask the owner for a provider's login. Works only with the sandbox's own
   * token (inside the box); it never grants. The answer is asked (with
   * `interrupt_id`) while the owner decides, allowed if the box has it.
   */
  async request(provider: string): Promise<EgressGrantDTO> {
    return call(`requesting ${provider}`, async () => (await this.api.requestGrant(this.sandbox.id, provider)).data);
  }
}

/**
 * The sandbox's desktop: see it and drive it. Coordinates are pixels of the
 * screenshot: the screen scaled so its long side is at most 1280, or
 * `max_side`; pass the same `max_side` on every call. A desktop sandbox's
 * desktop starts on the first action; a paused sandbox is resumed. Each call
 * resolves to a DesktopResult: `screen` and `image` sizes, `cursor`, and
 * `screenshot` (its JPEG base64 in `data`) when one was taken;
 * {@link screenshotBytes} decodes it.
 */
export class SandboxDesktop {
  /** @internal */
  constructor(private readonly sandbox: Sandbox, private readonly api: SandboxesAPI) {}

  /** Do one action, e.g. `{ kind: 'click', x: 640, y: 360, screenshot: true }`. */
  async act(action: DesktopAction): Promise<DesktopResult> {
    if (!action?.kind) {
      throw new SandboxError('a desktop action needs a kind: screenshot, move, click, down, up, drag, scroll, type or key');
    }
    return call(`desktop ${action.kind}`, async () => (await this.api.desktopAct(this.sandbox.id, action)).data);
  }

  /** Take a screenshot, of `region` (x, y, w, h in screenshot pixels) when set. */
  async screenshot(options: { region?: DesktopRegion; max_side?: number } = {}): Promise<DesktopResult> {
    return this.act({ kind: 'screenshot', ...options });
  }
}

/** The screenshot a desktop action returned, as JPEG bytes; undefined without one. */
export function screenshotBytes(result: DesktopResult): Uint8Array | undefined {
  const data = result.screenshot?.data;
  return data ? base64ToBytes(data) : undefined;
}

/**
 * A sandbox: a box on our engines you run commands on. Make one with
 * {@link Sandbox.create}, find one with {@link Sandbox.get} or
 * {@link Sandbox.list}. Without a client these use INFERENCE_API_KEY.
 */
export class Sandbox {
  /**
   * How often a starting sandbox and a background command's output are
   * polled, in ms. Waiting for a command to end polls with
   * {@link SandboxesAPI.pollFirstMs} backing off to {@link SandboxesAPI.pollMaxMs}.
   */
  static pollIntervalMs = 1000;

  /** Files on the sandbox. */
  readonly files: SandboxFiles;

  /** The sandbox's logins: list, add, revoke, request. */
  readonly credentials: SandboxCredentials;

  /** The sandbox's desktop: screenshot, act. */
  readonly desktop: SandboxDesktop;

  private dto: SandboxDTO;
  private keep: boolean;

  private constructor(private readonly api: SandboxesAPI, dto: SandboxDTO, keep = false) {
    this.dto = dto;
    this.keep = keep;
    this.files = new SandboxFiles(this, api);
    this.credentials = new SandboxCredentials(this, api);
    this.desktop = new SandboxDesktop(this, api);
  }

  /** Create a sandbox and wait until commands can run on it. */
  static async create(options: SandboxCreateOptions = {}, client?: SandboxClient): Promise<Sandbox> {
    const api = sandboxesOf(client);
    const { keep, wait, timeout, ...req } = options;
    const name = req.name ?? `sandbox-${randomSuffix()}`;
    const dto = await call('creating the sandbox', async () => (await api.create({ ...req, name })).data);
    const sb = new Sandbox(api, dto, keep);
    if (wait !== false) {
      try {
        await sb.ready(timeout);
      } catch (err) {
        if (!keep) {
          await sb.stop().catch(() => undefined);
        }
        throw err;
      }
    }
    return sb;
  }

  /** A sandbox by its id, its remote id or its name. It is not started or waited for. */
  static async get(ref: string, client?: SandboxClient): Promise<Sandbox> {
    const api = sandboxesOf(client);
    try {
      return new Sandbox(api, (await api.get(ref)).data);
    } catch (err) {
      if (!(err instanceof InferenceError) || (err.statusCode !== 404 && err.statusCode !== 400)) {
        throw wrap(err, `getting sandbox ${ref}`);
      }
    }
    for (const field of ['name', 'remote_id'] as const) {
      let items: SandboxDTO[];
      try {
        items = (await api.list({ limit: 100, filters: [{ field, operator: 'eq', value: ref }] })).data.items ?? [];
      } catch (err) {
        if (field === 'remote_id') {
          break; // a list that cannot filter by remote: ref is no remote id it knows
        }
        throw wrap(err, `finding sandbox ${ref}`);
      }
      const hits = items.filter((s) => s[field] === ref);
      if (hits.length === 1) {
        return new Sandbox(api, hits[0]);
      }
      if (hits.length > 1) {
        throw new SandboxError(`${hits.length} sandboxes are named ${ref}; use an id: ${hits.map((s) => s.id).join(', ')}`);
      }
    }
    throw new SandboxError(`no sandbox with id, remote id or name ${ref}`, { statusCode: 404 });
  }

  /** Your sandboxes, every page. */
  static async list(params: Partial<CursorListRequest> = {}, client?: SandboxClient): Promise<Sandbox[]> {
    const api = sandboxesOf(client);
    const out: Sandbox[] = [];
    let cursor = params.cursor ?? '';
    for (;;) {
      const page = await call('listing sandboxes', async () => (await api.list({ ...params, cursor })).data);
      for (const dto of page.items ?? []) {
        out.push(new Sandbox(api, dto));
      }
      if (!page.has_next || !page.next_cursor || page.next_cursor === cursor) {
        return out;
      }
      cursor = page.next_cursor;
    }
  }

  get id(): string {
    return this.dto.id;
  }

  get name(): string {
    return this.dto.name;
  }

  /** The status as last read; {@link refresh} reads it again. */
  get status(): SandboxStatus {
    return this.dto.status;
  }

  get remoteId(): string | undefined {
    return this.dto.remote_id || undefined;
  }

  /** The sandbox record as last read. */
  get info(): SandboxDTO {
    return this.dto;
  }

  /** Read the sandbox again. */
  async refresh(): Promise<this> {
    this.dto = await call(`reading sandbox ${this.id}`, async () => (await this.api.get(this.id)).data);
    return this;
  }

  /**
   * Wait until the sandbox runs and has its remote. Returns at once when the
   * last read says so; run waits on its own.
   */
  async ready(timeout = DEFAULT_READY_TIMEOUT): Promise<this> {
    if (this.isReady()) {
      return this;
    }
    const deadline = Date.now() + timeout * 1000;
    await this.refresh();
    return this.waitReady(timeout, deadline);
  }

  /** {@link ready}'s poll, starting from the record as last read. */
  private async waitReady(timeout = DEFAULT_READY_TIMEOUT, deadline = Date.now() + timeout * 1000): Promise<this> {
    for (;;) {
      if (this.isReady()) {
        return this;
      }
      const d = this.dto;
      if (d.status === 'failed') {
        throw new SandboxError(`sandbox ${this.name} failed: ${d.status_reason || 'no reason given'}`);
      }
      if ((d.status === 'stopped' || d.status === 'stopping') && d.desired_state !== 'running') {
        throw new SandboxError(`sandbox ${this.name} is ${d.status}; start() starts it`);
      }
      if (Date.now() >= deadline) {
        throw new SandboxError(`sandbox ${this.name} not ready after ${timeout}s (status ${d.status})`);
      }
      await sleep(Sandbox.pollIntervalMs);
      await this.refresh();
    }
  }

  private isReady(): boolean {
    return this.dto.status === 'running' && !!this.dto.remote_id;
  }

  /**
   * Run a command and wait for it. A string runs through `sh -c`; an array
   * runs as given. With `background: true`, returns a {@link Process} at once.
   */
  run(cmd: SandboxCommand, options: SandboxRunOptions & { background: true }): Promise<Process>;
  run(cmd: SandboxCommand, options?: SandboxRunOptions & { background?: false }): Promise<Result>;
  run(cmd: SandboxCommand, options?: SandboxRunOptions): Promise<Result | Process>;
  async run(cmd: SandboxCommand, options: SandboxRunOptions = {}): Promise<Result | Process> {
    const { command, options: exec } = execOptions(cmd, options);
    const proc = new Process(this.api, (await this.dispatch(() => this.api.startExec(this.id, command, exec))).id);
    return options.background ? proc : proc.wait();
  }

  /** Dispatch, waiting for the sandbox first and once more if its remote is still connecting. */
  private async dispatch<T>(fn: () => Promise<T>): Promise<T> {
    await this.ready();
    const deadline = Date.now() + DEFAULT_READY_TIMEOUT * 1000;
    for (;;) {
      this.api.rememberRemote(this.id, this.dto.remote_id as string);
      try {
        return await fn();
      } catch (err) {
        // 409: the remote is not connected yet (a box just started) or went away.
        if (!(err instanceof InferenceError) || err.statusCode !== 409 || Date.now() >= deadline) {
          throw wrap(err, 'running the command');
        }
      }
      await sleep(Sandbox.pollIntervalMs);
      await this.refresh();
      await this.waitReady();
    }
  }

  /** Start a stopped sandbox and wait until it is ready (`wait: false` returns at once). */
  async start(options: { wait?: boolean; timeout?: number } = {}): Promise<this> {
    this.dto = await call(`starting sandbox ${this.id}`, async () => (await this.api.start(this.id)).data);
    if (options.wait !== false) {
      await this.ready(options.timeout);
    }
    return this;
  }

  /**
   * Stop the sandbox. The record stays; start() runs it again. Running
   * commands finish first, for up to 2 minutes; `{ force: true }` stops it at
   * once, ending them.
   */
  async stop(options: StopSandboxOptions = {}): Promise<this> {
    this.dto = await call(`stopping sandbox ${this.id}`, async () => (await this.api.stop(this.id, options)).data);
    return this;
  }

  /** Stop the sandbox and remove it. */
  async delete(): Promise<void> {
    await call(`deleting sandbox ${this.id}`, () => this.api.delete(this.id));
    this.keep = true; // nothing left to stop on dispose
  }

  /**
   * `await using sb = ...` stops the sandbox at the end of the scope, unless
   * it was created with `keep: true`.
   */
  async [Symbol.asyncDispose](): Promise<void> {
    if (!this.keep) {
      await this.stop();
    }
  }
}
