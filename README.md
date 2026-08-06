# Website Graph Explorer

> Paste any URL and watch its entire page structure unfold as an interactive, hierarchical node graph — in real time.

![Landing Page](public/screenshots/landing.png)

---

## Overview

**Website Graph Explorer** crawls any public website and maps every page and its connections into a live DAG (Directed Acyclic Graph). Each node is a page, each edge is a link between pages. The graph is rendered column by column by depth level so the full site hierarchy is immediately readable.

---

## Features

### Crawl Configuration
- **URL input** with live validation — only accepts valid `https://` URLs
- **Crawl depth** — choose how many link-levels deep to follow (1 – 5)
- **Max pages** — cap total pages visited (25, 50, 100, or 200)
- **Respect `robots.txt`** — toggle to honour the site's crawl directives

### Real-time Progress
- **Live crawl log** — every visited URL streams to the screen as it is fetched, with timestamp, HTTP status, and block reason
- **Progress bar** — visual percentage of pages crawled vs. the cap
- **Stats counters** — live counts for Pages Visited, Redirects, Errors, and Blocked URLs
- **Stop button** — abort a crawl at any time without leaving the page

### Graph Visualisation
- **Hierarchical DAG layout** — nodes arranged in depth columns (root → children → grandchildren …)
- **Zoom & pan** — scroll to zoom, drag to pan; the view auto-fits on load
- **Hover tooltips** — hover any node to instantly see its title, full URL, depth, in-degree, out-degree, and HTTP status

### Node Selection & Highlighting
- **Click to select** — clicking a node locks it as the active selection
- **Full-tree highlight** — the selected node's entire **ancestor path** (up to root) **and** complete **descendant subtree** are highlighted in blue; all other nodes and edges fade out
- **Hover preview** — hovering temporarily shows the same highlight without changing the persistent selection
- **Deselect** — click any empty canvas area to clear the selection

### Node Inspector (Sidebar)
- **Node panel** — clicking a node opens a detailed panel showing:
  - Page title
  - Full URL with one-click copy
  - HTTP status code (colour-coded green / red)
  - Crawl depth
  - In-links count
  - Out-links count
  - Open in new tab button
- **Export Data** — download the entire graph as a formatted JSON file

### API & Developer Tools
- **REST API** at `/api/crawl` — stream crawl results over SSE from any HTTP client
- **Swagger / OpenAPI docs** — interactive API explorer at `/api-docs`
- **Re-crawl button** — re-run the crawl for the same URL without returning to the landing page

---

## Screenshots

| Landing Page | Crawl in Progress |
|---|---|
| ![Landing](public/screenshots/landing.png) | ![Crawling](public/screenshots/crawling.png) |

| Graph View | Node Selected |
|---|---|
| ![Graph](public/screenshots/graph.png) | ![Node Selected](public/screenshots/node-selected.png) |


---

## How It Works

```
User enters URL + settings
        │
        ▼
POST /api/crawl  ──►  Playwright browser opens in headless mode
                             │
                             ▼
                      Fetches each page, extracts <a> links
                      Respects depth limit + page cap
                      Optionally checks robots.txt
                             │
                             ▼ (SSE stream back to browser)
                      "log" events  ──► Live crawl log updates
                      "done" event  ──► Graph data rendered
                             │
                             ▼
               D3.js renders DAG column layout
               Nodes = pages  |  Edges = links
               Click node ──► Ancestor + descendant tree highlighted
```

**Depth is computed from URL path segments**, not BFS hop count. A page at `/blog/post` is always depth 2 regardless of how many redirects or hops it took to reach — this keeps the visual hierarchy aligned with the actual site structure.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router, Turbopack) |
| Language | TypeScript 5 |
| Styling | Tailwind CSS v4 |
| UI Components | shadcn/ui, Radix Base UI |
| Graph Rendering | D3.js v7 |
| DAG Layout | Dagre |
| State Management | Zustand |
| Crawler Engine | Playwright (headless Chromium) |
| Job Queue | BullMQ |
| Cache / Broker | Redis (ioredis) |
| Validation | Zod |
| API Docs | Swagger (next-swagger-doc + swagger-ui-react) |
| Icons | Lucide React |

---

## Configuration

All crawl settings are set interactively on the landing page and persisted in Zustand store across navigation.

| Setting | Options | Default | Description |
|---|---|---|---|
| Depth | 1 – 5 | 2 | How many link-levels deep to follow |
| Max Pages | 25, 50, 100, 200 | 100 | Hard cap on total pages crawled |
| Respect robots.txt | On / Off | Off | Skip URLs disallowed by the site's robots.txt |

A hard **3-minute timeout** is applied to every crawl on the client side; the server never hangs indefinitely.

---

## Project Structure

```
src/
├── app/
│   ├── page.tsx               # Landing page route
│   ├── graph/page.tsx         # Graph view route
│   ├── api-docs/              # Swagger UI page
│   └── api/crawl/route.ts     # SSE crawl endpoint
├── components/
│   ├── graph/
│   │   ├── ForceGraph.tsx     # D3 DAG renderer + highlight logic
│   │   ├── CrawlPanel.tsx     # Live crawl progress UI
│   │   ├── GraphSidebar.tsx   # Inspector sidebar + export
│   │   └── NodePanel.tsx      # Selected node detail panel
│   ├── pages/
│   │   ├── LandingPage.tsx    # URL input + settings
│   │   └── GraphPage.tsx      # Graph page orchestrator
│   └── ui/                    # shadcn/ui primitives
├── lib/
│   ├── crawler.ts             # Playwright crawl engine
│   ├── buildGraph.ts          # Graph data builder
│   ├── crawlUtils.ts          # Shared crawl helpers
│   └── swagger.ts             # OpenAPI spec generator
├── store/
│   └── crawlStore.ts          # Zustand global state
└── types/
    └── index.ts               # Shared TypeScript types
```

---

## Getting Started

### Prerequisites

- Node.js 20+
- Bun
- Docker (for Redis)

### Installation

```bash
git clone https://github.com/yourusername/website-graph-explorer
cd website-graph-explorer
bun install
```

### Start Redis

```bash
docker run -d -p 6379:6379 --name graph-redis redis:7-alpine
```

### Setup environment

```bash
cp .env.example .env.local
```

```env
REDIS_URL=redis://localhost:6379
NODE_ENV=development
```

### Run the app

```bash
# terminal 1 — Next.js app
bun dev

# terminal 2 — crawler worker
bun run src/worker/index.ts
```

Open [http://localhost:3000](http://localhost:3000)

---

## How It Works

```
User pastes URL
      ↓
API validates + enqueues crawl job
      ↓
Playwright worker visits every page
      ↓
Raw data normalized into nodes + edges
      ↓
Result stored in Redis
      ↓
D3.js renders interactive graph
```

---

## Project Structure

```
src/
├── app/
│   ├── api/crawl/        ← REST API routes
│   └── graph/            ← graph view page
├── components/           ← UI components
├── lib/                  ← crawler, queue, redis
├── store/                ← Zustand stores
├── hooks/                ← custom hooks
├── types/                ← TypeScript types
└── worker/               ← BullMQ worker process
```

---

## Architecture

```
Browser (Next.js)
      ↓  POST /api/crawl
API Route (Next.js)
      ↓  enqueue job
BullMQ Queue
      ↓  pick up job
Playwright Worker
      ↓  crawl pages
Graph Normalizer
      ↓  store result
Redis Cache
      ↓  fetch result
D3.js Graph
```

---



## Author

Built by [Gaurav Singh](https://github.com/gauravrajput4201)

---

