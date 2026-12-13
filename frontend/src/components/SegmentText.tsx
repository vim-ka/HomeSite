/**
 * Text in the style of a 16-segment LED display, in the current text colour. Drawn rather than set in a font:
 * segment fonts have no Cyrillic. Cell 10×18; unknown characters are left blank (the aria-label keeps the text).
 *
 *   a A     a/A top halves, d/D bottom halves, g/G middle halves
 *  f h i j b   h i j — upper diagonal, vertical, diagonal
 *   g G
 *  e k l m c   k l m — the lower ones
 *   d D
 */
const SEGMENTS: Record<string, string> = {
  a: "M1.6 1H4.6", A: "M5.4 1H8.4", d: "M1.6 17H4.6", D: "M5.4 17H8.4", g: "M1.8 9H4.5", G: "M5.5 9H8.2",
  f: "M1 1.7V8.3", b: "M9 1.7V8.3", e: "M1 9.7V16.3", c: "M9 9.7V16.3", i: "M5 1.8V8.2", l: "M5 9.8V16.2",
  h: "M1.9 2.4L4.3 7.8", j: "M8.1 2.4L5.7 7.8", k: "M4.3 10.2L1.9 15.6", m: "M5.7 10.2L8.1 15.6",
  ".": "M4.6 17H5.4", ":": "M5 5.6V6.6M5 11.4V12.4", ",": "M5 16L4 18",
};

const GLYPHS: Record<string, string> = {
  "0": "aAbcdDefjk", "1": "aildD", "2": "aAbgGedD", "3": "aAbcdDgG", "4": "fgGbc", "5": "aAfgGcdD",
  "6": "aAfgGcdDe", "7": "aAjk", "8": "aAbcdDefgG", "9": "aAbcdDfgG", ".": ".", ":": ":", ",": ",", "-": "gG", "/": "jk",
  // Russian
  А: "aAbcefgG", Б: "aAfedDcgG", В: "aAbcdDilG", Г: "aAfe", Д: "jkbcdD", Е: "aAfedDgG", Ё: "aAfedDgG", Ж: "hijklm",
  З: "aAbcdDG", И: "fejkbc", Й: "aAfejkbc", К: "fegjm", Л: "jkbc", М: "fehjbc", Н: "fegGbc", О: "aAbcdDef",
  П: "aAbcef", Р: "aAbfegG", С: "aAfedD", Т: "aAil", У: "fgGbcdD", Ф: "aAbfgGil", Х: "hjkm", Ц: "febcdD", Ч: "fgGbc",
  Ш: "febcdDil", Щ: "febcdDil", Ъ: "ailGcD", Ы: "fegldbc", Ь: "fedDcgG", Э: "aAbcdDG", Ю: "fegilADbc", Я: "aAbcfgGk",
  // Latin
  A: "aAbcefgG", B: "aAbcdDilG", C: "aAfedD", D: "aAbcdDil", E: "aAfedDgG", F: "aAfegG", G: "aAfedDcG", H: "fegGbc",
  I: "aAildD", J: "bcdDe", K: "fegjm", L: "fedD", M: "fehjbc", N: "fehmbc", O: "aAbcdDef", P: "aAbfegG", Q: "aAbcdDefm",
  R: "aAbfegGm", S: "aAfgGcdD", T: "aAil", U: "febcdD", V: "fejk", W: "febckm", X: "hjkm", Y: "hjl", Z: "aAjkdD",
};

const CELL = 12.6, NARROW = 6, SPACE = 8;   // advance of a character, of punctuation, of a blank

/** Whether the display can show the character (checked by a test for every date in both languages). */
export const hasGlyph = (ch: string): boolean => /\s/.test(ch) || ch.toUpperCase() in GLYPHS;

export default function SegmentText({ text, height = 11, className }: { text: string; height?: number; className?: string }) {
  let x = 0;
  const chars = [...text].map((ch, i) => {
    const up = ch.toUpperCase();
    const narrow = ".:,".includes(ch);
    const at = narrow ? x - 3 : x;
    x += /\s/.test(ch) ? SPACE : narrow ? NARROW : CELL;
    const d = [...(GLYPHS[up] ?? "")].map((s) => SEGMENTS[s]).join("");
    return d && <path key={i} d={d} transform={`translate(${at} 0)`} />;
  });
  const width = Math.max(x, 1);
  return (
    <svg role="img" aria-label={text} className={className} height={height} width={(width * height) / 18}
         viewBox={`0 0 ${width} 18`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
      {chars}
    </svg>
  );
}
