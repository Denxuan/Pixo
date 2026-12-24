import "./style.css";

import { applyStaticCopy, bindLang, lang } from "./chrome";
import { t, type CopyKey } from "./i18n";
import {
  CATALOG_URL,
  escapeHtml,
  localized,
  parseCatalog,
  type CatalogPlugin,
} from "./plugins";

const PERMISSION_KEYS: Record<string, CopyKey> = {
  "path:appdata": "permAppdata",
  "dialog:allow-open": "permDialog",
  "opener:allow-reveal-item-in-dir": "permReveal",
  "opener:allow-open-url": "permUrl",
};

const PLATFORM_KEYS: Record<string, CopyKey> = {
  macos: "platformMac",
  windows: "platformWin",
  linux: "platformLinux",
};

let plugins: CatalogPlugin[] = [];
let catalogFailed = false;

function permissionLabel(id: string): string {
  const key = PERMISSION_KEYS[id];
  return key ? t(lang, key) : t(lang, "permUnknown", { id });
}

function platformLabel(id: string): string {
  const key = PLATFORM_KEYS[id];
  return key ? t(lang, key) : id;
}

function renderCatalog() {
  const status = document.getElementById("plugin-status");
  const list = document.getElementById("plugin-list");
  if (!status || !list) return;

  if (catalogFailed) {
    status.hidden = false;
    status.innerHTML = `${escapeHtml(t(lang, "pluginsFailed"))} <a href="https://github.com/Denxuan/Pixo/releases/tag/plugins">${escapeHtml(t(lang, "pluginsCatalog"))}</a>`;
    list.innerHTML = "";
    return;
  }

  if (plugins.length === 0) {
    status.hidden = false;
    status.textContent = t(lang, "pluginsLoading");
    list.innerHTML = "";
    return;
  }

  status.hidden = true;
  list.innerHTML = plugins
    .map((plugin) => {
      const platforms = plugin.platforms.map(platformLabel).join(" · ");
      const permissions = plugin.permissions.map(permissionLabel).join(" · ") || "—";
      const processes = plugin.process.length > 0 ? plugin.process.join(" · ") : t(lang, "pluginNoProcess");
      const category = localized(plugin.category, lang);
      return `<article class="plugin-row">
        <div>
          <h2>${escapeHtml(localized(plugin.displayName, lang) || plugin.name)}</h2>
          <p>${escapeHtml(localized(plugin.description, lang))}</p>
        </div>
        <dl>
          <div><dt>${escapeHtml(t(lang, "pluginVersion", { version: plugin.version }))}</dt><dd>${escapeHtml(t(lang, "pluginCategory"))} ${escapeHtml(category)}</dd></div>
          <div><dt>${escapeHtml(t(lang, "pluginPlatforms"))}</dt><dd>${escapeHtml(platforms)}</dd></div>
          <div><dt>${escapeHtml(t(lang, "pluginPermissions"))}</dt><dd>${escapeHtml(permissions)}</dd></div>
          <div><dt>${escapeHtml(t(lang, "pluginProcess"))}</dt><dd>${escapeHtml(processes)}</dd></div>
        </dl>
      </article>`;
    })
    .join("");
}

async function readCatalog(url: string) {
  const response = await fetch(url);
  if (!response.ok) return null;
  return parseCatalog(await response.json());
}

async function loadCatalog() {
  const sources = [`${import.meta.env.BASE_URL}plugins.json`, CATALOG_URL];
  for (const source of sources) {
    try {
      const next = await readCatalog(source);
      if (!next) continue;
      plugins = next;
      catalogFailed = false;
      renderCatalog();
      return;
    } catch {
      continue;
    }
  }
  catalogFailed = true;
  renderCatalog();
}

applyStaticCopy();
renderCatalog();
bindLang(() => renderCatalog());
void loadCatalog();
