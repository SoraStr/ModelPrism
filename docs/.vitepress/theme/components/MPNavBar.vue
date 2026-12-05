<script setup lang="ts">
import { computed, inject } from "vue";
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
const nextLocale = computed(() => localeLinks.value[0] ?? null);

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
  isDark.value
    ? theme.value.lightModeSwitchTitle || (isZh.value ? "切换到浅色模式" : "Switch to light mode")
    : theme.value.darkModeSwitchTitle || (isZh.value ? "切换到深色模式" : "Switch to dark mode")
);
</script>

<template>
  <div class="mp-top-shell" :class="{ 'screen-open': isScreenOpen }">
    <!-- 6px 16-cell measured-colour bar (idle neutral greys) -->
    <div class="mp-colorbar is-idle" aria-hidden="true">
      <i v-for="idx in BAR_CELLS" :key="idx" />
    </div>

    <div class="mp-top">
      <a
        class="mp-brand"
        href="https://modelprism.ink"
        :title="isZh ? '前往 ModelPrism 棱镜主站' : 'Visit ModelPrism'"
      >
        <MPPrismMark :size="32" />
        <b>ModelPrism</b>
        <span v-if="isZh" class="mp-brand-sub">棱镜</span>
        <span v-else class="mp-brand-sub">Docs</span>
      </a>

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
        <span class="mp-proto" aria-hidden="true">
          {{ isZh ? "v1.5.0 文档库" : "v1.5.0 Docs" }}
        </span>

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
          class="mp-ibtn is-desk"
          :aria-label="appearanceTitle"
          :title="appearanceTitle"
          :aria-pressed="isDark"
          @click="toggleAppearance"
        >
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.3"
            aria-hidden="true"
          >
            <circle cx="8" cy="8" r="6" />
            <path d="M8 2a6 6 0 0 0 0 12z" fill="currentColor" />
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
  background: var(--mp-chrome);
  box-shadow: var(--mp-shadow-nav);
  pointer-events: auto;
}

/* 6px 16-cell measured colour bar — DATA, not chrome */
.mp-colorbar {
  display: flex;
  gap: var(--mp-swatch-gap);
  height: calc(var(--mp-bar-h) + 1px);
  width: 100%;
  background: var(--mp-chrome);
  border-bottom: 1px solid var(--mp-line-2);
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

/* 64px opaque 3-column grid header */
.mp-top {
  height: var(--mp-header-h);
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: var(--mp-s-4);
  padding: 0 var(--mp-s-6);
  background: var(--mp-chrome);
  border-bottom: 1px solid var(--mp-line-2);
}

/* Left brand mark + title */
.mp-brand {
  grid-column: 1;
  justify-self: start;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  color: var(--mp-ink);
  text-decoration: none;
}

.mp-brand b {
  font-size: 17px;
  font-weight: 650;
  letter-spacing: -0.022em;
  white-space: nowrap;
}

.mp-brand-sub {
  font-size: 14.5px;
  font-weight: 500;
  color: var(--mp-ink-2);
  white-space: nowrap;
  padding-left: 10px;
  border-left: 1px solid var(--mp-line-2);
  line-height: 14px;
}

/* Center segmented pill navigation — exact replica of .nav */
.mp-nav {
  grid-column: 2;
  justify-self: center;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  background: var(--mp-sunken);
  border-radius: var(--mp-r-pill);
  border: 1px solid transparent;
  box-shadow: inset 0 0 0 1px var(--mp-line-soft);
}

.mp-nav-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: calc(var(--mp-ctl-h-sm) - 4px);
  padding: 0 15px;
  border-radius: var(--mp-r-pill);
  font-size: 13.5px;
  font-weight: 500;
  color: var(--mp-ink-2);
  white-space: nowrap;
  text-decoration: none;
  border: 1px solid transparent;
  transition:
    color var(--mp-dur-1) var(--mp-ease),
    background-color var(--mp-dur-2) var(--mp-ease),
    box-shadow var(--mp-dur-2) var(--mp-ease);
}

.mp-nav-link:hover {
  color: var(--mp-ink);
}

