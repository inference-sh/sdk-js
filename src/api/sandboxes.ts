import { HttpClient } from '../http/client.js';
import type { Response } from '../http/response.js';
import { InferenceError } from '../http/errors.js';
import { base64ToBytes, type FilesAPI } from './files.js';
import {
  AddSandboxGrantsRequest,
  CreateSandboxRequest,
  CursorListRequest,
  CursorListResponse,
  DesktopAction,
  DesktopResult,
  EgressGrantDTO,
  EnforcementMode,
  EntitlementType,
  FileDTO as File,
  SandboxCredential,
  SandboxDTO,
  SandboxGrantRequestBody,
  StopSandboxRequest,
  UpdateSandboxRequest,
} from '../types.js';

// TODO(models): use the generated types once the models release carries them.

/** One command run on a remote (the API's ExecRunDTO, the fields read here). */
export interface SandboxExecRun {
  id: string;
  status: 'queued' | 'pending' | 'running' | 'exited' | 'killed' | 'denied';
  exit_code?: number;
  timed_out?: boolean;
  error?: string;
  /** The seq of the last output chunk kept. */
  last_seq?: number;
  /** The run printed more than its output budget; the chunks past it were not kept. */
  output_truncated?: boolean;
  [key: string]: unknown;
}

/** One chunk of a run's output (the API's ExecRunOutputDTO). */
export interface SandboxExecOutput {
  id: string;
  exec_run_id: string;
  /** Chunks are numbered from 1, in the order the command wrote them. */
  seq: number;
  stream: 'stdout' | 'stderr';
  /** The bytes, base64. */
  data: string;
  created_at?: string;
}

/** A run's statuses once it has finished. */
export const EXEC_RUN_FINISHED: ReadonlySet<SandboxExecRun['status']> = new Set(['exited', 'killed', 'denied']);

/** The most output chunks one {@link SandboxesAPI.execOutput} call answers. */
export const EXEC_OUTPUT_PAGE = 2000;

/** How much of each stream {@link SandboxesAPI.exec} returns: the last MiB. */
const EXEC_TAIL_BYTES = 1 << 20;

/** The result of {@link SandboxesAPI.exec}: the run, and the last MiB of each stream. */
export interface SandboxExecResult {
  run: SandboxExecRun;
  /**
   * false: the command was still running when the wait ran out; it keeps
   * running. Read from `run.status`.
   */
  done: boolean;
  stdout: string;
  stderr: string;
}

export interface SandboxExecOptions {
  args?: string[];
  cwd?: string;
  /** KEY=VALUE entries. */
  env?: string[];
  /** Kill the command after this long (ms). */
  timeoutMs?: number;
  /** Written to the command's standard input, which is then closed. */
  stdin?: string;
  /** How long to wait for it to finish, in seconds above 0. Default 60. */
  waitSeconds?: number;
}

/** One entry of a directory on a running sandbox. */
export interface SandboxFileEntry {
  name: string;
  kind: 'file' | 'dir' | 'link' | 'other';
  size: number;
  /** Octal permission bits, e.g. "644". */
  mode: string;
  modified_at?: string;
}

/**
 * An import or an export: the path on the box, the platform file on the
 * other side (its `size` is the file's) and, for an export, a short-lived
 * URL that downloads it.
 */
export interface SandboxFileTransfer {
  path: string;
  file?: File;
  download_url?: string;
  /**
   * The command on the box that moved the bytes, as it ended. Absent from
   * an older API, which answered once the bytes had moved, and from the
   * export of an empty file.
   */
  run?: SandboxExecRun;
}

/** An import or export whose command on the box did not exit 0. */
export class SandboxTransferError extends Error {
  constructor(
    message: string,
    readonly path: string,
    /** The command that moved the bytes, as it ended; absent when the API answered no run. */
    readonly run?: SandboxExecRun,
    /** The end of its stderr, where the transfer prints why it failed. */
    readonly stderr = ''
  ) {
    super(message);
    this.name = 'SandboxTransferError';
  }
}

