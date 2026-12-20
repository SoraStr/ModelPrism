<script setup lang="ts">
import { computed } from "vue";
import { useData } from "vitepress";

const { frontmatter, lang } = useData();
const isZh = computed(() => lang.value.toLowerCase().startsWith("zh"));

interface HeroCopy {
  eyebrow?: string;
  line1: string;
  line2: string;
  tagline: string;
}

const hero = computed<HeroCopy>(() => {
  const fm = frontmatter.value.mpHero as Partial<HeroCopy> | undefined;
  if (fm && (fm.line1 || fm.line2)) {
    return {
      eyebrow: fm.eyebrow,
      line1: fm.line1 ?? "",
      line2: fm.line2 ?? "",
      tagline: fm.tagline ?? "",
    };
  }
  return isZh.value
    ? {
        eyebrow: "MODELPRISM DOCS",
        line1: "ModelPrism 棱镜",
        line2: "模型验真与取证文档",
        tagline:
          "基于色彩偏好几何的大语言模型身份核验与一致性审计。涵盖快速上手、HuePrint 统计学原理、Agent Skill 自检与完整取证参考。",
      }
    : {
        eyebrow: "MODELPRISM DOCS",
        line1: "ModelPrism",
        line2: "Verification & Forensics Docs",
        tagline:
          "LLM identity verification and consistency auditing via color-preference geometry. Guides, HuePrint methodology, Agent Skill self-audit, and technical reference.",
      };
});
</script>

<template>
  <div class="mp-hero-info">
    <p v-if="hero.eyebrow" class="mp-hero-eyebrow">{{ hero.eyebrow }}</p>
    <h1 class="mp-hero-title">
      <span>{{ hero.line1 }}</span>
      <br v-if="hero.line2" />
      <span v-if="hero.line2" class="mp-hero-title-sub">{{ hero.line2 }}</span>
    </h1>
    <p v-if="hero.tagline" class="mp-hero-tagline">{{ hero.tagline }}</p>
  </div>
</template>
