<script setup lang="ts">
import { useId } from "vue";

withDefaults(
  defineProps<{
    size?: number;
  }>(),
  {
    size: 32,
  }
);

const uid = useId();
const glassId = `mp-glass-${uid}`;
const specId = `mp-spec-${uid}`;
const maskId = `mp-tri-${uid}`;
</script>

<template>
  <span
    class="mp-logo"
    :style="{ width: `${size}px`, height: `${size}px`, borderRadius: size >= 28 ? '9px' : '6px' }"
    aria-hidden="true"
  >
    <svg viewBox="0 0 32 32" :width="size" :height="size">
      <defs>
        <linearGradient :id="glassId" x1="0" y1="0" x2=".62" y2="1">
          <stop offset="0" stop-color="#FFFFFF" />
          <stop offset="1" stop-color="#C9CCD5" />
        </linearGradient>
        <linearGradient :id="specId" x1="0" y1="0" x2="0" y2="1">
          <stop offset=".08" stop-color="#FF4F6D" />
          <stop offset=".24" stop-color="#FF9A3D" />
          <stop offset=".4" stop-color="#FFD84A" />
          <stop offset=".56" stop-color="#3FD68D" />
          <stop offset=".72" stop-color="#36B8F2" />
          <stop offset=".86" stop-color="#5B6CFF" />
          <stop offset="1" stop-color="#9A5BFF" />
        </linearGradient>
        <mask :id="maskId" maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">
          <path
            d="M16 4.4 28.4 26.2H3.6z"
            fill="#fff"
            stroke="#fff"
            stroke-width="3"
            stroke-linejoin="round"
          />
        </mask>
      </defs>
      <g :mask="`url(#${maskId})`">
        <path d="M16 0 0 30h20.5z" :fill="`url(#${glassId})`" />
        <path d="M16 0 20.5 30H32V0z" :fill="`url(#${specId})`" />
        <path d="M16 2.6 20.3 28" style="stroke: var(--mp-logo-seam)" stroke-width=".8" />
      </g>
    </svg>
  </span>
</template>

<style scoped>
.mp-logo {
  display: inline-grid;
  place-items: center;
  flex: none;
  background: var(--mp-logo-tile);
  box-shadow: 0 3px 8px rgba(32, 54, 112, 0.16), 0 0 0 1px var(--mp-shine);
  forced-color-adjust: none;
}

.mp-logo svg {
  display: block;
}
</style>
