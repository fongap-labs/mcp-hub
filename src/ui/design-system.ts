/**
 * Single source for the admin UI design tokens. Every visual constant used by
 * the admin pages is exported here (and as CSS custom properties), so themes
 * and locales stay consistent across modules.
 */

export interface DesignTokens {
  readonly color: Readonly<Record<'brand' | 'danger' | 'success' | 'warning' | 'surface' | 'text' | 'muted' | 'field' | 'fieldText', string>>;
  readonly spacing: Readonly<Record<'xs' | 'sm' | 'md' | 'lg' | 'xl', string>>;
  readonly radius: Readonly<Record<'sm' | 'md', string>>;
  readonly typography: {
    readonly family: string;
    readonly size: Readonly<Record<'body' | 'small' | 'title', string>>;
  };
  readonly breakpoint: Readonly<Record<'admin', string>>;
}

export const DESIGN_TOKENS: DesignTokens = Object.freeze({
  color: Object.freeze({
    brand: '#286F78',
    danger: '#b3261e',
    success: '#1a7f37',
    warning: '#9a6700',
    surface: 'Canvas',
    text: 'CanvasText',
    muted: 'GrayText',
    field: 'Field',
    fieldText: 'FieldText',
  }),
  spacing: Object.freeze({ xs: '.25rem', sm: '.5rem', md: '1rem', lg: '1.5rem', xl: '2rem' }),
  radius: Object.freeze({ sm: '.4rem', md: '10px' }),
  typography: Object.freeze({
    family: "system-ui,-apple-system,'Segoe UI',sans-serif",
    size: Object.freeze({ body: '1rem', small: '.9rem', title: '1.4rem' }),
  }),
  breakpoint: Object.freeze({ admin: '940px' }),
});

function flatten(prefix: string, value: unknown, output: Array<[string, string]>): void {
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) flatten(prefix === '' ? key : prefix + '-' + key, child, output);
    return;
  }
  if (typeof value !== 'string' || !value || /[;{}]/.test(value)) throw new TypeError('invalid_design_token_' + prefix);
  output.push([prefix, value]);
}

/** Stable, deterministic CSS custom properties (`--mcp-color-brand`, ...). */
export function cssVariables(tokens: DesignTokens = DESIGN_TOKENS): string {
  const output: Array<[string, string]> = [];
  flatten('', tokens, output);
  return ':root{' + output.map(([name, value]) => `--mcp-${name}:${value}`).join(';') + '}';
}
