import "./style.css";

import { detectLang, t, type CopyKey, type Lang } from "./i18n";
import {
  detectKind,
  findAsset,
  LATEST_API,
  RELEASES_URL,
  versionFromTag,
  type AssetKind,
  type ReleaseAsset,
} from "./release";

type DemoItem = {
  kind: CopyKey;
  text: CopyKey;
};

const DEMO: DemoItem[] = [
  { kind: "demoClipboard", text: "demoClipboardItem" },
  { kind: "demoShot", text: "demoShotItem" },
  { kind: "demoRecord", text: "demoRecordItem" },
  { kind: "demoSsh", text: "demoSshItem" },
  { kind: "demoDocker", text: "demoDockerItem" },
];

const OS_LABEL: Record<AssetKind, CopyKey> = {
  "macos-arm64": "osMac",
  "macos-x64": "osMac",
  "windows-x64": "osWin",
  "windows-arm64": "osWin",
  "linux-amd64-appimage": "osLinux",
  "linux-amd64-deb": "osLinux",
  "linux-arm64-appimage": "osLinux",
  "linux-arm64-deb": "osLinux",
};

let lang: Lang = detectLang();
let selected = 0;
let assets: ReleaseAsset[] = [];
let version = "";

function applyCopy() {
  document.documentElement.lang = lang;
  document.title = t(lang, "title");
  const description = document.querySelector('meta[name="description"]');
  if (description) description.setAttribute("content", t(lang, "description"));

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

  const lead = document.getElementById("download-lead");
  if (lead) {
    lead.textContent = version ? t(lang, "downloadLead", { version }) : t(lang, "downloadLeadFallback");
  }
  updateHeroDownload();
  renderDemo();
}

function demoItems() {
  const query = (document.getElementById("demo-search") as HTMLInputElement | null)?.value.trim().toLowerCase() ?? "";
  return DEMO.filter((item) => {
    const haystack = `${t(lang, item.kind)} ${t(lang, item.text)}`.toLowerCase();
    return !query || haystack.includes(query);
  });
}

function renderDemo() {
  const list = document.getElementById("demo-list");
  if (!list) return;
  const items = demoItems();
  if (selected >= items.length) selected = 0;
  if (items.length === 0) {
    list.innerHTML = `<li class="empty">${t(lang, "noMatch")}</li>`;
    return;
  }
  list.innerHTML = items
    .map((item, index) => {
      const current = index === selected ? ' aria-selected="true"' : "";
      return `<li${current}><span class="kind">${t(lang, item.kind)}</span><span>${t(lang, item.text)}</span></li>`;
    })
    .join("");
}

function updateHeroDownload() {
  const link = document.getElementById("hero-download") as HTMLAnchorElement | null;
  if (!link) return;
  const kind = currentKind();
  const asset = findAsset(assets, kind);
  link.href = asset?.browser_download_url ?? RELEASES_URL;
  link.textContent = t(lang, "downloadFor", { os: t(lang, OS_LABEL[kind]) });
}

function currentKind(): AssetKind {
  return detectKind(navigator.userAgent, navigator.platform, architectureHint);
}

let architectureHint = "";

async function readArchitecture() {
  const uaData = (navigator as Navigator & { userAgentData?: { getHighEntropyValues: (hints: string[]) => Promise<{ architecture?: string }> } }).userAgentData;
  if (!uaData) return;
  try {
    const values = await uaData.getHighEntropyValues(["architecture"]);
    architectureHint = values.architecture ?? "";
  } catch {
    architectureHint = "";
  }
}

function bindDownloads() {
  for (const node of document.querySelectorAll<HTMLAnchorElement>("[data-asset]")) {
    const kind = node.dataset.asset as AssetKind;
    const asset = findAsset(assets, kind);
    node.href = asset?.browser_download_url ?? RELEASES_URL;
  }
}

async function readRelease(url: string) {
  const headers = url === LATEST_API ? { Accept: "application/vnd.github+json" } : undefined;
  const response = await fetch(url, headers ? { headers } : undefined);
  if (!response.ok) return null;
  return (await response.json()) as { tag_name?: string; assets?: ReleaseAsset[] };
}

async function loadRelease() {
  const sources = [`${import.meta.env.BASE_URL}latest.json`, LATEST_API];
  for (const source of sources) {
    try {
      const data = await readRelease(source);
      if (!data) continue;
      assets = data.assets ?? [];
      version = data.tag_name ? versionFromTag(data.tag_name) : "";
      bindDownloads();
      applyCopy();
      return;
    } catch {
      continue;
    }
  }
  bindDownloads();
}

function bindSearch() {
  const input = document.getElementById("demo-search") as HTMLInputElement | null;
  const list = document.getElementById("demo-list");
  if (!input || !list) return;

  input.addEventListener("input", () => {
    selected = 0;
    renderDemo();
  });

  input.addEventListener("keydown", (event) => {
    const items = demoItems();
    if (event.key === "ArrowDown") {
      event.preventDefault();
      selected = Math.min(selected + 1, Math.max(items.length - 1, 0));
      renderDemo();
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      selected = Math.max(selected - 1, 0);
      renderDemo();
    }
  });
}

function bindLang() {
  document.querySelector("[data-lang-toggle]")?.addEventListener("click", () => {
    lang = lang === "zh-CN" ? "en" : "zh-CN";
    localStorage.setItem("pixo-site-lang", lang);
    applyCopy();
  });
}

function bindCopy() {
  const button = document.getElementById("copy-brew");
  button?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(t(lang, "brewCommand"));
      button.textContent = t(lang, "copied");
      window.setTimeout(() => {
        button.textContent = t(lang, "copy");
      }, 1600);
    } catch {
      button.textContent = t(lang, "copy");
    }
  });
}

await readArchitecture();
applyCopy();
bindSearch();
bindLang();
bindCopy();
void loadRelease();
