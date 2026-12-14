import { $, el, type Child } from "./dom.ts";

const tip = $("tip");

/** Shows a small note next to a mark, on hover and on keyboard focus. */
export function describe(target: Element, content: () => Child[]): void {
  const show = () => showAt(target.getBoundingClientRect(), content());
  target.addEventListener("pointerenter", show);
  target.addEventListener("focus", show);
  target.addEventListener("pointerleave", hideTip);
  target.addEventListener("blur", hideTip);
}
export function showAt(at: DOMRect, content: Child[]): void {
  tip.replaceChildren(el("div", {}, ...content));
  tip.hidden = false;
  const { width, height } = tip.getBoundingClientRect();
  const left = Math.min(Math.max(8, at.left + at.width / 2 - width / 2), innerWidth - width - 8);
  const above = at.top - height - 8;
  tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(above < 8 ? at.bottom + 8 : above)}px)`;
}
export const hideTip = (): void => void (tip.hidden = true);
addEventListener("scroll", hideTip, { passive: true });
