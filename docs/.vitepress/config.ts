import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitepress";

const PRISM_FAVICON =
  "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2032%2032'%3E%3Crect%20width='32'%20height='32'%20rx='7'%20fill='%2316171c'/%3E%3Cdefs%3E%3ClinearGradient%20id='g'%20x1='0'%20y1='0'%20x2='.62'%20y2='1'%3E%3Cstop%20offset='0'%20stop-color='%23FFFFFF'/%3E%3Cstop%20offset='1'%20stop-color='%23C9CCD5'/%3E%3C/linearGradient%3E%3ClinearGradient%20id='s'%20x1='0'%20y1='0'%20x2='0'%20y2='1'%3E%3Cstop%20offset='.08'%20stop-color='%23FF4F6D'/%3E%3Cstop%20offset='.24'%20stop-color='%23FF9A3D'/%3E%3Cstop%20offset='.4'%20stop-color='%23FFD84A'/%3E%3Cstop%20offset='.56'%20stop-color='%233FD68D'/%3E%3Cstop%20offset='.72'%20stop-color='%2336B8F2'/%3E%3Cstop%20offset='.86'%20stop-color='%235B6CFF'/%3E%3Cstop%20offset='1'%20stop-color='%239A5BFF'/%3E%3C/linearGradient%3E%3Cmask%20id='m'%20maskUnits='userSpaceOnUse'%20x='0'%20y='0'%20width='32'%20height='32'%3E%3Cpath%20d='M16%204.4%2028.4%2026.2H3.6z'%20fill='%23fff'%20stroke='%23fff'%20stroke-width='3'%20stroke-linejoin='round'/%3E%3C/mask%3E%3C/defs%3E%3Cg%20mask='url(%23m)'%3E%3Cpath%20d='M16%200%200%2030h20.5z'%20fill='url(%23g)'/%3E%3Cpath%20d='M16%200%2020.5%2030H32V0z'%20fill='url(%23s)'/%3E%3Cpath%20d='M16%202.6%2020.3%2028'%20stroke='%23fff'%20stroke-opacity='.5'%20stroke-width='.8'/%3E%3C/g%3E%3C/svg%3E";

