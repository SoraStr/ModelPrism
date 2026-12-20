<script setup lang="ts">
import { computed, inject, onMounted, ref } from "vue";
import { useData, useRoute } from "vitepress";
import { isActive } from "vitepress/dist/client/shared.js";
import { VPNavBarSearch, VPLink } from "vitepress/theme-without-fonts";
import VPNavBarHamburger from "vitepress/dist/client/theme-default/components/VPNavBarHamburger.vue";
import { useLangs } from "vitepress/dist/client/theme-default/composables/langs.js";
import { useAppearanceSwitch } from "vitepress/dist/client/theme-default/composables/nav.js";
import MPPrismMark from "./MPPrismMark.vue";

defineProps<{
  isScreenOpen: boolean;
}>();

defineEmits<{
  "toggle-screen": [];
}>();

const { theme, lang, isDark } = useData();
const route = useRoute();
const { localeLinks } = useLangs({ linkToCorrespondingPage: true });
const hasAppearanceSwitch = useAppearanceSwitch();
const BAR_CELLS = 16;

const toggleAppearance = inject<() => void>("toggle-appearance", () => {
  isDark.value = !isDark.value;
});

const isZh = computed(() => lang.value.toLowerCase().startsWith("zh"));
const homeLink = computed(() => (isZh.value ? "/" : "/en/"));
const nextLocale = computed(() => localeLinks.value[0] ?? null);
const isMounted = ref(false);
onMounted(() => {
  isMounted.value = true;
});
const effectiveDark = computed(() => (isMounted.value ? isDark.value : false));

interface NavItem {
  text: string;
  link?: string;
  activeMatch?: string;
  target?: string;
  rel?: string;
}

const navItems = computed<NavItem[]>(() =>
  Array.isArray(theme.value.nav) ? theme.value.nav.filter((item) => "link" in item) : []
);

function isItemActive(item: NavItem): boolean {
  if (!item.link) return false;
  return isActive(
    route.data.relativePath,
    route.hash,
    item.activeMatch || item.link,
    !!item.activeMatch
  );
}

function isExactCurrent(item: NavItem): boolean {
  if (!item.link) return false;
  return isActive(route.data.relativePath, route.hash, item.link, false);
}

const githubUrl = computed(() => {
  const links = theme.value.socialLinks;
  if (!Array.isArray(links)) return null;
  const gh = links.find((l) => l.icon === "github");
  return gh?.link ?? null;
});

const appearanceTitle = computed(() =>
  effectiveDark.value
    ? theme.value.lightModeSwitchTitle || (isZh.value ? "切换到浅色模式" : "Switch to light mode")
    : theme.value.darkModeSwitchTitle || (isZh.value ? "切换到深色模式" : "Switch to dark mode")
);
</script>

