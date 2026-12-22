/**
 * Canvas text draws with whatever font is loaded at that instant. If a web font
 * has not finished loading when export starts, the first frames silently fall
 * back to a system font. Call ensureFontsReady before rendering frames.
 */

export const DEFAULT_RENDER_FONTS = ['Plus Jakarta Sans', 'JetBrains Mono'] as const;

const SAMPLE_TEXT = 'AaĞğİıŞşÇçÖöÜü';
const WEIGHTS = [400, 500, 600, 700, 800, 900];

type FontFaceSetLike = {
  load: (font: string, text?: string) => Promise<unknown>;
  ready: Promise<unknown>;
};

/** Collect the font families a project's captions and text layers use. */
export function collectProjectFontFamilies(project: {
  captionStyle?: { fontFamily?: string } | null;
  clips?: ReadonlyArray<{ textConfig?: { fontFamily?: string } | null }>;
}): string[] {
  const families = new Set<string>(DEFAULT_RENDER_FONTS);
  const add = (f?: string | null) => {
    const name = f?.trim().replace(/^["']|["']$/g, '');
    if (name) families.add(name);
  };
  add(project.captionStyle?.fontFamily);
  for (const clip of project.clips ?? []) add(clip.textConfig?.fontFamily);
  return [...families];
}

/**
 * Ask the browser to load each family at the weights the renderer uses, and
 * wait until they are ready or the timeout passes. Never throws: a missing or
 * slow font should not block export.
 */
export async function ensureFontsReady(
  families: readonly string[],
  options: { timeoutMs?: number; fontSet?: FontFaceSetLike | null } = {}
): Promise<{ loaded: string[]; timedOut: boolean }> {
  const fontSet =
    options.fontSet !== undefined
      ? options.fontSet
      : typeof document !== 'undefined'
        ? (document.fonts as unknown as FontFaceSetLike)
        : null;
  if (!fontSet || families.length === 0) return { loaded: [], timedOut: false };

  const timeoutMs = options.timeoutMs ?? 4000;
  const loaded: string[] = [];
  const work = Promise.all(
    families.map(async (family) => {
      const quoted = `"${family.replace(/"/g, '')}"`;
      // Italic faces are separate files, so they have to be requested as well.
      const results = await Promise.allSettled(
        ['', 'italic '].flatMap((slant) =>
          WEIGHTS.map((w) => fontSet.load(`${slant}${w} 32px ${quoted}`, SAMPLE_TEXT))
        )
      );
      if (results.some((r) => r.status === 'fulfilled')) loaded.push(family);
    })
  ).then(() => fontSet.ready);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });
  const outcome = await Promise.race([work.then(() => 'done' as const), timeout]).catch(
    () => 'done' as const
  );
  if (timer) clearTimeout(timer);
  return { loaded, timedOut: outcome === 'timeout' };
}
