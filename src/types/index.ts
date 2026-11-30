/**
 * What a node represents.
 *  - page     — internal HTML page, crawled (its links are followed)
 *  - file     — internal file link (PDF, ZIP, image …), status-checked only
 *  - external — link to another website, status-checked only
 *  - email    — mailto: link (no HTTP status)
 *  - phone    — tel: link (no HTTP status)
 * Missing `kind` means "page" (older cached/exported data).
 */
export type LinkKind = "page" | "file" | "external" | "email" | "phone";

/** statusCode for links that have no HTTP status (mailto:, tel:). */
export const STATUS_NOT_CHECKED = -1;

export interface GraphNode {
  id: string;
  url: string;
  title: string;
  depth: number;
  kind?: LinkKind;
  /** HTTP status; 0 = no response (failed); -1 = not applicable (mailto:/tel:). */
  statusCode: number;
  inDegree: number;
  outDegree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  meta: {
    crawledAt: string;
    /** Crawled internal pages only (not files / external / email / phone). */
    pageCount: number;
    domain: string;
  };
}

export type JobStatus = "waiting" | "active" | "completed" | "failed";

export interface CrawlOptions {
  url: string;
  depth: number;
  maxPages: number;
  respectRobots?: boolean;
  /** Optional signal to abort the crawl early and return partial results. */
  signal?: AbortSignal;
}

export interface JobProgress {
  jobId: string;
  status: JobStatus;
  progress: number;
  logLine?: string;
}
