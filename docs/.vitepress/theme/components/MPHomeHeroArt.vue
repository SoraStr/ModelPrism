<script setup lang="ts">
import { computed, useId } from "vue";
import { useData } from "vitepress";

const { lang } = useData();
const isZh = computed(() => lang.value.toLowerCase().startsWith("zh"));

const uid = useId();
const fanId = `mp-ehFan-${uid}`;
const facetId = `mp-ehFacet-${uid}`;
const inId = `mp-ehIn-${uid}`;
const fadeId = `mp-ehFade-${uid}`;
const maskId = `mp-ehMask-${uid}`;
const bodyId = `mp-ehBody-${uid}`;
const floorId = `mp-ehFloor-${uid}`;
const beamId = `mp-ehBeam-${uid}`;
const haloId = `mp-ehHalo-${uid}`;
</script>

<template>
  <div class="mp-hero-art" aria-hidden="true">
    <svg class="mp-prism-art" viewBox="0 0 520 236" preserveAspectRatio="xMidYMid meet">
      <defs>
        <linearGradient :id="fanId" gradientUnits="userSpaceOnUse" x1="0" y1="14" x2="0" y2="232">
          <stop offset="0" style="stop-color: var(--spec-1)" />
          <stop offset=".18" style="stop-color: var(--spec-2)" />
          <stop offset=".34" style="stop-color: var(--spec-3)" />
          <stop offset=".52" style="stop-color: var(--spec-4)" />
          <stop offset=".68" style="stop-color: var(--spec-5)" />
          <stop offset=".84" style="stop-color: var(--spec-6)" />
          <stop offset="1" style="stop-color: var(--spec-7)" />
        </linearGradient>
        <linearGradient :id="facetId" gradientUnits="userSpaceOnUse" x1="0" y1="40" x2="0" y2="196">
          <stop offset="0" style="stop-color: var(--spec-1)" />
          <stop offset=".22" style="stop-color: var(--spec-2)" />
          <stop offset=".4" style="stop-color: var(--spec-3)" />
          <stop offset=".58" style="stop-color: var(--spec-4)" />
          <stop offset=".74" style="stop-color: var(--spec-5)" />
          <stop offset=".88" style="stop-color: var(--spec-6)" />
          <stop offset="1" style="stop-color: var(--spec-7)" />
        </linearGradient>
        <linearGradient :id="inId" gradientUnits="userSpaceOnUse" x1="0" y1="96" x2="0" y2="127">
          <stop offset="0" style="stop-color: var(--spec-1)" />
          <stop offset=".25" style="stop-color: var(--spec-3)" />
          <stop offset=".55" style="stop-color: var(--spec-4)" />
          <stop offset=".8" style="stop-color: var(--spec-6)" />
          <stop offset="1" style="stop-color: var(--spec-7)" />
        </linearGradient>
        <linearGradient :id="fadeId" gradientUnits="userSpaceOnUse" x1="300" y1="0" x2="520" y2="0">
          <stop offset="0" stop-color="#fff" stop-opacity="1" />
          <stop offset=".3" stop-color="#fff" stop-opacity=".9" />
          <stop offset=".55" stop-color="#fff" stop-opacity=".55" />
          <stop offset=".74" stop-color="#fff" stop-opacity=".22" />
          <stop offset=".88" stop-color="#fff" stop-opacity=".05" />
          <stop offset=".96" stop-color="#fff" stop-opacity="0" />
        </linearGradient>
        <mask :id="maskId" maskUnits="userSpaceOnUse" x="0" y="0" width="520" height="236">
          <rect width="520" height="236" :fill="`url(#${fadeId})`" />
        </mask>
        <linearGradient :id="bodyId" x1="0" y1="0" x2=".85" y2="1">
          <stop offset="0" style="stop-color: var(--prism-a)" />
          <stop offset="1" style="stop-color: var(--prism-b)" />
        </linearGradient>
        <radialGradient :id="floorId" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" style="stop-color: var(--prism-shadow); stop-opacity: 1" />
          <stop offset="1" style="stop-color: var(--prism-shadow); stop-opacity: 0" />
        </radialGradient>
        <linearGradient :id="beamId" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="208" y2="0">
          <stop offset="0" style="stop-color: var(--beam-core); stop-opacity: 0" />
          <stop offset=".35" style="stop-color: var(--beam-core); stop-opacity: 1" />
        </linearGradient>
        <linearGradient :id="haloId" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="208" y2="0">
          <stop offset="0" style="stop-color: var(--beam-halo); stop-opacity: 0" />
          <stop offset=".4" style="stop-color: var(--beam-halo); stop-opacity: 1" />
        </linearGradient>
      </defs>

      <path d="M304 100 L500 44 L500 206 L318 124 Z" :fill="`url(#${fanId})`" opacity=".2" />
      <path
        d="M299.5 95.2 L520 14 L520 232 L316 126.6 Z"
        :fill="`url(#${fanId})`"
        :mask="`url(#${maskId})`"
        opacity=".92"
      />
      <ellipse cx="262" cy="204" rx="112" ry="10" :fill="`url(#${floorId})`" />
      <path
        d="M0 151 L208.4 126.6"
        :stroke="`url(#${haloId})`"
        stroke-width="10"
        stroke-linecap="round"
        opacity=".55"
      />
      <path d="M0 151 L208.4 126.6" :stroke="`url(#${beamId})`" stroke-width="2.6" stroke-linecap="round" />
      <path d="M262 22 L172 196 L286 196 Z" :fill="`url(#${bodyId})`" />
      <path d="M262 22 L286 196 L352 196 Z" style="fill: var(--prism-c)" />
      <path
        d="M262 22 L286 196 L352 196 Z"
        :fill="`url(#${facetId})`"
        style="opacity: var(--prism-facet-o)"
      />
      <path d="M208.4 126.6 L299.5 95.2 L316 126.6 Z" :fill="`url(#${inId})`" opacity=".85" />
      <path
        d="M262 22 L352 196 L172 196 Z"
        fill="none"
        style="stroke: var(--prism-edge)"
        stroke-width="1.2"
        stroke-linejoin="round"
      />
      <path
        d="M262 24 L285.6 194"
        style="stroke: var(--prism-hi)"
        stroke-width="1.3"
        stroke-linecap="round"
        opacity=".85"
      />
      <path
        d="M258.6 30 L178.6 190.5"
        style="stroke: var(--prism-hi)"
        stroke-width="1.6"
        stroke-linecap="round"
        opacity=".9"
      />
    </svg>

    <div class="mp-art-cap l">
      <b>{{ isZh ? "接口的回答" : "Endpoint answers" }}</b>
      <span>{{ isZh ? "看起来都一样" : "all look alike" }}</span>
    </div>
    <div class="mp-art-cap r">
      <b>{{ isZh ? "折射后的光谱" : "Refracted spectrum" }}</b>
      <span>{{ isZh ? "每个模型都不同" : "every model differs" }}</span>
    </div>
  </div>
</template>

<style scoped>
.mp-hero-art {
  position: relative;
  width: 100%;
  height: 224px;
  min-width: 0;
}

.mp-prism-art {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.mp-art-cap {
  position: absolute;
  bottom: 14px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
  line-height: 1.35;
  color: var(--mp-ink-3);
  white-space: nowrap;
}

.mp-art-cap b {
  font-size: 13px;
  font-weight: 600;
  color: var(--mp-ink-2);
}

.mp-art-cap.l {
  left: 0;
  text-align: left;
}

.mp-art-cap.r {
  right: 0;
  text-align: right;
  align-items: flex-end;
}

@media (max-width: 40rem) {
  .mp-hero-art {
    height: 186px;
  }

  .mp-art-cap {
    bottom: 6px;
    font-size: 11px;
  }
}
</style>