.mp-nav-link.is-active,
.mp-nav-link[aria-current="page"] {
  background: var(--mp-panel);
  color: var(--mp-ink);
  font-weight: 600;
  box-shadow: var(--mp-shadow-1);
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

.mp-proto {
  font: 500 11.5px/1 var(--mp-f-mono);
  color: var(--mp-ink-3);
  padding: 7px 10px;
  margin-right: 2px;
  border-radius: var(--mp-r-pill);
  border: 1px solid var(--mp-line-2);
  white-space: nowrap;
}

.mp-ibtn {
  appearance: none;
  border: 1px solid transparent;
  background: none;
  width: 36px;
  height: 36px;
  padding: 0;
  display: inline-grid;
  place-items: center;
  border-radius: var(--mp-r-pill);
  color: var(--mp-ink-2);
  font: 600 13px var(--mp-f-sans);
  text-decoration: none;
  cursor: pointer;
  flex: none;
  transition:
    background-color var(--mp-dur-1) var(--mp-ease),
    color var(--mp-dur-1) var(--mp-ease);
}

.mp-ibtn:hover {
  background: var(--mp-sunken);
  color: var(--mp-ink);
}

.mp-ibtn svg {
  width: 18px;
  height: 18px;
}

/* Restyle VitePress search button into Spectral Glass pill / compact icon */
.mp-search {
  padding-inline-start: 0 !important;
  flex: none;
}

.mp-search :deep(.VPNavBarSearchButton) {
  height: 34px;
  padding: 0 9px;
  border-radius: var(--mp-r-pill);
  background: var(--mp-sunken);
  color: var(--mp-ink-2);
  border: 1px solid transparent;
  box-shadow: inset 0 0 0 1px var(--mp-line-soft);
  font-size: 13px;
  white-space: nowrap;
  flex: none;
  transition:
    background-color var(--mp-dur-1) var(--mp-ease),
    box-shadow var(--mp-dur-1) var(--mp-ease),
    color var(--mp-dur-1) var(--mp-ease);
}

.mp-search :deep(.VPNavBarSearchButton .text) {
  white-space: nowrap;
}

.mp-search :deep(.VPNavBarSearchButton:hover) {
  background: var(--mp-panel);
  color: var(--mp-ink);
  box-shadow: inset 0 0 0 1px var(--mp-line);
}

.mp-search :deep(.VPNavBarSearchButton .keys) {
  border-color: var(--mp-line-2);
  background: var(--mp-panel);
  color: var(--mp-ink-3);
  border-radius: var(--mp-r-xs);
  padding: 2px 5px;
  font: 500 11px/1 var(--mp-f-mono);
}

@media (max-width: 83.99rem) {
  .mp-proto {
    display: none;
  }
}

@media (min-width: 48rem) and (max-width: 67.99rem) {
  .mp-top {
    grid-template-columns: auto 1fr auto;
    gap: 8px;
    padding: 0 12px;
  }

  .mp-brand {
    gap: 8px;
  }

  .mp-brand b {
    font-size: 15.5px;
  }

  .mp-nav-link {
    padding: 0 8px;
    font-size: 12.5px;
  }

  .mp-top-r {
    gap: 2px;
  }

  .mp-ibtn {
    width: 32px;
    height: 32px;
  }
}

@media (max-width: 57.99rem) {
  .mp-brand-sub {
    display: none;
  }
}

@media (max-width: 63.99rem) {
  .mp-search :deep(.VPNavBarSearchButton) {
    width: 32px;
    height: 32px;
    padding: 0;
    justify-content: center;
    background: none;
    box-shadow: none;
  }

  .mp-search :deep(.VPNavBarSearchButton:hover) {
    background: var(--mp-sunken);
    box-shadow: none;
  }

  .mp-search :deep(.VPNavBarSearchButton .text),
  .mp-search :deep(.VPNavBarSearchButton .keys) {
    display: none;
  }
}

@media (min-width: 64rem) {
  .mp-search :deep(.VPNavBarSearchButton) {
    width: auto;
    height: 34px;
    padding: 0 7px 0 12px;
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

  .mp-nav,
  .mp-ibtn.is-desk {
    display: none;
  }

  .mp-top-r {
    grid-column: 2;
    gap: 2px;
  }

  .mp-brand-sub {
    display: none;
  }
}

@media (forced-colors: active) {
  .mp-nav,
  .mp-nav-link,
  .mp-proto,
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
