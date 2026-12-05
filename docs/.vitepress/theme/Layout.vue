<script setup lang="ts">
import DefaultTheme from "vitepress/theme-without-fonts";
import MPHomeHeroArt from "./components/MPHomeHeroArt.vue";
import MPHomeHeroInfo from "./components/MPHomeHeroInfo.vue";

const { Layout } = DefaultTheme;
</script>

<template>
  <Layout>
    <template #home-hero-info>
      <MPHomeHeroInfo />
    </template>
    <template #home-hero-image>
      <MPHomeHeroArt />
    </template>
  </Layout>
</template>
