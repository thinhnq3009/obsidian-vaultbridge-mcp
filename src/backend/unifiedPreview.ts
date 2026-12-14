/** Produce zero-context unified hunks, not an unbounded minimal edit search.
 * A short look-ahead resynchronizes after insertions (including a new YAML
 * header). Never allocate an array for all lines in a large note. */
function windowOf(text: string, start: number) {
  const lines: string[] = [];
  while (start < text.length && lines.length < 32) {
    const newline = text.indexOf("\n", start);
    const end = newline < 0 ? text.length : newline + 1;
    lines.push(text.slice(start, end));
    start = end;
  }
  return lines;
}

function nextMatch(left: string[], right: string[]): [number, number] {
  const positions = new Map<string, number>();
  for (const [index, line] of right.entries()) {
    if (!positions.has(line)) positions.set(line, index);
  }
  let drop = left.length;
  let add = right.length;
  for (const [index, line] of left.entries()) {
    const match = positions.get(line);
    if (match !== undefined && index + match < drop + add) {
      drop = index;
      add = match;
    }
  }
  return [drop, add];
}

function render(lines: string[], marker: string) {
  return lines.map((line) => marker + line + (line.endsWith("\n") ? "" : "\n\\ No newline at end of file\n")).join("");
}

export function unifiedPreview(path: string, before: string, after: string, maxChars: number) {
  if (before === after) return { diff: "", truncated: false };
  const label = path.replace(/[\n\r\t]/gu, " ");
  let diff = `--- a/${label}\n+++ b/${label}\n`;
  let leftOffset = 0;
  let rightOffset = 0;
  let leftLine = 0;
  let rightLine = 0;
  while ((leftOffset < before.length || rightOffset < after.length) && diff.length <= maxChars) {
    const left = windowOf(before, leftOffset);
    const right = windowOf(after, rightOffset);
    let same = 0;
    while (same < left.length && left[same] === right[same]) same++;
    if (same > 0) {
      for (let i = 0; i < same; i++) {
        leftOffset += left[i]!.length;
        rightOffset += left[i]!.length;
      }
      leftLine += same;
      rightLine += same;
      continue;
    }
    const [drop, add] = nextMatch(left, right);
    const removed = left.slice(0, drop);
    const inserted = right.slice(0, add);
    diff += `@@ -${leftLine + (drop ? 1 : 0)},${drop} +${rightLine + (add ? 1 : 0)},${add} @@\n`;
    diff += render(removed, "-") + render(inserted, "+");
    for (const line of removed) leftOffset += line.length;
    for (const line of inserted) rightOffset += line.length;
    leftLine += drop;
    rightLine += add;
  }
  if (diff.length <= maxChars) return { diff, truncated: false };
  const end = /[\uD800-\uDBFF]/u.test(diff[maxChars - 1]!) ? maxChars - 1 : maxChars;
  return { diff: diff.slice(0, end), truncated: true };
}
