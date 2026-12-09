import path from 'path'
import { defineConfig } from '@lark-apaas/coding-preset-vite-react'
import travelDirApi from './scripts/travel-api.mjs'
import ledgerApi from './scripts/ledger-api.mjs'

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },

    // 账本后端：/api/ledger/*，数据落在 data/ledgers.json，同局域网的电脑和手机共用
    plugins: [travelDirApi(), ledgerApi()],

    server:{port:8001,open:true,host:'0.0.0.0'},
})
