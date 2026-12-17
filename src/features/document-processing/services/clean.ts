export type CleanedPage = { pageNumber: number; text: string };

function stripSurrogates(text: string): string {
  return Array.from(text, (character) => {
    const code = character.codePointAt(0) ?? 0;
    if (code >= 0xd800 && code <= 0xdfff) return "";
    return character;
  }).join("");
}

export function cleanPdfPages(pages: Array<{ pageNumber: number; text: string }>): CleanedPage[] {
  const ligatures: Record<string, string> = {
    "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬀ": "ff", "ﬅ": "st",
  };

  const lineCounts = new Map<string, number>();
  for (const page of pages) {
    const lines = new Set(page.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
    for (const line of lines) lineCounts.set(line, (lineCounts.get(line) ?? 0) + 1);
  }

  const threshold = Math.max(2, Math.floor(pages.length * 0.5));
  const repeated = new Set([...lineCounts].filter(([, count]) => count >= threshold).map(([line]) => line));

  const normalized = pages.map((page) => {
    let text = page.text.normalize("NFC");
    text = stripSurrogates(text);
    text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
    for (const [ligature, replacement] of Object.entries(ligatures)) text = text.replaceAll(ligature, replacement);
    text = text.replace(/([A-Za-z])[-\u00ad]\n([A-Za-z])/g, "$1$2");
    text = text.replace(/([A-Za-z])[-\u00ad]\r?\n([a-z])/g, "$1$2");

    const lines = text.split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !repeated.has(line) && !/^\d{1,5}$/.test(line));
    text = lines.join("\n");
    text = text.replace(/([^.!?:])\n(?=[A-Za-z0-9])/g, "$1 ");
    text = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    return { pageNumber: page.pageNumber, text };
  });

  return normalized.map((page) => {
    const text = page.text
      .split(/\n/)
      .filter((line) => {
        const trimmed = line.trim();
        if (/^\d{1,5}$/.test(trimmed)) return false;
        return !repeated.has(trimmed);
      })
      .join("\n")
      .replace(/[ \t]+/g, " ")
      .trim();
    return { pageNumber: page.pageNumber, text };
  });
}
