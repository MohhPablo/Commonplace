/** Extract visible words instead of searching editor node names and attributes. */
export function entryText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!content || typeof content !== "object") return "";
  const node = content as { text?: unknown; content?: unknown[] };
  if (typeof node.text === "string") return node.text;
  return Array.isArray(node.content)
    ? node.content.map(entryText).join(" ")
    : "";
}

/**
 * Splits an entry into a title (its first sentence) and the rest, always at a
 * word boundary, so list previews never start or stop mid-word.
 */
export function entryPreview(content: unknown): {
  title: string;
  excerpt: string;
} {
  const text = entryText(content).replace(/\s+/g, " ").trim();
  const sentence = /^(.{8,120}?[.!?…])(\s|$)/.exec(text)?.[1];
  let title = sentence ?? text;
  if (title.length > 120) {
    const cut = title.lastIndexOf(" ", 100);
    title = title.slice(0, cut > 40 ? cut : 100);
  }
  return { title, excerpt: text.slice(title.length).trim() };
}

interface TiptapNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type?: string }[];
  content?: TiptapNode[];
}

function renderMarks(text: string, marks?: { type?: string }[]): string {
  if (!marks?.length) return text;
  return marks.reduce((acc, mark) => {
    switch (mark.type) {
      case "bold":
        return `**${acc}**`;
      case "italic":
        return `*${acc}*`;
      case "strike":
        return `~~${acc}~~`;
      case "code":
        return `\`${acc}\``;
      default:
        return acc;
    }
  }, text);
}

function renderInline(nodes?: TiptapNode[]): string {
  if (!nodes?.length) return "";
  return nodes
    .map((node) => {
      if (node.type === "hardBreak") return "  \n";
      if (node.type === "text")
        return renderMarks(node.text ?? "", node.marks);
      return renderInline(node.content);
    })
    .join("");
}

/** Convert Tiptap JSON content into clean, readable Markdown. */
export function entryToMarkdown(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!content || typeof content !== "object") return "";
  const doc = content as TiptapNode;
  if (!Array.isArray(doc.content)) return entryText(content).trim();

  const blocks: string[] = [];
  for (const node of doc.content) {
    switch (node.type) {
      case "heading": {
        const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 2)));
        blocks.push(`${"#".repeat(level)} ${renderInline(node.content)}`);
        break;
      }
      case "paragraph": {
        const line = renderInline(node.content);
        if (line.trim()) blocks.push(line);
        break;
      }
      case "bulletList": {
        const items = (node.content ?? []).map(
          (item) => `- ${renderInline(item.content?.[0]?.content ?? item.content)}`,
        );
        if (items.length) blocks.push(items.join("\n"));
        break;
      }
      case "orderedList": {
        const start = Number(node.attrs?.start ?? 1);
        const items = (node.content ?? []).map(
          (item, idx) =>
            `${start + idx}. ${renderInline(item.content?.[0]?.content ?? item.content)}`,
        );
        if (items.length) blocks.push(items.join("\n"));
        break;
      }
      case "blockquote": {
        const quote = (node.content ?? [])
          .map((child) => `> ${renderInline(child.content)}`)
          .join("\n");
        if (quote.trim()) blocks.push(quote);
        break;
      }
      case "codeBlock": {
        const lang = typeof node.attrs?.language === "string" ? node.attrs.language : "";
        const code = (node.content ?? []).map((n) => n.text ?? "").join("");
        blocks.push(`\`\`\`${lang}\n${code}\n\`\`\``);
        break;
      }
      case "horizontalRule": {
        blocks.push("---");
        break;
      }
      default: {
        const fallback = renderInline(node.content);
        if (fallback.trim()) blocks.push(fallback);
      }
    }
  }
  return blocks.join("\n\n").trim();
}
