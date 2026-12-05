<script setup lang="ts">
import { computed } from "vue";
import { useData } from "vitepress";

const { frontmatter, lang } = useData();
const isZh = computed(() => lang.value.toLowerCase().startsWith("zh"));

interface HeroTitleParts {
  prefix: string;
  markOpen: string;
  markWord: string;
  markClose: string;
  suffix: string;
}

const hero = computed<HeroTitleParts>(() => {
  const fm = frontmatter.value.mpHero as Partial<HeroTitleParts> | undefined;
  if (fm) {
    return {
      prefix: fm.prefix ?? "",
      markOpen: fm.markOpen ?? "",
      markWord: fm.markWord ?? "",
      markClose: fm.markClose ?? "",
      suffix: fm.suffix ?? "",
    };
  }
  return isZh.value
    ? {
        prefix: "ModelPrism 棱镜",
        markOpen: "「",
        markWord: "文档库",
        markClose: "」",
        suffix: "与取证指南",
      }
    : {
        prefix: "ModelPrism",
        markOpen: "“",
        markWord: "Documentation",
        markClose: "”",
        suffix: " & Forensics",
      };
});
</script>

<template>
  <div class="mp-hero-info">
    <h1 class="mp-hero-title">
      {{ hero.prefix }}
      <br />
      <span v-if="hero.markOpen" class="mp-spec-mark mp-spec-mark--open">{{ hero.markOpen }}</span>
      <span>{{ hero.markWord }}</span>
      <span v-if="hero.markClose" class="mp-spec-mark mp-spec-mark--close">{{ hero.markClose }}</span>
      <template v-if="hero.suffix">{{ hero.suffix }}</template>
    </h1>
  </div>
</template>
