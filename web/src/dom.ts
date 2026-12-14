type Props = Record<string, unknown> & { class?: string; style?: Record<string, string>; data?: Record<string, string> };
export type Child = Node | string | number | null | undefined | false;

function apply(node: Element, { class: name, style, data, ...rest }: Props): void {
  if (name) node.setAttribute("class", name);
  for (const [key, value] of Object.entries(style ?? {})) (node as HTMLElement).style.setProperty(key, value);
  for (const [key, value] of Object.entries(data ?? {})) (node as HTMLElement).dataset[key] = value;
  for (const [key, value] of Object.entries(rest)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value as EventListener);
    else if (value === true) node.setAttribute(key, "");
    else if (value !== false && value !== undefined && value !== null) node.setAttribute(key, String(value));
  }
}
const fill = (node: Element, children: Child[]): void => {
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(typeof child === "number" ? String(child) : child);
};

/** Builds an element. Text always goes in as text, never as markup: much of it is written by models. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  apply(node, props);
  fill(node, children);
  return node;
}
export function svg(tag: string, props: Props = {}, ...children: Child[]): SVGElement {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  apply(node, props);
  fill(node, children);
  return node;
}
export const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
export const calm = matchMedia("(prefers-reduced-motion: reduce)");