export interface SandboxWaitExecOptions {
  /** Return the run as last read once this many ms have passed, even if it has not ended. Default: no limit. */
  timeoutMs?: number;
  /** The run as already read (e.g. just started), so the first poll waits. */
  run?: SandboxExecRun;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * One team limit and its use now (the API's ResourceUsage). A `warn` limit
 * (kept disks, snapshots) is soft: going past it is not refused.
 * TODO(models): use the generated ResourceUsage once the models release carries it.
 */
export interface SandboxResourceUsage {
  /** "sandboxes", "sandbox_vcpus", or another sandbox_* resource. */
  resource: string;
  label: string;
  unit?: string;
  type: EntitlementType;
  usage: number;
  /** Not read when `unlimited`. */
  limit: number;
  unlimited: boolean;
  enabled: boolean;
  mode?: EnforcementMode;
}

export interface SandboxRange {
  default: number;
  max: number;
}

/** What the team may run now, and the sizes one sandbox may ask for. */
export interface SandboxLimits {
  /**
   * `sandboxes` (running at once) and every sandbox_* limit (e.g.
   * `sandbox_vcpus`), sorted by resource.
   */
  limits: SandboxResourceUsage[];
  vcpus_per_sandbox: SandboxRange;
  memory_mib: SandboxRange;
  disk_mib: SandboxRange;
  /** Seconds; 0 never stops. */
  idle_timeout_default: number;
  idle_timeout_min: number;
  idle_timeout_max: number;
  /** Seconds a stopped sandbox's disk is kept. */
  disk_kept_for: number;
}

const filesPath = (id: string, path: string) =>
  `/sandboxes/${encodeURIComponent(id)}/files?path=${encodeURIComponent(path)}`;

/** Options for SandboxesAPI.stop and Sandbox.stop. */
/** The stop body: `force` ends running commands at once; `keep_disk` sets whether this and later stops keep the disk. */
export type StopSandboxOptions = StopSandboxRequest;

/**
 * Sandboxes API
 *
 * A sandbox is a box on one of our engines that runs belt and connects back
 * as a remote. The owner sets what it should be (running, stopped, deleted);
 * start, stop and delete answer at once and the status follows.
 */
export class SandboxesAPI {
  /** The first wait between polls of a run, in ms; each next one is longer, up to {@link pollMaxMs}. */
  static pollFirstMs = 300;
  /** The longest wait between polls of a run, in ms. */
  static pollMaxMs = 2000;

  /** files uploads and deletes the storage copy writeFile and readFile move bytes through. */
  constructor(private readonly http: HttpClient, private readonly files?: FilesAPI) { }

  /** Each sandbox's remote id, as exec last found it. */
  private readonly remoteIds = new Map<string, string>();

  /**
   * List the caller's sandboxes with cursor-based pagination
   */
  async list(params?: Partial<CursorListRequest>): Promise<Response<CursorListResponse<SandboxDTO>>> {
    return this.http.request<CursorListResponse<SandboxDTO>>('post', '/sandboxes/list', { data: params });
  }

  /**
   * Get a sandbox by ID
   */
  async get(id: string): Promise<Response<SandboxDTO>> {
    return this.http.request<SandboxDTO>('get', `/sandboxes/${id}`);
  }

  /**
   * Create a sandbox. Sizes left out take the defaults; it starts on its own.
   */
  async create(data: CreateSandboxRequest): Promise<Response<SandboxDTO>> {
    return this.http.request<SandboxDTO>('post', '/sandboxes', { data });
  }

  /**
   * Change a sandbox's settings (PATCH): the fields given change, the rest
   * stay. `keep_disk: false` on a stopped sandbox drops the disk it keeps.
   */
  async update(id: string, data: UpdateSandboxRequest): Promise<Response<SandboxDTO>> {
    return this.http.request<SandboxDTO>('patch', `/sandboxes/${id}`, { data });
  }

  /**
   * Start a stopped sandbox. It boots on its kept disk if it has one, else a
   * new one from the image; its remote is the same.
   */
  async start(id: string): Promise<Response<SandboxDTO>> {
    return this.http.request<SandboxDTO>('post', `/sandboxes/${id}/start`);
  }

  /**
   * Stop a sandbox. The record and its remote stay. A plain stop lets running
   * commands finish, for up to 2 minutes, and refuses new ones meanwhile;
   * `force` stops it at once, ending what runs. `keep_disk` sets whether this
   * and later stops keep the disk (left out, the sandbox's setting holds).
   */
  async stop(id: string, options: StopSandboxOptions = {}): Promise<Response<SandboxDTO>> {
    this.remoteIds.delete(id);
    const data: StopSandboxRequest = {};
    if (options.force) data.force = true;
    if (options.keep_disk !== undefined) data.keep_disk = options.keep_disk;
    // A plain stop sends no body.
    return this.http.request<SandboxDTO>('post', `/sandboxes/${id}/stop`, Object.keys(data).length ? { data } : {});
  }

  /**
   * Stop a sandbox, then remove the record and its remote
   */
  async delete(id: string): Promise<Response<void>> {
    this.remoteIds.delete(id);
    return this.http.request<void>('delete', `/sandboxes/${id}`);
  }

  /**
   * Run a command on a running sandbox and wait for it (up to
   * `waitSeconds`, default 60). Returns the run with the last MiB of stdout
   * and stderr; `done` is false when it is still running. It starts the run,
   * then polls it: no request is held open.
   */
  async exec(id: string, command: string, options: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    const wait = options.waitSeconds ?? 60;
    if (!(wait > 0) || !Number.isFinite(wait)) {
      throw new RangeError(`waitSeconds is seconds above 0, not ${wait}`);
    }
    const started = await this.startExec(id, command, options);
    const run = await this.waitExec(started.id, { timeoutMs: wait * 1000, run: started });
    const { stdout, stderr } = await this.outputTail(run.id);
    return { run, done: EXEC_RUN_FINISHED.has(run.status), stdout, stderr };
  }

  /**
   * Start a command on a running sandbox and return its run at once. Follow
   * it with {@link waitExec}, {@link getExec} and {@link execOutput}; end it
   * with {@link killExec}.
   */
  async startExec(id: string, command: string, options: Omit<SandboxExecOptions, 'waitSeconds'> = {}): Promise<SandboxExecRun> {
    return this.dispatch<SandboxExecRun>(id, command, options);
  }

  /**
   * Poll a run until it has ended (or `timeoutMs` has passed) and return it
   * as last read. Polls start {@link SandboxesAPI.pollFirstMs} apart and
   * back off to {@link SandboxesAPI.pollMaxMs}.
   */
  async waitExec(runId: string, options: SandboxWaitExecOptions = {}): Promise<SandboxExecRun> {
    const deadline = options.timeoutMs !== undefined ? Date.now() + options.timeoutMs : Infinity;
    let delay = SandboxesAPI.pollFirstMs;
    let run = options.run ?? (await this.getExec(runId));
    while (!EXEC_RUN_FINISHED.has(run.status)) {
      const left = deadline - Date.now();
      if (left <= 0) {
        break;
      }
      await sleep(Math.min(delay, left));
      delay = Math.min(delay * 2, SandboxesAPI.pollMaxMs);
      run = await this.getExec(runId);
    }
    return run;
  }

  /** A run by its id: its status and, once it has ended, its exit code. */
  async getExec(runId: string): Promise<SandboxExecRun> {
    return (await this.http.request<SandboxExecRun>('get', `/execs/${encodeURIComponent(runId)}`)).data;
  }

  /**
   * A run's output chunks after seq `afterSeq` (0 for all), in order, at
   * most {@link EXEC_OUTPUT_PAGE} per call.
   */
  async execOutput(runId: string, afterSeq = 0): Promise<SandboxExecOutput[]> {
    const res = await this.http.request<SandboxExecOutput[] | null>('get', `/execs/${encodeURIComponent(runId)}/output`, {
      params: { after_seq: afterSeq },
    });
    return res.data ?? [];
  }

  /** Kill a running command. */
  async killExec(runId: string): Promise<void> {
    await this.http.request<void>('post', `/execs/${encodeURIComponent(runId)}/signal`);
  }

  /** The last MiB of each of a run's streams, read page by page from its kept output. */
  private async outputTail(runId: string): Promise<{ stdout: string; stderr: string }> {
    const kept = { stdout: [] as Uint8Array[], stderr: [] as Uint8Array[] };
    const size = { stdout: 0, stderr: 0 };
    let after = 0;
    for (;;) {
      const page = await this.execOutput(runId, after);
      for (const c of page) {
        after = Math.max(after, c.seq);
        const bytes = base64ToBytes(c.data);
        const chunks = kept[c.stream];
        chunks.push(bytes);
        size[c.stream] += bytes.length;
        // Drop whole chunks the last MiB no longer needs.
        while (chunks.length > 1 && size[c.stream] - chunks[0].length >= EXEC_TAIL_BYTES) {
          size[c.stream] -= (chunks.shift() as Uint8Array).length;
        }
      }
      if (page.length < EXEC_OUTPUT_PAGE) {
        break;
      }
    }
    const tail = (chunks: Uint8Array[], n: number) => {
      const all = new Uint8Array(n);
      let at = 0;
      for (const c of chunks) {
        all.set(c, at);
        at += c.length;
      }
      return new TextDecoder().decode(all.subarray(Math.max(0, n - EXEC_TAIL_BYTES)));
    };
    return { stdout: tail(kept.stdout, size.stdout), stderr: tail(kept.stderr, size.stderr) };
  }

  /**
   * Wait for an import's or export's command to end. The API answers with
   * that run, or (an older API) once the bytes have moved, without one.
   */
  private async settle(what: 'import' | 'export', t: SandboxFileTransfer): Promise<SandboxFileTransfer> {
    if (!t.run) {
      if (!t.file) {
        // An older API's late failure: a problem body under its 200.
        const detail = (t as { detail?: unknown }).detail;
        throw new SandboxTransferError(
          `the ${what} of ${t.path ?? 'the file'} failed: ${typeof detail === 'string' ? detail : 'the API answered no file and no run'}`,
          t.path
        );
      }
      return t;
    }
    const run = await this.waitExec(t.run.id, { run: t.run });
    if (run.status === 'exited' && run.exit_code === 0) {
      return { ...t, run };
    }
    const stderr = (await this.outputTail(run.id).catch(() => ({ stderr: '' }))).stderr.trim();
    const how = run.status === 'exited' ? `exited with code ${run.exit_code}` : `was ${run.status}`;
    const tail = stderr.split('\n').slice(-5).join('\n');
    throw new SandboxTransferError(`the ${what} of ${t.path} failed: its command ${how}${tail ? `: ${tail}` : ''}`, t.path, run, stderr);
  }

  /** POST the command to the sandbox's remote, looking the remote up again once if the kept one is gone. */
  private async dispatch<T>(id: string, command: string, options: SandboxExecOptions): Promise<T> {
    const run = async (remoteId: string) => {
      const res = await this.http.request<T>('post', `/remotes/${encodeURIComponent(remoteId)}/execs`, {
        data: {
          command,
          args: options.args,
          cwd: options.cwd,
          env: options.env,
          stdin: options.stdin,
          timeout_ms: options.timeoutMs,
        },
      });
      return res.data;
    };
    const cached = this.remoteIds.get(id);
    if (cached) {
      try {
        return await run(cached);
      } catch (err) {
        // The remote went away or is not connected: look the sandbox up again.
        if (!(err instanceof InferenceError) || (err.statusCode !== 404 && err.statusCode !== 409)) {
          throw err;
        }
        this.remoteIds.delete(id);
      }
    }
    return run(await this.remoteId(id));
  }

  /**
   * @internal Keep a remote id the caller already read, so the next exec on
   * the sandbox does not look it up.
   */
  rememberRemote(id: string, remoteId: string): void {
    this.remoteIds.set(id, remoteId);
  }

  /** The remote of a running sandbox, looked up and kept for the next exec. */
  private async remoteId(id: string): Promise<string> {
    const sandbox = (await this.get(id)).data;
    if (sandbox.status !== 'running') {
      throw new Error(`sandbox ${id} is ${sandbox.status}, not running; start it first`);
    }
    if (!sandbox.remote_id) {
      throw new Error(`sandbox ${id} has no remote yet; wait until it is running`);
    }
    this.remoteIds.set(id, sandbox.remote_id);
    return sandbox.remote_id;
  }

  /** List the directory at an absolute path on a running sandbox. */
  async listFiles(id: string, path: string): Promise<Response<SandboxFileEntry[]>> {
    return this.http.request<SandboxFileEntry[]>('get', filesPath(id, path));
  }

  /** Delete a file (not a directory) on a running sandbox. */
  async deleteFile(id: string, path: string): Promise<void> {
    await this.http.request<void>('delete', filesPath(id, path));
  }

  /**
   * Have a running sandbox download a platform file (see `files.upload`) to
   * an absolute path. The bytes go from storage to the box directly. It
   * resolves once they are written; a failure throws
   * {@link SandboxTransferError} with the reason the box gave.
   */
  async importFile(id: string, path: string, fileId: string): Promise<SandboxFileTransfer> {
    const res = await this.http.request<SandboxFileTransfer>('post', `/sandboxes/${encodeURIComponent(id)}/files/import`, {
      data: { path, file_id: fileId },
    });
    return this.settle('import', res.data);
  }

  /**
   * Have a running sandbox upload the file at an absolute path into a new
   * platform file of yours. It resolves once the upload is done; then
   * `download_url` fetches it, until 15 minutes after the export began. A
   * failure throws {@link SandboxTransferError} with the reason the box gave.
   */
  async exportFile(id: string, path: string): Promise<SandboxFileTransfer> {
    return this.settle('export', await this.startExport(id, path));
  }

  /** POST the export; its run (if any) is still moving the bytes. */
  private async startExport(id: string, path: string): Promise<SandboxFileTransfer> {
    const res = await this.http.request<SandboxFileTransfer>('post', `/sandboxes/${encodeURIComponent(id)}/files/export`, {
      data: { path },
    });
    return res.data;
  }

  /**
   * Read a file from a running sandbox. It goes through your file storage
   * (an export, then a download); the storage copy is deleted after.
   */
  async readFile(id: string, path: string): Promise<Uint8Array> {
    // Without it the export's storage copy could not be deleted after.
    if (!this.files) {
      throw new Error('readFile needs the files API: use the client\'s sandboxes, not a bare SandboxesAPI');
    }
    const files = this.files;
    const started = await this.startExport(id, path);
    try {
      // The download URL reads the file only once the upload has ended well.
      const t = await this.settle('export', started);
      if (!t.download_url) {
        throw new Error(`the export of ${path} returned no download URL`);
      }
      const res = await fetch(t.download_url);
      if (!res.ok) {
        throw new Error(`downloading ${path} from storage: HTTP ${res.status}`);
      }
      return new Uint8Array(await res.arrayBuffer());
    } finally {
      if (started.file?.id) {
        await files.delete(started.file.id).catch(() => undefined);
      }
    }
  }

  /** Read a UTF-8 text file from a running sandbox; a leading BOM is kept. */
  async readTextFile(id: string, path: string): Promise<string> {
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await this.readFile(id, path));
  }

  /**
   * Write a file on a running sandbox, making its directory. It goes
   * through your file storage (an upload, then an import), so it can be as
   * large as one upload; the storage copy is deleted after. Storage takes
   * no empty upload: make an empty file with {@link exec} (`touch`).
   */
  async writeFile(id: string, path: string, content: Uint8Array | string | Blob): Promise<SandboxFileTransfer> {
    if (!this.files) {
      throw new Error('writeFile needs the files API: use the client\'s sandboxes, not a bare SandboxesAPI');
    }
    const blob = content instanceof Blob ? content : new Blob([typeof content === 'string' ? new TextEncoder().encode(content) : content as BlobPart]);
    if (blob.size === 0) {
      throw new RangeError(`${path}: an empty file is not uploaded; make it with exec('touch')`);
    }
    const name = path.split('/').pop() || 'file';
    const file = await this.files.upload(blob, { filename: name });
    try {
      // importFile resolves once the box has the bytes: the storage copy is unused after.
      return await this.importFile(id, path, file.id);
    } finally {
      await this.files.delete(file.id).catch(() => undefined);
    }
  }

  /**
   * The sandbox's logins (its egress grants): each provider, its mode and
   * state. An asked grant carries `interrupt_id`, the owner's open ask.
   */
  async listGrants(id: string): Promise<Response<EgressGrantDTO[]>> {
    return this.http.request<EgressGrantDTO[]>('get', `/sandboxes/${encodeURIComponent(id)}/grants`);
  }

  /**
   * Add logins to a sandbox made already, in the shape create takes
   * (`[{ slug: 'github-app', mode: 'ask' }]`). Owner only. A running box
   * gets them without a restart. Answers the sandbox's grants of them.
   */
  async addGrants(id: string, credentials: SandboxCredential[]): Promise<Response<EgressGrantDTO[]>> {
    return this.http.request<EgressGrantDTO[]>('post', `/sandboxes/${encodeURIComponent(id)}/grants`, {
      data: { credentials } satisfies AddSandboxGrantsRequest,
    });
  }

  /** Take a provider's login (its slug) away from a sandbox. Owner only. Answers the ended grant. */
  async revokeGrant(id: string, provider: string): Promise<Response<EgressGrantDTO>> {
    return this.http.request<EgressGrantDTO>(
      'delete',
      `/sandboxes/${encodeURIComponent(id)}/grants/${encodeURIComponent(provider)}`
    );
  }

  /**
   * Ask the sandbox's owner for a provider's login. Only with the
   * sandbox's own token (from inside the box); it never grants. Answers the
   * grant: allowed when the box has the login already, asked (with
   * `interrupt_id`) while the owner decides. Asking again while an ask is
   * open answers the same one.
   */
  async requestGrant(id: string, provider: string): Promise<Response<EgressGrantDTO>> {
    return this.http.request<EgressGrantDTO>('post', `/sandboxes/${encodeURIComponent(id)}/grants/requests`, {
      data: { provider } satisfies SandboxGrantRequestBody,
    });
  }

  /**
   * Do one action on a sandbox's desktop (computer use): a screenshot, the
   * pointer, the keyboard. Coordinates are screenshot pixels. Resolves once
   * it is done, with a DesktopResult whose `screenshot.data` is the JPEG,
   * base64, when one was taken.
   */
  async desktopAct(id: string, action: DesktopAction): Promise<Response<DesktopResult>> {
    return this.http.request<DesktopResult>('post', `/sandboxes/${encodeURIComponent(id)}/desktop/actions`, {
      data: action,
    });
  }

  /** What the team may run now, and the sizes one sandbox may ask for. */
  async limits(): Promise<Response<SandboxLimits>> {
    return this.http.request<SandboxLimits>('get', '/sandboxes/limits');
  }
}
