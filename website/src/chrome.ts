import { detectLang, t, type CopyKey, type Lang } from "./i18n";

export let lang: Lang = detectLang();

export function applyStaticCopy() {
  document.documentElement.lang = lang;
  for (const node of document.querySelectorAll<HTMLElement>("[data-i18n]")) {
    const key = node.dataset.i18n as CopyKey;
    node.textContent = t(lang, key);
  }
  for (const node of document.querySelectorAll<HTMLElement>("[data-i18n-placeholder]")) {
    const key = node.dataset.i18nPlaceholder as CopyKey;
    node.setAttribute("placeholder", t(lang, key));
  }
  for (const node of document.querySelectorAll<HTMLElement>("[data-i18n-aria]")) {
    const key = node.dataset.i18nAria as CopyKey;
    node.setAttribute("aria-label", t(lang, key));
  }
  const titleKey = document.body.dataset.titleKey as CopyKey | undefined;
  const descriptionKey = document.body.dataset.descriptionKey as CopyKey | undefined;
  if (titleKey) document.title = t(lang, titleKey);
  const description = document.querySelector('meta[name="description"]');
  if (description && descriptionKey) description.setAttribute("content", t(lang, descriptionKey));
}

export function bindLang(afterChange?: () => void) {
  document.querySelector("[data-lang-toggle]")?.addEventListener("click", () => {
    lang = lang === "zh-CN" ? "en" : "zh-CN";
    localStorage.setItem("pixo-site-lang", lang);
    applyStaticCopy();
    afterChange?.();
  });
}
