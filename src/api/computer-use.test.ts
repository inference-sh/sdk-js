import { HttpClient } from '../http/client.js';
import { FilesAPI } from './files.js';
import { SandboxesAPI } from './sandboxes.js';
import { Sandbox, SandboxError, screenshotBytes } from './sandbox.js';
import { AnthropicComputer, computerAction } from './computer-use.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

function ok(data: unknown) {
  mockFetch.mockResolvedValueOnce({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify({ success: true, data })) });
}
const call = (i: number): [string, RequestInit] => mockFetch.mock.calls[i] as [string, RequestInit];
const body = (i: number) => JSON.parse(call(i)[1].body as string);

const shot = {
  screen: { w: 1920, h: 1080 },
  image: { w: 1280, h: 720 },
  cursor: { x: 5, y: 6 },
  screenshot: { w: 1280, h: 720, size: 4, content_type: 'image/jpeg', data: Buffer.from('jpeg').toString('base64') },
};

async function handle() {
  ok({ id: 'sb1', name: 'box', status: 'running', desired_state: 'running', remote_id: 'rm1' });
  const http = new HttpClient({ apiKey: 'k', baseUrl: 'https://api.test' });
  const sb = await Sandbox.get('sb1', { sandboxes: new SandboxesAPI(http, new FilesAPI(http)) });
  mockFetch.mockClear();
  return sb;
}

describe('sandbox.desktop', () => {
  beforeEach(() => jest.clearAllMocks());

  it('takes a screenshot and acts, one POST each', async () => {
    const sb = await handle();
    ok(shot);
    const res = await sb.desktop.screenshot({ region: { x: 0, y: 0, w: 10, h: 10 } });
    expect(new TextDecoder().decode(screenshotBytes(res))).toBe('jpeg');
    ok({ ...shot, screenshot: undefined });
    await sb.desktop.act({ kind: 'click', x: 640, y: 360 });
    expect(call(0)[0]).toBe('https://api.test/sandboxes/sb1/desktop/actions');
    expect(body(0)).toEqual({ kind: 'screenshot', region: { x: 0, y: 0, w: 10, h: 10 } });
    expect(body(1)).toEqual({ kind: 'click', x: 640, y: 360 });
  });

  it('refuses an action with no kind before any call', async () => {
    const sb = await handle();
    await expect(sb.desktop.act({} as never)).rejects.toBeInstanceOf(SandboxError);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('AnthropicComputer', () => {
  beforeEach(() => jest.clearAllMocks());

  it('maps the computer tool actions onto desktop actions', () => {
    expect(computerAction({ action: 'triple_click', coordinate: [1, 2] }).action).toEqual({ kind: 'click', button: 'left', count: 3, x: 1, y: 2, screenshot: true });
    expect(computerAction({ action: 'left_click_drag', start_coordinate: [1, 2], coordinate: [3, 4] }).action).toEqual({ kind: 'drag', x: 1, y: 2, to_x: 3, to_y: 4, screenshot: true });
    expect(computerAction({ action: 'zoom', region: [10, 10, 110, 60] }, 960).action).toEqual({ kind: 'screenshot', region: { x: 10, y: 10, w: 100, h: 50 }, max_side: 960 });
    expect(computerAction({ action: 'wait', duration: 2 })).toEqual({ action: { kind: 'screenshot' }, pauseMs: 2000 });
    expect(computerAction({ action: 'hold_key', text: 'shift', duration: 0.5 }).action).toEqual({ kind: 'key', keys: 'shift', hold_ms: 500, screenshot: true });
    expect(() => computerAction({ action: 'teleport' })).toThrow(SandboxError);
  });

  it('answers text and the screenshot as an image block', async () => {
    const sb = await handle();
    ok(shot);
    const blocks = await new AnthropicComputer(sb).run({ action: 'left_click', coordinate: [640, 360] });
    expect(blocks[1]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: shot.screenshot.data } });
    expect(blocks[0].type === 'text' && blocks[0].text).not.toContain(shot.screenshot.data);
    expect(body(0)).toEqual({ kind: 'click', button: 'left', count: 1, x: 640, y: 360, screenshot: true });
  });
});
