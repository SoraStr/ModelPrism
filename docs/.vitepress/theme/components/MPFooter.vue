<script setup lang="ts">
import { computed } from "vue";
import { useData } from "vitepress";
import { useLayout } from "vitepress/theme-without-fonts";
import MPPrismMark from "./MPPrismMark.vue";

const { lang, frontmatter } = useData();
const { hasSidebar } = useLayout();

const isZh = computed(() => lang.value.toLowerCase().startsWith("zh"));
const showFooter = computed(() => !hasSidebar.value && frontmatter.value.footer !== false);
</script>

<template>
  <footer v-if="showFooter" class="mp-footer">
    <div class="mp-footer-inner">
      <div class="mp-footer-left">
        <MPPrismMark :size="24" />
        <p class="mp-footer-copy">
          <template v-if="isZh">
            ModelPrism 棱镜文档库 — 改良自影色舞 HuePrint 色彩指纹方法（MIT / CC BY 4.0）
          </template>
          <template v-else>
            ModelPrism Docs — Improved from HuePrint color-preference geometry (MIT / CC BY 4.0)
          </template>
        </p>
      </div>
      <div class="mp-footer-meta">
        <a href="https://modelprism.ink" target="_blank" rel="noopener noreferrer">
          {{ isZh ? "在线检测工具" : "Web App" }}
        </a>
        <a
          href="https://doi.org/10.5281/zenodo.24340930"
          target="_blank"
          rel="noopener noreferrer"
        >
          DOI 10.5281/zenodo.24340930
        </a>
        <span class="mp-footer-chip">rgb100_v1</span>
      </div>
    </div>
  </footer>
</template>

<style scoped>
.mp-footer {
  position: relative;
  z-index: var(--vp-z-index-footer);
  border-top: var(--mp-hairline) solid var(--mp-line-2);
  background: color-mix(in oklab, var(--mp-bg) 74%, transparent);
  -webkit-backdrop-filter: blur(12px) saturate(130%);
  backdrop-filter: blur(12px) saturate(130%);
  padding: 20px var(--mp-gap);
}

.mp-footer-inner {
  max-width: 1180px;
  margin: 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 24px;
}

.mp-footer-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.mp-footer-copy {
  margin: 0;
  font-size: 13px;
  color: var(--mp-ink-2);
}

.mp-footer-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  font-size: 12.5px;
}

.mp-footer-meta a {
  color: var(--mp-ink-2);
  text-decoration: none;
  font-weight: 500;
  transition: color var(--mp-dur-1) var(--mp-ease);
}

.mp-footer-meta a:hover {
  color: var(--mp-accent-text);
}

.mp-footer-chip {
  font: 500 11.5px/1 var(--mp-f-mono);
  color: var(--mp-ink-3);
  padding: 6px 10px;
  border-radius: 10px;
  border: var(--mp-hairline) solid var(--mp-line-2);
  background: var(--mp-surface-translucent);
}
</style>
