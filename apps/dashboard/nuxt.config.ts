export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: false },
  experimental: { appManifest: false },
  modules: ['@pinia/nuxt', '@nuxtjs/tailwindcss'],
  css: ['~/assets/css/main.css'],
  runtimeConfig: {
    public: {
      agentBaseUrl: process.env.NUXT_PUBLIC_AGENT_BASE_URL || 'http://127.0.0.1:47831',
    },
  },
  app: {
    head: {
      title: 'DevRadar',
      meta: [
        {
          name: 'description',
          content: 'A local-first control center for development projects.',
        },
      ],
    },
  },
})