<template>
  <div class="mp-top-shell" :class="{ 'screen-open': isScreenOpen }">
    <!-- 4px 16-cell measured-colour strip mirroring main WebUI chrome -->
    <div class="mp-colorbar is-idle" aria-hidden="true">
      <i v-for="idx in BAR_CELLS" :key="idx" />
    </div>

    <div class="mp-top">
      <VPLink
        class="mp-brand"
        :href="homeLink"
        :no-icon="true"
        :title="isZh ? '返回 ModelPrism 棱镜文档首页' : 'ModelPrism Docs Home'"
      >
        <MPPrismMark :size="34" />
        <b>ModelPrism</b>
        <span class="mp-brand-sub">{{ isZh ? "棱镜文档" : "Docs" }}</span>
      </VPLink>

      <nav
        v-if="navItems.length"
        class="mp-nav"
        :aria-label="theme.navMenuLabel || (isZh ? '主导航' : 'Primary navigation')"
      >
        <VPLink
          v-for="item in navItems"
          :key="item.link || item.text"
          class="mp-nav-link"
          :class="{ 'is-active': isItemActive(item) }"
          :aria-current="isExactCurrent(item) ? 'page' : undefined"
          :href="item.link"
          :target="item.target"
          :rel="item.rel"
          :no-icon="true"
        >
          {{ item.text }}
        </VPLink>
      </nav>

      <div class="mp-top-r">
        <a
          class="mp-app-cta"
          href="https://modelprism.ink"
          target="_blank"
          rel="noopener noreferrer"
          :title="isZh ? '打开 ModelPrism 在线检测工具' : 'Open ModelPrism Web App'"
        >
          <span>{{ isZh ? "检测工具" : "Open App" }}</span>
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M7 17 17 7" />
            <path d="M7 7h10v10" />
          </svg>
        </a>

        <VPNavBarSearch class="mp-search" />

        <VPLink
          v-if="nextLocale"
          class="mp-ibtn is-desk mp-lang-btn"
          :href="nextLocale.link"
          :external="false"
          :no-icon="true"
          :lang="nextLocale.lang"
          :hreflang="nextLocale.lang"
          rel="alternate"
          :aria-label="isZh ? 'Switch to English' : '切换为简体中文'"
          :title="isZh ? 'Switch to English' : '切换为简体中文'"
        >
          {{ isZh ? "EN" : "中" }}
        </VPLink>

        <button
          v-if="hasAppearanceSwitch"
          type="button"
          class="mp-ibtn is-desk mp-theme-btn"
          :aria-label="appearanceTitle"
          :title="appearanceTitle"
          :aria-pressed="effectiveDark"
          @click="toggleAppearance"
        >
          <svg
            class="mp-ico-sun"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2" />
            <path d="M12 20v2" />
            <path d="m4.93 4.93 1.41 1.41" />
            <path d="m17.66 17.66 1.41 1.41" />
            <path d="M2 12h2" />
            <path d="M20 12h2" />
            <path d="m6.34 17.66-1.41 1.41" />
            <path d="m19.07 4.93-1.41 1.41" />
          </svg>
          <svg
            class="mp-ico-moon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
          </svg>
        </button>

        <a
          v-if="githubUrl"
          class="mp-ibtn is-desk"
          :href="githubUrl"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="GitHub"
          title="GitHub"
        >
          <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path
              d="M8 1.25a6.75 6.75 0 0 0-2.13 13.15c.34.06.46-.15.46-.33v-1.28c-1.88.41-2.28-.8-2.28-.8-.31-.78-.75-.99-.75-.99-.62-.42.05-.41.05-.41.68.05 1.04.7 1.04.7.61 1.04 1.6.74 1.99.57.06-.44.24-.74.43-.91-1.5-.17-3.08-.75-3.08-3.34 0-.74.26-1.34.7-1.82-.07-.17-.3-.86.07-1.79 0 0 .57-.18 1.86.69a6.47 6.47 0 0 1 3.38 0c1.29-.87 1.86-.69 1.86-.69.37.93.14 1.62.07 1.79.44.48.7 1.08.7 1.82 0 2.6-1.58 3.17-3.09 3.34.24.21.46.62.46 1.25v1.86c0 .18.12.4.47.33A6.75 6.75 0 0 0 8 1.25z"
            />
          </svg>
        </a>

        <VPNavBarHamburger
          class="mp-hamburger"
          :active="isScreenOpen"
          @click="$emit('toggle-screen')"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.mp-top-shell {
  position: relative;
  z-index: 1;
  width: 100%;
  background: transparent;
  pointer-events: auto;
}

/* Frosted Daylight top veil behind sticky header — matches chrome.css */
.mp-top-shell::after {
  content: "";
  position: absolute;
  inset: var(--mp-bar-h) 0 0 0;
  z-index: -1;
  background: color-mix(in oklab, var(--mp-bg) 80%, transparent);
  -webkit-backdrop-filter: blur(16px) saturate(140%);
  backdrop-filter: blur(16px) saturate(140%);
  border-bottom: var(--mp-hairline) solid var(--mp-line-2);
  pointer-events: none;
  transition: background-color var(--mp-dur-2) var(--mp-ease);
}

.mp-top-shell.screen-open::after {
  background: var(--mp-panel);
}

/* 4px 16-cell measured colour strip */
.mp-colorbar {
  display: flex;
  gap: var(--mp-swatch-gap);
  height: var(--mp-bar-h);
  width: 100%;
  background: var(--mp-data);
}

.mp-colorbar i {
  flex: 1;
  display: block;
  transition: background-color var(--mp-dur-4) var(--mp-ease);
}

.mp-colorbar.is-idle i {
  background: var(--mp-line-2);
}

.mp-colorbar.is-idle i:nth-child(even) {
  background: var(--mp-hatch);
}

/* 76px Daylight floating 3-column header */
.mp-top {
  height: var(--mp-header-h);
  width: min(100%, 1680px);
  margin: 0 auto;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  padding: 0 var(--mp-gap);
  position: relative;
}

