# TradeSphere Institutional Binance AI — consolidated source bundle

This folder consolidates the supplied TradeSphere source project with the available research and monitoring integration updates.

## Runtime

- Node.js 22 or newer
- npm 10 or newer
- Install dependencies: `npm install`
- Start backend: `npm run start`
- Start frontend development server: `npm run dev`
- Frontend production build: `npm run build`
- TypeScript check: `npm run typecheck`

The existing project uses Vite for the frontend and Express/tsx for the backend. The `start` script uses `tsx` rather than relying on direct execution of a TypeScript file by Node.

## Safety and capability status

- Binance-focused source scope; the inherited project still contains legacy stock/multi-market files and UI components. They have not all been removed or fully disabled in this consolidation.
- Spot remains analysis/signals only according to the intended project configuration.
- P2P remains assistance-only; fiat payment and crypto release must remain human-controlled.
- Research endpoint: `POST /api/binance/research` (operator-authenticated). It performs historical research only and never places orders.
- Intelligence endpoint: `GET /api/binance/intelligence` (operator-authenticated). It is read-only market analysis.
- Monitoring endpoint: `GET /api/ai/monitoring` (operator-authenticated).
- Research readiness deliberately fails closed for Futures protection verification until the connected runtime proves active protective orders end-to-end. A candidate cannot gain execution permission from research.
- No live trading activation is included in this bundle.

## Environment

Copy `.env.example` to `.env` and fill only the settings you understand. Never share API secrets in chat or commit them to source control. Use Binance demo/test credentials only during testing. Do not enable withdrawal permissions.

## Important validation note

This is a consolidated source bundle, not a claim of production readiness. After installing dependencies, run `npm run typecheck` and `npm run build`, then test the backend against Binance demo/test endpoints. Review any errors before deployment. Full Futures protective-order verification and an enforced emergency execution lock remain required before automated demo entries are enabled.
