import type { DesktopAction, DesktopResult } from '../types.js';
import { SandboxError, type Sandbox } from './sandbox.js';

/**
 * Drive a sandbox's desktop from Anthropic's computer-use tool.
 *
 * `new AnthropicComputer(sandbox).run(toolInput)` takes the input of a
 * `computer` tool call (`{ action: 'left_click', coordinate: [x, y] }`) and
 * resolves to the tool result's content blocks: a text block with what the
 * action reports, and the screenshot after it as an image block. Every
 * action maps onto one `sandbox.desktop.act`; coordinates are the
 * screenshot's pixels on both sides, so they pass through unchanged.
 */

/** The input of one `computer` tool call. */
export interface ComputerToolInput {
  action: string;
  coordinate?: [number, number];
  start_coordinate?: [number, number];
  text?: string;
  scroll_direction?: 'up' | 'down' | 'left' | 'right';
  scroll_amount?: number;
  duration?: number;
  region?: [number, number, number, number];
}

/** A content block of the tool result. */
export type ComputerContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };

const CLICKS: Record<string, [string, number]> = {
  left_click: ['left', 1],
  right_click: ['right', 1],
  middle_click: ['middle', 1],
  double_click: ['left', 2],
  triple_click: ['left', 3],
};

function point(v: unknown, name: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2) {
    throw new SandboxError(`${name} must be [x, y]`);
  }
  return [Math.round(Number(v[0])), Math.round(Number(v[1]))];
}

/**
 * The desktop action for one computer tool call, and how long to wait
 * before it, in ms (`wait`: a screenshot after the pause).
 */
export function computerAction(input: ComputerToolInput, maxSide?: number): { action: DesktopAction; pauseMs: number } {
  let a: DesktopAction = { kind: 'screenshot' };
  let pauseMs = 0;
  const at = input.coordinate != null ? point(input.coordinate, 'coordinate') : undefined;
  const xy = at ? { x: at[0], y: at[1] } : {};
  const click = CLICKS[input.action];
  if (click) {
    a = { kind: 'click', button: click[0], count: click[1], ...xy, ...(input.text ? { keys: input.text } : {}), screenshot: true };
  } else {
    switch (input.action) {
      case 'mouse_move':
        a = { kind: 'move', ...xy, screenshot: true };
        break;
      case 'left_click_drag': {
        const [x, y] = point(input.start_coordinate, 'start_coordinate');
        const [toX, toY] = point(input.coordinate, 'coordinate');
        a = { kind: 'drag', x, y, to_x: toX, to_y: toY, screenshot: true };
        break;
      }
      case 'left_mouse_down':
      case 'left_mouse_up':
        a = { kind: input.action === 'left_mouse_down' ? 'down' : 'up', ...xy, screenshot: true };
        break;
      case 'scroll':
        a = {
          kind: 'scroll',
          ...xy,
          direction: input.scroll_direction ?? 'down',
          amount: input.scroll_amount ?? 3,
          ...(input.text ? { keys: input.text } : {}),
          screenshot: true,
        };
        break;
      case 'type':
        a = { kind: 'type', text: input.text ?? '', screenshot: true };
        break;
      case 'key':
        a = { kind: 'key', keys: input.text ?? '', screenshot: true };
        break;
      case 'hold_key':
        a = { kind: 'key', keys: input.text ?? '', hold_ms: Math.round((input.duration ?? 1) * 1000), screenshot: true };
        break;
      case 'wait':
        pauseMs = Math.round((input.duration ?? 1) * 1000);
        break;
      case 'screenshot':
      case 'cursor_position':
        break;
      case 'zoom': {
        const r = input.region;
        if (!Array.isArray(r) || r.length !== 4) {
          throw new SandboxError('zoom needs region [x1, y1, x2, y2]');
        }
        a = { kind: 'screenshot', region: { x: r[0], y: r[1], w: r[2] - r[0], h: r[3] - r[1] } };
        break;
      }
      default:
        throw new SandboxError(`unknown computer action ${JSON.stringify(input.action)}`);
    }
  }
  if (maxSide) {
    a.max_side = maxSide;
  }
  return { action: a, pauseMs };
}

/** The tool result's content blocks for a desktop action's result. */
export function computerContent(input: ComputerToolInput, result: DesktopResult): ComputerContentBlock[] {
  const { screenshot, ...facts } = result;
  const blocks: ComputerContentBlock[] = [];
  if (input.action === 'cursor_position') {
    blocks.push({ type: 'text', text: `X=${result.cursor?.x},Y=${result.cursor?.y}` });
  } else {
    const shot = screenshot ? { ...screenshot, data: undefined } : undefined;
    blocks.push({ type: 'text', text: JSON.stringify(shot ? { ...facts, screenshot: shot } : facts) });
  }
  if (screenshot?.data) {
    blocks.push({ type: 'image', source: { type: 'base64', media_type: screenshot.content_type || 'image/jpeg', data: screenshot.data } });
  }
  return blocks;
}

/** Anthropic's `computer` tool on a {@link Sandbox}'s desktop. */
export class AnthropicComputer {
  constructor(readonly sandbox: Sandbox, readonly options: { maxSide?: number } = {}) {}

  /** The tool for a Messages request, its display the screenshot's size. */
  async toolParam(type = 'computer_20250124', name = 'computer') {
    const res = await this.sandbox.desktop.screenshot({ max_side: this.options.maxSide });
    return { type, name, display_width_px: res.image.w, display_height_px: res.image.h };
  }

  /** Do one computer tool call; resolves to its result's content blocks. */
  async run(input: ComputerToolInput): Promise<ComputerContentBlock[]> {
    const { action, pauseMs } = computerAction(input, this.options.maxSide);
    if (pauseMs > 0) {
      await new Promise((r) => setTimeout(r, pauseMs));
    }
    return computerContent(input, await this.sandbox.desktop.act(action));
  }
}
