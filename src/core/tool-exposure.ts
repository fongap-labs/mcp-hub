/**
 * Controls how many authorized tools appear in `tools/list`.
 *
 * - full: every authorized tool is exposed.
 * - on-demand: no tools are exposed up front; the client is expected to use
 *   the hub discovery tool and call tools by name.
 * - hybrid: a bounded, deterministic subset is exposed together with the
 *   discovery tool, keeping the model context small.
 *
 * Authorization is applied before exposure: this never widens access.
 */

export const TOOL_EXPOSURE_MODES = ['full', 'on-demand', 'hybrid'] as const;
export type ToolExposureMode = (typeof TOOL_EXPOSURE_MODES)[number];

export interface ExposureOptions {
  mode: ToolExposureMode;
  /** Maximum exposed tools in hybrid mode. */
  maxTools?: number;
}

export interface ExposureResult {
  mode: ToolExposureMode;
  exposed: string[];
  hiddenCount: number;
}

export function isToolExposureMode(value: unknown): value is ToolExposureMode {
  return typeof value === 'string' && (TOOL_EXPOSURE_MODES as readonly string[]).includes(value);
}

export function selectExposedTools(toolIds: readonly string[], { mode, maxTools = 20 }: ExposureOptions): ExposureResult {
  if (!isToolExposureMode(mode)) throw new TypeError('invalid_exposure_mode');
  if (!Number.isSafeInteger(maxTools) || maxTools < 1 || maxTools > 100) throw new TypeError('invalid_max_tools');
  const ordered = [...new Set(toolIds)].sort((a, b) => a.localeCompare(b));
  if (mode === 'full') return { mode, exposed: ordered, hiddenCount: 0 };
  if (mode === 'on-demand') return { mode, exposed: [], hiddenCount: ordered.length };
  const exposed = ordered.slice(0, maxTools);
  return { mode, exposed, hiddenCount: ordered.length - exposed.length };
}
