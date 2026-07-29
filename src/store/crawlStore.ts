import { create } from "zustand";
import type { GraphData } from "@/types";

type CrawlStatus = "idle" | "crawling" | "done" | "error";

interface CrawlStore {
  // form config
  url: string;
  depth: number;
  maxPages: number;
  respectRobots: boolean;
  // crawl state
  status: CrawlStatus;
  graphData: GraphData | null;
  // actions
  setUrl: (url: string) => void;
  setDepth: (depth: number) => void;
  setMaxPages: (maxPages: number) => void;
  toggleRobots: () => void;
  setStatus: (status: CrawlStatus) => void;
  setGraphData: (data: GraphData) => void;
  reset: () => void;
}

export const useCrawlStore = create<CrawlStore>((set) => ({
  url: "",
  depth: 3,
  maxPages: 50,
  respectRobots: true,
  status: "idle",
  graphData: null,
  setUrl: (url) => set({ url }),
  setDepth: (depth) => set({ depth }),
  setMaxPages: (maxPages) => set({ maxPages }),
  toggleRobots: () => set((state) => ({ respectRobots: !state.respectRobots })),
  setStatus: (status) => set({ status }),
  setGraphData: (graphData) => set({ graphData, status: "done" }),
  reset: () => set({ status: "idle", graphData: null }),
}));