/* Left brand mark + title */
.mp-brand {
  grid-column: 1;
  justify-self: start;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 4px 6px 4px 0;
  border-radius: 12px;
  color: var(--mp-ink);
  text-decoration: none;
  white-space: nowrap;
}

.mp-brand b {
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.045em;
  white-space: nowrap;
}

.mp-brand-sub {
  font-size: 13.5px;
  font-weight: 500;
  color: var(--mp-ink-2);
  white-space: nowrap;
  padding-left: 11px;
  margin-left: 1px;
  border-left: 1px solid var(--mp-line-2);
  line-height: 1;
}

/* Center floating KuraKit .rimglass navigation pill */
.mp-nav {
  grid-column: 2;
  justify-self: center;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px;
  border-radius: 18px;
  border: var(--mp-hairline) solid var(--mp-glass-border);
  background-color: var(--mp-surface-translucent);
  -webkit-backdrop-filter: var(--mp-glass-backdrop);
  backdrop-filter: var(--mp-glass-backdrop);
  box-shadow:
    inset 0 var(--mp-hairline) 0 0 var(--mp-glass-highlight),
    inset 0 calc(var(--mp-hairline) * -1) 0 0 var(--mp-glass-bottom-refract),
    0 1px 2px var(--mp-glass-contact),
    0 12px 30px -12px var(--mp-glass-shadow);
}

.mp-nav-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 37px;
  padding: 0 14px;
  border-radius: 13px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--mp-ink-2);
  white-space: nowrap;
  text-decoration: none;
  transition:
    color var(--mp-dur-2) var(--mp-ease),
    background-color var(--mp-dur-2) var(--mp-ease),
    box-shadow var(--mp-dur-2) var(--mp-ease);
}

.mp-nav-link:hover {
  color: var(--mp-ink);
  background: color-mix(in oklab, var(--mp-panel) 55%, transparent);
}

.mp-nav-link.is-active,
.mp-nav-link[aria-current="page"] {
  background: var(--mp-panel);
  color: var(--mp-accent-text);
  font-weight: 600;
  box-shadow: 0 0 0 1px var(--mp-line-2), 0 2px 6px rgba(20, 36, 71, 0.08);
}

/* Right utility cluster */
.mp-top-r {
  grid-column: 3;
  justify-self: end;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  min-width: 0;
}

/* Main App frosted glass CTA chip */
.mp-app-cta {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 38px;
  padding: 0 13px;
  border-radius: 13px;
  border: var(--mp-hairline) solid var(--mp-glass-border);
  background: var(--mp-surface-translucent);
  -webkit-backdrop-filter: var(--mp-glass-backdrop);
  backdrop-filter: var(--mp-glass-backdrop);
  box-shadow:
    inset 0 var(--mp-hairline) 0 var(--mp-glass-highlight),
    0 2px 8px -2px var(--mp-glass-shadow);
  color: var(--mp-ink);
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
  flex: none;
  transition:
    background-color var(--mp-dur-1) var(--mp-ease),
    border-color var(--mp-dur-1) var(--mp-ease),
    color var(--mp-dur-1) var(--mp-ease),
    transform var(--mp-dur-1) var(--mp-ease-press);
}

.mp-app-cta svg {
  color: var(--mp-accent-text);
  transition: transform var(--mp-dur-1) var(--mp-ease);
}

.mp-app-cta:hover {
  background: var(--mp-panel);
  border-color: var(--mp-line-soft);
  color: var(--mp-accent-text);
}

.mp-app-cta:hover svg {
  transform: translate(1px, -1px);
}

.mp-app-cta:active {
  transform: scale(0.98);
}

.mp-ibtn {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  width: 38px;
  height: 38px;
  padding: 0;
  display: inline-grid;
  place-items: center;
  border-radius: 12px;
  color: var(--mp-ink-2);
  font: 600 13px var(--mp-f-sans);
  text-decoration: none;
  cursor: pointer;
  flex: none;
  transition:
    background-color var(--mp-dur-1) var(--mp-ease),
    border-color var(--mp-dur-1) var(--mp-ease),
    color var(--mp-dur-1) var(--mp-ease),
    transform var(--mp-dur-1) var(--mp-ease-press);
}

.mp-ibtn:hover {
  background: var(--mp-surface-translucent);
  border-color: var(--mp-line-2);
  color: var(--mp-ink);
}

