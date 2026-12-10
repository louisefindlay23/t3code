const SCALE = 2;
const HEIGHT = 18;
const GLYPH = 13;
const GLYPH_GAP = 3;
const SEGMENT_GAP = 8;
const FONT = '600 12px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';

type Glyph = "bolt" | "done" | "approval" | "failed" | "quota";

// Drawn in a 16-unit box; `fill` glyphs are solid, the rest are 1.4-unit outlines.
const GLYPHS: Record<Glyph, { paths: ReadonlyArray<string>; fill: boolean }> = {
  bolt: { paths: ["M9.3 1 3 9.2h3.9L6.2 15 13 6.4H9z"], fill: true },
  quota: { paths: ["M8 1.5 15 14H1z"], fill: true },
  done: {
    paths: ["M8 1.7a6.3 6.3 0 1 0 0 12.6A6.3 6.3 0 0 0 8 1.7z", "m5 8.2 2.1 2.1L11 6"],
    fill: false,
  },
  approval: {
    paths: ["M8 1.7a6.3 6.3 0 1 0 0 12.6A6.3 6.3 0 0 0 8 1.7z", "M8 4.6v4M8 11v.1"],
    fill: false,
  },
  failed: { paths: ["M8 1.8 15 14H1z", "M8 6.3v3.8M8 12v.1"], fill: false },
};

export interface MenuBarSegment {
  readonly glyph: Glyph;
  readonly text: string;
}

/** A monochrome template image of the segments, so macOS tints it for light and dark bars. */
export function drawMenuBarIcon(segments: ReadonlyArray<MenuBarSegment>): string {
  const canvas = document.createElement("canvas");
  let context = canvas.getContext("2d");
  if (!context) return "";
  context.font = FONT;
  const widths = segments.map(
    ({ text }) => GLYPH + (text ? GLYPH_GAP + context!.measureText(text).width : 0),
  );
  const total = widths.reduce((sum, width) => sum + width, 0) + SEGMENT_GAP * (segments.length - 1);
  canvas.width = Math.ceil((total + 2) * SCALE);
  canvas.height = HEIGHT * SCALE;
  context = canvas.getContext("2d")!;
  context.scale(SCALE, SCALE);
  context.font = FONT;
  context.textBaseline = "middle";
  context.fillStyle = context.strokeStyle = "#000";
  context.lineWidth = 1.4 * (GLYPH / 16);
  context.lineCap = "round";
  context.lineJoin = "round";
  let x = 1;
  segments.forEach(({ glyph, text }, index) => {
    const { paths, fill } = GLYPHS[glyph];
    context.save();
    context.translate(x, (HEIGHT - GLYPH) / 2);
    context.scale(GLYPH / 16, GLYPH / 16);
    context.lineWidth = 1.4;
    for (const path of paths) {
      const shape = new Path2D(path);
      if (fill) context.fill(shape);
      else context.stroke(shape);
    }
    context.restore();
    if (text) context.fillText(text, x + GLYPH + GLYPH_GAP, HEIGHT / 2 + 0.5);
    x += widths[index]! + SEGMENT_GAP;
  });
  return canvas.toDataURL("image/png");
}
