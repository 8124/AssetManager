import path from 'path'
import { defineConfig } from '@lark-apaas/coding-preset-vite-react'
import travelDirApi from './scripts/travel-api.mjs'

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },

    plugins: [travelDirApi()],

    server:{port:8001,open:true},
})
