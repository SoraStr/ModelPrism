import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme-without-fonts";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./styles/spectral-tokens.css";
import "./styles/spectral-theme.css";
import Layout from "./Layout.vue";

export default {
  extends: DefaultTheme,
  Layout,
} satisfies Theme;