.mp-ibtn:active {
  transform: scale(0.96);
}

.mp-ibtn svg {
  width: 18px;
  height: 18px;
}

/* Pure CSS Sun/Moon switching — zero SSR hydration mismatch, zero FOUC */
.mp-ico-sun {
  display: none;
}

.mp-ico-moon {
  display: block;
}

/* Restyle VitePress search button into Daylight KuraKit glass control */
.mp-search {
  padding-inline-start: 0 !important;
  flex: none;
}

.mp-search :deep(.VPNavBarSearchButton) {
  height: 38px;
  padding: 0 9px 0 12px;
  border-radius: 13px;
  background: var(--mp-surface-translucent);
  color: var(--mp-ink-2);
  border: var(--mp-hairline) solid var(--mp-glass-border);
  box-shadow:
    inset 0 var(--mp-hairline) 0 var(--mp-glass-highlight),
    0 2px 8px -2px var(--mp-glass-shadow);
  font-size: 13px;
  white-space: nowrap;
  flex: none;
  transition:
    background-color var(--mp-dur-1) var(--mp-ease),
    border-color var(--mp-dur-1) var(--mp-ease),
    color var(--mp-dur-1) var(--mp-ease);
}

.mp-search :deep(.VPNavBarSearchButton .text) {
  white-space: nowrap;
}

.mp-search :deep(.VPNavBarSearchButton:hover) {
  background: var(--mp-panel);
  color: var(--mp-ink);
  border-color: var(--mp-line-soft);
}

.mp-search :deep(.VPNavBarSearchButton .keys) {
  border: 1px solid var(--mp-line-2);
  background: var(--mp-panel);
  color: var(--mp-ink-3);
  border-radius: 6px;
  padding: 2px 6px;
  font: 500 11px/1.2 var(--mp-f-mono);
}

@media (max-width: 1540px) {
  .mp-top {
    grid-template-columns: auto minmax(0, 1fr) auto;
  }
}

@media (max-width: 1340px) {
  .mp-brand-sub {
    display: none;
  }
}

@media (max-width: 1280px) {
  .mp-search :deep(.VPNavBarSearchButton) {
    width: 38px;
    height: 38px;
    padding: 0;
    justify-content: center;
    background: transparent;
    border-color: transparent;
    box-shadow: none;
    border-radius: 12px;
  }

  .mp-search :deep(.VPNavBarSearchButton:hover) {
    background: var(--mp-surface-translucent);
    border-color: var(--mp-line-2);
    box-shadow: none;
  }

  .mp-search :deep(.VPNavBarSearchButton .text),
  .mp-search :deep(.VPNavBarSearchButton .keys) {
    display: none;
  }
}

@media (max-width: 1080px) {
  .mp-top {
    grid-template-columns: auto 1fr auto;
    gap: 10px;
    padding: 0 16px;
  }

  .mp-app-cta {
    display: none;
  }

  .mp-brand b {
    font-size: 17px;
  }

  .mp-nav {
    padding: 4px;
    gap: 2px;
  }

  .mp-nav-link {
    height: 34px;
    padding: 0 10px;
    font-size: 13px;
  }

  .mp-top-r {
    gap: 2px;
  }

  .mp-ibtn {
    width: 34px;
    height: 34px;
  }
}

.mp-hamburger {
  height: var(--mp-header-h);
}

@media (max-width: 47.99rem) {
  .mp-top {
    grid-template-columns: minmax(0, 1fr) auto;
    padding: 0 8px 0 16px;
    gap: 8px;
  }

  .mp-brand b {
    font-size: 18px;
  }

  .mp-nav,
  .mp-app-cta,
  .mp-ibtn.is-desk {
    display: none;
  }

  .mp-top-r {
    grid-column: 2;
    gap: 2px;
  }
}

@media (forced-colors: active) {
  .mp-nav,
  .mp-nav-link,
  .mp-app-cta,
  .mp-search :deep(.VPNavBarSearchButton) {
    border-color: CanvasText;
  }

  .mp-nav-link.is-active,
  .mp-nav-link[aria-current="page"] {
    forced-color-adjust: none;
    background: Highlight;
    color: HighlightText;
    border-color: Highlight;
  }
}
</style>

<style>
html.dark .mp-theme-btn .mp-ico-sun {
  display: block;
}

html.dark .mp-theme-btn .mp-ico-moon {
  display: none;
}
</style>
