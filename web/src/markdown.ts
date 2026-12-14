import { el, type Child } from "./dom.ts";

/** Bold, and code between backticks. Everything else stays plain text. */
function inline(text: string): Child[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part) => {
    if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) return el("code", {}, part.slice(1, -1));
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) return el("strong", {}, part.slice(2, -2));
    return part;
  });
}
const cells = (line: string): string[] => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());

/** Draws the little Markdown that models use in their notes: headings, lists, tables and code. */
export function drawMarkdown(source: string): HTMLElement {
  const root = el("div", { class: "notes", tabindex: 0 });
  const lines = source.split("\n");
  let list: HTMLElement | undefined;
  let text: string[] = [];
  const flush = () => {
    if (text.length) root.append(el("p", {}, ...inline(text.join(" "))));
    text = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const heading = /^(#{1,6})\s+(.*)/.exec(line);
    const item = /^(\s*)(?:[-*]|(\d+)[.)])\s+(.*)/.exec(line);
    if (item) {
      flush();
      if (!list) root.append((list = el("ul", {})));
      const depth = Math.min(3, Math.floor(item[1]!.length / 2));
      list.append(el("li", { style: { "--depth": String(depth) }, data: { mark: item[2] ? `${item[2]}.` : "–" } }, ...inline(item[3]!)));
      continue;
    }
    if (list && /^\s+\S/.test(line)) {
      // A list item that runs on over the next line.
      list.lastElementChild!.append(" ", ...inline(line.trim()).filter((part) => typeof part === "string" || part instanceof Node));
      continue;
    }
    list = undefined;
    if (heading) {
      flush();
      root.append(el(heading[1]!.length === 1 ? "h4" : "h5", {}, ...inline(heading[2]!)));
    } else if (line.startsWith("```")) {
      flush();
      const end = lines.findIndex((other, j) => j > i && other.startsWith("```"));
      root.append(el("pre", { class: "code" }, lines.slice(i + 1, end === -1 ? undefined : end).join("\n")));
      i = end === -1 ? lines.length : end;
    } else if (line.trim().startsWith("|") && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1] ?? "")) {
      flush();
      const body: string[][] = [];
      let j = i + 2;
      for (; lines[j]?.trim().startsWith("|"); j++) body.push(cells(lines[j]!));
      root.append(
        el(
          "div",
          { class: "scroller" },
          el(
            "table",
            {},
            el("thead", {}, el("tr", {}, ...cells(line).map((cell) => el("th", { scope: "col" }, ...inline(cell))))),
            el("tbody", {}, ...body.map((row) => el("tr", {}, ...row.map((cell) => el("td", {}, ...inline(cell)))))),
          ),
        ),
      );
      i = j - 1;
    } else if (line.trim()) text.push(line.trim());
    else flush();
  }
  flush();
  return root;
}