export default defineConfig({
  title: "ModelPrism",
  description: "基于色彩偏好的大语言模型身份核验与一致性审计文档库",
  cleanUrls: true,
  srcExclude: ["**/superpowers/**"],
  lastUpdated: false,
  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: PRISM_FAVICON }],
    ["meta", { name: "theme-color", content: "#3757df" }],
  ],
  markdown: {
    theme: {
      light: "github-light",
      dark: "github-dark",
    },
  },
  vite: {
    configFile: false,
    resolve: {
      alias: [
        {
          find: /^.*\/VPNavBar\.vue$/,
          replacement: fileURLToPath(
            new URL("./theme/components/MPNavBar.vue", import.meta.url)
          ),
        },
        {
          find: /^.*\/VPFooter\.vue$/,
          replacement: fileURLToPath(
            new URL("./theme/components/MPFooter.vue", import.meta.url)
          ),
        },
      ],
    },
  },
  locales: {
    root: {
      label: "简体中文",
      lang: "zh-CN",
      title: "ModelPrism 棱镜",
      description: "基于 HuePrint 色彩偏好几何的大模型身份核验与一致性审计文档库",
      themeConfig: {
        siteTitle: "ModelPrism",
        nav: [
          { text: "指南", link: "/guide/getting-started", activeMatch: "^/guide/" },
          { text: "使用前注意", link: "/notice/", activeMatch: "^/notice/" },
          { text: "原理", link: "/principles/hueprint", activeMatch: "^/principles/" },
          { text: "Skill 与取证", link: "/skill/overview", activeMatch: "^/skill/" },
          { text: "参考", link: "/reference/architecture", activeMatch: "^/reference/" },
        ],
        sidebar: [
          {
            text: "使用指南",
            collapsed: false,
            items: [
              { text: "快速开始", link: "/guide/getting-started" },
              { text: "简易模式向导", link: "/guide/easy-mode" },
              { text: "专业暗房模式", link: "/guide/expert-mode" },
              { text: "协议、HTTP 与请求头", link: "/guide/protocols-and-http" },
            ],
          },
          {
            text: "使用前注意",
            collapsed: false,
            items: [
              { text: "使用前注意与边界说明", link: "/notice/" },
              { text: "作者 Q&A", link: "/notice/qa" },
            ],
          },
          {
            text: "方法与原理",
            collapsed: false,
            items: [
              { text: "HuePrint 核心原理", link: "/principles/hueprint" },
              { text: "充分性门禁与两阶段复核", link: "/principles/sufficiency-and-gates" },
            ],
          },
          {
            text: "Agent Skill 与取证",
            collapsed: false,
            items: [
              { text: "ModelPrism Skill 概览", link: "/skill/overview" },
              { text: "零密钥 Subagent 独立自检", link: "/skill/self-audit" },
              { text: "深度取证实战手册", link: "/skill/forensics-playbook" },
            ],
          },
          {
            text: "技术参考",
            collapsed: false,
            items: [
              { text: "系统架构与安全加固", link: "/reference/architecture" },
              { text: "核心引擎与指纹数据", link: "/reference/engine-and-data" },
              { text: "CLI 参数与开源生态", link: "/reference/cli-and-ecosystem" },
            ],
          },
        ],
        outline: {
          level: [2, 3],
          label: "本页目录",
        },
        docFooter: {
          prev: "上一篇",
          next: "下一篇",
        },
        darkModeSwitchLabel: "主题外观",
        lightModeSwitchTitle: "切换到浅色模式",
        darkModeSwitchTitle: "切换到深色模式",
        sidebarMenuLabel: "目录导航",
        returnToTopLabel: "回到顶部",
        langMenuLabel: "切换语言",
        navMenuLabel: "主导航",
        mobileMenuLabel: "打开导航菜单",
      },
    },
    en: {
      label: "English",
      lang: "en-US",
      link: "/en/",
      title: "ModelPrism",
      description: "Documentation for LLM identity verification and consistency auditing via HuePrint color-preference geometry",
      themeConfig: {
        siteTitle: "ModelPrism",
        nav: [
          { text: "Guide", link: "/en/guide/getting-started", activeMatch: "^/en/guide/" },
          { text: "Before Use", link: "/en/notice/", activeMatch: "^/en/notice/" },
          { text: "Principles", link: "/en/principles/hueprint", activeMatch: "^/en/principles/" },
          { text: "Skill & Forensics", link: "/en/skill/overview", activeMatch: "^/en/skill/" },
          { text: "Reference", link: "/en/reference/architecture", activeMatch: "^/en/reference/" },
        ],
        sidebar: [
          {
            text: "User Guide",
            collapsed: false,
            items: [
              { text: "Getting Started", link: "/en/guide/getting-started" },
              { text: "Easy Mode Wizard", link: "/en/guide/easy-mode" },
              { text: "Expert Darkroom Mode", link: "/en/guide/expert-mode" },
              { text: "Protocols, HTTP & Headers", link: "/en/guide/protocols-and-http" },
            ],
          },
          {
            text: "Before You Start",
            collapsed: false,
            items: [
              { text: "Pre-Use Notice & Boundaries", link: "/en/notice/" },
              { text: "Author Q&A", link: "/en/notice/qa" },
            ],
          },
          {
            text: "Principles",
            collapsed: false,
            items: [
              { text: "HuePrint Principles", link: "/en/principles/hueprint" },
              { text: "Sufficiency Gates & Stage 2", link: "/en/principles/sufficiency-and-gates" },
            ],
          },
          {
            text: "Agent Skill & Forensics",
            collapsed: false,
            items: [
              { text: "ModelPrism Skill Overview", link: "/en/skill/overview" },
              { text: "Zero-Key Subagent Self-Audit", link: "/en/skill/self-audit" },
              { text: "Forensics Playbook", link: "/en/skill/forensics-playbook" },
            ],
          },
          {
            text: "Technical Reference",
            collapsed: false,
            items: [
              { text: "Architecture & Hardening", link: "/en/reference/architecture" },
              { text: "Core Engine & Datasets", link: "/en/reference/engine-and-data" },
              { text: "CLI & Companion Ecosystem", link: "/en/reference/cli-and-ecosystem" },
            ],
          },
        ],
        outline: {
          level: [2, 3],
          label: "On this page",
        },
        docFooter: {
          prev: "Previous",
          next: "Next",
        },
      },
    },
  },
  themeConfig: {
    socialLinks: [
      { icon: "github", link: "https://github.com/SoraStr/ModelPrism" },
    ],
    search: {
      provider: "local",
      options: {
        locales: {
          root: {
            translations: {
              button: {
                buttonText: "搜索文档",
                buttonAriaLabel: "搜索文档",
              },
              modal: {
                noResultsText: "未找到相关内容",
                resetButtonTitle: "清除搜索条件",
                footer: {
                  selectText: "选择",
                  navigateText: "切换",
                  closeText: "关闭",
                },
              },
            },
          },
          en: {
            translations: {
              button: {
                buttonText: "Search docs",
                buttonAriaLabel: "Search docs",
              },
            },
          },
        },
      },
    },
  },
});
