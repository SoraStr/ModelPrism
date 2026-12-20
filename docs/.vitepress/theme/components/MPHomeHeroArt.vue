<script setup lang="ts">
import { computed } from "vue";
import { useData, withBase } from "vitepress";

const { lang } = useData();
const isZh = computed(() => lang.value.toLowerCase().startsWith("zh"));
const prismSrc = withBase("/prism.webp");
</script>

<template>
  <div class="mp-hero-art" aria-hidden="true">
    <div class="mp-shadow-light" />
    <img
      :src="prismSrc"
      :alt="isZh ? 'ModelPrism 棱镜折射光谱' : 'ModelPrism optical glass prism'"
      width="720"
      height="540"
      decoding="async"
      fetchpriority="high"
    />
  </div>
</template>

<style scoped>
/* 5-Pane Blender Glass Prism Hero Artwork + Soft Rainbow Caustic Shadow
   Mirrors src/web/styles/check.css .hero-art 1:1 */
.mp-hero-art {
  position: relative;
  isolation: isolate;
  width: 100%;
  height: clamp(240px, 34svh, 380px);
  min-width: 0;
}

.mp-hero-art::before,
.mp-hero-art::after,
.mp-shadow-light {
  position: absolute;
  pointer-events: none;
  content: "";
  z-index: -1;
}

.mp-hero-art img {
  position: absolute;
  left: 2%;
  top: 2%;
  width: 96%;
  height: 92%;
  object-fit: contain;
  transform: rotate(-6deg);
  transition: transform 0.8s var(--mp-ease);
}

.mp-hero-art:hover img {
  transform: translateY(-6px) rotate(-3deg);
}

.mp-hero-art::before {
  width: 116%;
  left: -10%;
  top: 46%;
  height: 58%;
  background:
    radial-gradient(ellipse closest-side, rgba(255, 229, 219, 0.46), transparent),
    radial-gradient(ellipse, var(--mp-shade), transparent 69%);
  transform: rotate(-8deg);
}

.mp-hero-art::after {
  width: 84%;
  bottom: 2%;
  height: 17%;
  left: 6%;
  background: radial-gradient(ellipse, var(--mp-shadow-art), transparent 69%);
  filter: blur(12px);
  transform: rotate(-5deg);
}

.mp-shadow-light {
  bottom: 4%;
  left: -4%;
  width: 104%;
  height: 30%;
  transform: rotate(-9deg) skewX(-35deg);
  background: linear-gradient(
    90deg,
    transparent 4%,
    rgba(60, 158, 250, 0.21) 22%,
    rgba(170, 220, 248, 0.28) 29%,
    rgba(255, 255, 255, 0.34) 31%,
    rgba(255, 205, 164, 0.34) 38%,
    rgba(255, 140, 145, 0.28) 45%,
    rgba(164, 138, 255, 0.31) 48%,
    rgba(32, 141, 234, 0.19) 67%,
    transparent 88%
  );
  filter: blur(20px);
  border-radius: 40%;
}

@media (max-width: 40rem) {
  .mp-hero-art {
    height: 220px;
  }
}
</style>

<style>
html.dark .mp-hero-art::before {
  background:
    radial-gradient(ellipse closest-side, rgba(108, 152, 248, 0.24), transparent),
    radial-gradient(ellipse, var(--mp-shade), transparent 69%);
}
</style>
