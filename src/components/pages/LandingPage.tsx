"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCrawlStore } from "@/store/crawlStore";
import {
  ArrowRight,
  Globe,
  X,
  Zap,
  Network,
  Shield,
  Layers,
  FileText,
  Bot,
} from "lucide-react";

const URL_REGEX = /^(https?:\/\/)[\da-z.-]+\.[a-z.]{2,6}([/\w .-]*)*\/?$/;
const DEPTH_OPTIONS = [1, 2, 3, 4, 5];
const PAGE_OPTIONS = [25, 50, 100, 200];

export default function LandingPage() {
  const router = useRouter();
  const {
    url,
    depth,
    maxPages,
    respectRobots,
    setUrl,
    setDepth,
    setMaxPages,
    toggleRobots,
  } = useCrawlStore();

  const [error, setError] = useState("");
  const [focused, setFocused] = useState(false);
  const [depthOpen, setDepthOpen] = useState(false);
  const [pagesOpen, setPagesOpen] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const depthRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (depthRef.current && !depthRef.current.contains(e.target as Node))
        setDepthOpen(false);
      if (pagesRef.current && !pagesRef.current.contains(e.target as Node))
        setPagesOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  function validate(value: string): boolean {
    if (!value) {
      setError("URL is required");
      return false;
    }
    if (!URL_REGEX.test(value)) {
      setError("Please enter a valid URL starting with https://");
      return false;
    }
    setError("");
    return true;
  }

  function handleSubmit() {
    if (!validate(url)) return;
    router.push("/graph");
  }

  return (
    <main className="relative flex items-center justify-center min-h-screen overflow-hidden">
      {/* background — multiple layered glows for depth */}
      <div className="absolute inset-0 pointer-events-none">
        {/* center glow */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-225 h-225 bg-blue-600/6 rounded-full blur-[120px]" />
        {/* top left accent */}
        <div className="absolute -top-20 -left-20 w-100 h-100 bg-indigo-900/20 rounded-full blur-[80px]" />
        {/* bottom right accent */}
        <div className="absolute -bottom-20 -right-20 w-100 h-100 bg-blue-900/15 rounded-full blur-[80px]" />
        {/* floating circles */}
        <div className="absolute top-[18%] left-[12%] w-28 h-28 border border-white/4 rounded-full float-anim" />
        <div
          className="absolute bottom-[25%] right-[8%] w-44 h-44 border border-white/3 rounded-full float-anim"
          style={{ animationDelay: "-2s" }}
        />
        <div
          className="absolute top-[55%] left-[78%] w-14 h-14 border border-blue-500/10 rounded-full float-anim"
          style={{ animationDelay: "-4s" }}
        />
        {/* dot grid already in globals.css */}
      </div>

      {/* main content */}
      <div className="relative z-10 w-full max-w-2xl px-6 flex flex-col items-center text-center gap-10">
        {/* top pill badge */}
        <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full border border-border bg-card text-muted-foreground text-xs font-medium tracking-wide">
          <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
          Interactive Website Structure Visualizer
        </div>

        {/* hero */}
        <div className="space-y-5">
          <h1 className="text-5xl md:text-6xl font-bold tracking-tight leading-tight text-foreground">
            Explore any website
            <br />
            <span className="bg-linear-to-r from-blue-400 to-blue-600 bg-clip-text text-transparent">
              as a graph
            </span>
          </h1>
          <p className="text-base text-muted-foreground max-w-sm mx-auto leading-relaxed">
            Paste a URL and see how every page connects through an interactive,
            real-time node map.
          </p>
        </div>

        {/* url input */}
        <div className="w-full space-y-3">
          <div
            className={`w-full flex items-center rounded-2xl px-5 gap-3 transition-all duration-200 ${
              error
                ? "bg-red-950/20 border border-red-500/30"
                : focused
                ? "bg-card border border-ring"
                : "bg-card border border-border hover:border-muted-foreground/30"
            }`}
          >
            <Globe className={`w-5 h-5 shrink-0 transition-colors ${focused && !error ? "text-primary" : "text-muted-foreground/60"}`} />
            <Input
              ref={inputRef}
              type="url"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (error) setError("");
              }}
              onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
              placeholder="https://example.com"
              autoComplete="off"
              className="flex-1 bg-transparent dark:bg-transparent border-none outline-none focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:border-none focus:outline-none text-foreground text-base placeholder:text-muted-foreground/50 p-0 h-auto py-5"
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
            />
            {url && (
              <button
                onClick={() => {
                  setUrl("");
                  setError("");
                  inputRef.current?.focus();
                }}
                className="text-muted-foreground/60 hover:text-muted-foreground transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <Button
              onClick={handleSubmit}
              className="bg-primary hover:bg-accent active:scale-[0.98] text-primary-foreground rounded-xl px-6 h-11 text-sm font-semibold shrink-0 flex items-center gap-2 transition-all duration-200 shadow-[0_0_24px_rgba(59,130,246,0.3)] hover:shadow-[0_0_32px_rgba(59,130,246,0.5)]"
            >
              Explore
              <ArrowRight className="w-4 h-4" />
            </Button>
          </div>

          {error && (
            <p className="text-red-400/80 text-xs pl-1 text-left">{error}</p>
          )}
        </div>

        {/* config chips */}
        <div className="flex flex-wrap justify-center gap-2">
          {/* depth chip */}
          <div className="relative" ref={depthRef}>
            <button
              onClick={() => {
                setDepthOpen(!depthOpen);
                setPagesOpen(false);
              }}
              className="flex items-center gap-2 px-4 py-2 rounded-xl border border-border bg-card hover:bg-muted hover:border-muted-foreground/30 text-muted-foreground hover:text-foreground transition-all text-xs font-medium"
            >
              <Layers className="w-3.5 h-3.5" />
              Depth: <span className="text-foreground">{depth}</span>
            </button>
            {depthOpen && (
                <div className="absolute top-full left-0 mt-2 w-28 bg-card border border-border rounded-xl shadow-2xl shadow-black/60 z-20 py-1.5 overflow-hidden">
                {DEPTH_OPTIONS.map((d) => (
                  <button
                    key={d}
                    onClick={() => {
                      setDepth(d);
                      setDepthOpen(false);
                    }}
                    className={`w-full px-4 py-2 text-left text-xs font-medium transition-colors hover:bg-muted ${
                      d === depth ? "text-primary" : "text-muted-foreground"
                    }`}
                  >
                    {d} {d === depth && "✓"}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* max pages chip */}
          <div className="relative" ref={pagesRef}>
            <button
              onClick={() => {
                setPagesOpen(!pagesOpen);
                setDepthOpen(false);
              }}
              className="flex items-center gap-2 px-4 py-2 rounded-xl border border-border bg-card hover:bg-muted hover:border-muted-foreground/30 text-muted-foreground hover:text-foreground transition-all text-xs font-medium"
            >
              <FileText className="w-3.5 h-3.5" />
              Max pages: <span className="text-foreground">{maxPages}</span>
            </button>
            {pagesOpen && (
                <div className="absolute top-full left-0 mt-2 w-36 bg-card border border-border rounded-xl shadow-2xl shadow-black/60 z-20 py-1.5 overflow-hidden">
                {PAGE_OPTIONS.map((p) => (
                  <button
                    key={p}
                    onClick={() => {
                      setMaxPages(p);
                      setPagesOpen(false);
                    }}
                    className={`w-full px-4 py-2 text-left text-xs font-medium transition-colors hover:bg-muted ${
                      p === maxPages ? "text-primary" : "text-muted-foreground"
                    }`}
                  >
                    {p} pages {p === maxPages && "✓"}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* robots chip */}
          <button
            onClick={toggleRobots}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl border transition-all text-xs font-medium ${
              respectRobots
                ? "border-border bg-card hover:bg-muted hover:border-muted-foreground/30 text-muted-foreground hover:text-foreground"
                : "border-amber-500/30 bg-amber-500/5 text-amber-400 hover:bg-amber-500/10"
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            Respect robots.txt:
            <span
              className={respectRobots ? "text-foreground" : "text-amber-400"}
            >
              {respectRobots ? "Yes" : "No"}
            </span>
          </button>
        </div>

        {/* feature row */}
        <div className="flex flex-wrap justify-center items-center gap-x-4 gap-y-2 text-muted-foreground/50 text-xs">
          <span className="flex items-center gap-1.5">
            <Zap className="w-3 h-3" />
            High Performance
          </span>
          <span className="w-1 h-1 rounded-full bg-muted-foreground/30" />
          <span className="flex items-center gap-1.5">
            <Network className="w-3 h-3" />
            Real-time Mapping
          </span>
          <span className="w-1 h-1 rounded-full bg-muted-foreground/30" />
          <span className="flex items-center gap-1.5">
            <Shield className="w-3 h-3" />
            Private Analysis
          </span>
        </div>
      </div>

    </main>
  );
}
