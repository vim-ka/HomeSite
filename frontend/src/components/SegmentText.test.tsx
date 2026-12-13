import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import SegmentText, { hasGlyph } from "./SegmentText";

describe("SegmentText", () => {
  it.each(["ru-RU", "en-US"])("can show every weekday, month and time (%s)", (locale) => {
    const missing = new Set<string>();
    for (let day = 0; day < 366; day++) {
      const d = new Date(2026, 0, 1 + day, day % 24, day % 60, (day * 7) % 60);
      const text = `${d.toLocaleDateString(locale, { weekday: "long" })} ${d.toLocaleDateString(locale, {
        day: "numeric", month: "long", year: "numeric" })} ${d.toLocaleTimeString(locale)}`;
      for (const ch of text) if (!hasGlyph(ch)) missing.add(ch);
    }
    expect([...missing]).toEqual([]);
  });

  it("keeps the text readable for screen readers", () => {
    render(<SegmentText text="суббота 22:17" />);
    expect(screen.getByRole("img", { name: "суббота 22:17" })).toBeInTheDocument();
  });
});
