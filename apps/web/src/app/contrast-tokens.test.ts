import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * BIB-53 (WCAG 2.2 AA 1.4.3, 1.4.11). axe's color-contrast rule can't run in jsdom (no computed
 * styles), so the design tokens in globals.css are checked here instead: every text/background
 * pair the screens use reaches 4.5:1, and borders, edges and focus outlines reach 3:1. A new token
 * or a darker canvas shows up here before it reaches a screen. Both themes are held to it.
 */
const css = readFileSync(join(__dirname, 'globals.css'), 'utf8');

const darkBlock = /:root\[data-theme='dark'\] \{([^}]*)\}/.exec(css)?.[1] ?? '';

/** The token in that theme. Dark takes the light one where it has none of its own, as the page does. */
function tokenIn(theme: 'light' | 'dark', name: string): string {
  const pattern = new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`);
  const match = (theme === 'dark' ? pattern.exec(darkBlock) : null) ?? pattern.exec(css);
  if (!match?.[1]) throw new Error(`no --color-${name} token in globals.css`);
  return match[1];
}

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** `fg` at `alpha` over `bg`, as Tailwind's `bg-muted/20` draws it. */
function over(fg: string, bg: string, alpha: number): string {
  const f = channels(fg);
  const b = channels(bg);
  return `#${f
    .map((value, i) => Math.round(alpha * value + (1 - alpha) * (b[i] ?? 0)))
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`;
}

const papers = ['canvas', 'sheet', 'surface', 'raise'] as const;
const types = ['scripture', 'observation', 'thought', 'question', 'conclusion', 'source'] as const;

type Pair = [name: string, fg: string, bg: string];

describe.each(['light', 'dark'] as const)('design token contrast, %s (BIB-53)', (theme) => {
  const token = (name: string) => tokenIn(theme, name);
  const canvas = token('canvas');
  const ink = token('ink');
  const muted = token('muted');
  const accent = token('accent');
  const onAccent = token('on-accent');
  const badge = over(muted, canvas, 0.2);
  const highlights = ['yellow', 'green', 'blue', 'pink'].map((name) => token(`highlight-${name}`));

  it.each<Pair>([
    ['ink on canvas', ink, canvas],
    ['muted on canvas', muted, canvas],
    ['accent on canvas (links, outline buttons)', accent, canvas],
    ['canvas on accent (pressed toolbar buttons)', canvas, accent],
    ['on-accent on accent (primary buttons)', onAccent, accent],
    ['ink on the AI badge (bg-muted/20)', ink, badge],
    ['muted on the AI badge (bg-muted/20)', muted, badge],
    ...papers.flatMap((paper): Pair[] =>
      ['ink', 'muted', 'accent', 'link', 'danger', 'success', 'warning'].map((text) => [
        `${text} on ${paper}`,
        token(text),
        token(paper),
      ]),
    ),
    ...types.map((type): Pair => [
      `${type} on its own tint`,
      token(`node-${type}`),
      token(`node-${type}-soft`),
    ]),
    ['on-accent on accent-hover (primary buttons, pointed at)', onAccent, token('accent-hover')],
    [
      'accent-hover on raise-hover (buttons, pointed at)',
      token('accent-hover'),
      token('raise-hover'),
    ],
    ['ink on current (chosen things)', ink, token('current')],
    ['accent-hover on current (pressed toggles)', token('accent-hover'), token('current')],
    ['muted on current (a tag on a chosen thing)', muted, token('current')],
    ['muted on track (the view not chosen)', muted, token('track')],
    ['ink on thumb (the view chosen)', ink, token('thumb')],
    ['muted on subtle (a place pointed at)', muted, token('subtle')],
    ['accent on its tint', accent, token('accent-soft')],
    ['danger on its tint', token('danger'), token('danger-soft')],
    ['ink on Scripture paper', ink, token('verse')],
    ['muted on Scripture paper (attribution)', muted, token('verse')],
    ['ink on the reader’s own words', ink, token('note')],
    ...highlights.map((fill): Pair => [`ink on highlight ${fill}`, ink, fill]),
    ...highlights.map((fill): Pair => [`muted on highlight ${fill}`, muted, fill]),
  ])('%s reaches 4.5:1 for text', (_name, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each<Pair>([
    ['muted borders and graph edges on canvas', muted, canvas],
    ['focus ring on a chosen thing', token('focus'), token('current')],
    ...papers.flatMap((paper): Pair[] => [
      [`control edges on ${paper}`, token('line-strong'), token(paper)],
      [`focus ring on ${paper}`, token('focus'), token(paper)],
    ]),
  ])('%s reaches 3:1 for non-text', (_name, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(3);
  });

  it.each(['ground-light', 'ground', 'ground-deep'])('draws wires at 3:1 on %s', (ground) => {
    expect(contrast(token('wire'), token(ground))).toBeGreaterThanOrEqual(3);
  });
});

describe('globals.css', () => {
  it('has a dark value for every token that holds a paper, a text or an edge', () => {
    const names = [
      ...papers,
      ...types.flatMap((type) => [`node-${type}`, `node-${type}-soft`]),
      ...['ink', 'muted', 'line', 'line-strong', 'accent', 'accent-hover', 'on-accent', 'focus'],
      ...['link', 'danger', 'success', 'warning', 'verse', 'note', 'wire', 'ground'],
      ...['edge', 'current-step', 'track', 'thumb', 'shade'],
    ];
    expect(names.filter((name) => !darkBlock.includes(`--color-${name}:`))).toStrictEqual([]);
  });

  it('draws the arrows of a select in the colors of its theme', () => {
    for (const theme of ['light', 'dark'] as const) {
      const block = theme === 'dark' ? darkBlock : css.replace(darkBlock, '');
      const stroke = (name: string) =>
        new RegExp(`--select-${name}: url\\([^\\n]*stroke='%23([0-9a-f]{6})'`).exec(block)?.[1];
      const hover = tokenIn(theme, 'accent-hover').slice(1);
      expect([stroke('arrow-open'), stroke('tick')]).toStrictEqual([hover, hover]);
      expect(contrast(`#${stroke('arrow')}`, tokenIn(theme, 'raise'))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('draws graph edges and focus with the tokens, not React Flow’s low-contrast defaults', () => {
    expect(css).toContain('--xy-edge-stroke: var(--color-muted)');
    expect(css).toMatch(/\n:focus-visible \{\s*outline: 3px solid var\(--color-focus\)/);
    // A focused item is ringed on its block and its label instead of round its empty box.
    expect(css).toMatch(
      /__node-study\.selectable:focus-visible \.scene-outline \{\s*stroke: var\(--color-focus\)/,
    );
    expect(css).toMatch(
      /__node-study\.selectable:focus-visible \.scene-label \{\s*outline: 3px solid var\(--color-focus\)/,
    );
  });

  it('draws React Flow’s attribution link in muted ink on a canvas-coloured panel', () => {
    expect(css).toMatch(
      /\.react-flow \.react-flow__attribution \{\s*background: var\(--color-canvas\)/,
    );
    expect(css).toMatch(
      /\.react-flow \.react-flow__attribution a \{\s*color: var\(--color-muted\)/,
    );
  });
});
