import React, { useState, useMemo, useEffect } from "react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
} from "recharts";
import {
  ChevronDown,
  ChevronUp,
  ArrowUpRight,
  ArrowDownRight,
  ArrowRight,
  PieChart as PieIcon,
  Star,
  LayoutList,
  Gauge,
  TrendingUp,
  Filter,
} from "lucide-react";

// ---- Platform tokens ----
const PLATFORMS = {
  Discord: { color: "#5865F2" },
  Reddit: { color: "#FF4500" },
  Instagram: { color: "#FF0069" },
  "Instagram Channels": { color: "#D300C5" },
  X: { color: "#000000" },
  "X Communities": { color: "#808080" },
  TikTok: { color: "#25F4EE" },
};

// ---- Platform display order + classification ----
const PLAT_ORDER = ["Discord", "Reddit", "Instagram", "Instagram Channels", "X", "X Communities", "TikTok"];
const MEMBER_PLATFORMS = new Set(["Discord", "Reddit", "X Communities", "Instagram Channels"]);

// ---- Design tokens ----
const CARD = "bg-white rounded-[var(--rad)]";

// ---- Cloudflare Worker proxy ----
const WORKER_URL = "https://fanintel.smudgy-mute2q.workers.dev";

// ---- Google Sheets config ----
const SHEET_ID = "2PACX-1vRX8lP3Nb-LWMmUoTtHDHihOX-SkhFMUXoQJIuinbUhctXSjgJ1CCI9NvO1MQZKdgy9jtG33DgrOtre";
const sheetTabs = (name: string) => ({ network: `${name} (Fan Community)`, pages: `${name} (Fan Pages)` });

// ---- LocalStorage cache utilities ----
const CACHE_MS = { sheets: 86_400_000 };

function getCached<T>(key: string, ttl: number): { data: T; ts: number } | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.ts > ttl) return null;
    return parsed;
  } catch {
    return null;
  }
}

function setCached(key: string, data: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify({ data, ts: Date.now() }));
  } catch { /* ignore quota/disabled errors */ }
}

// ---- CSV fetch + parse utilities ----
function parseCSVText(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuote = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '"') {
      if (inQuote && next === '"') { cell += '"'; i++; }
      else inQuote = !inQuote;
    } else if (ch === "," && !inQuote) {
      row.push(cell.trim()); cell = "";
    } else if ((ch === "\n" || ch === "\r") && !inQuote) {
      if (ch === "\r" && next === "\n") i++;
      row.push(cell.trim());
      if (row.some((c) => c !== "")) rows.push(row);
      row = []; cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell || row.length > 0) { row.push(cell.trim()); if (row.some((c) => c !== "")) rows.push(row); }
  return rows;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function decodeJsString(str: string): string {
  return str
    .replace(/\\x([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

async function fetchGidMap(pubId: string): Promise<Record<string, string>> {
  const url = `${WORKER_URL}/sheets?pubId=${pubId}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`pubhtml HTTP ${res.status}`);
  const html = await res.text();
  const gids: Record<string, string> = {};

  const anchorRe = /href="[^"]*[?&]gid=(\d+)[^"]*"[^>]*>\s*([^<]+?)\s*<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(html)) !== null) {
    const name = decodeHtmlEntities(m[2].trim());
    if (name) gids[name] = m[1];
  }
  if (Object.keys(gids).length > 0) return gids;

  const jsRe = /name:\s*["']([^"']+)["'][^}]*gid=(\d+)/g;
  while ((m = jsRe.exec(html)) !== null) gids[decodeJsString(m[1].trim())] = m[2];
  if (Object.keys(gids).length > 0) return gids;

  const jsonRe = /"name":\s*"([^"]+)"[^}]*"gid":\s*(\d+)/g;
  while ((m = jsonRe.exec(html)) !== null) gids[decodeJsString(decodeHtmlEntities(m[1].trim()))] = m[2];
  if (Object.keys(gids).length > 0) return gids;

  console.warn("[sheets] GID extraction failed. HTML sample:", html.substring(0, 2000));
  return gids;
}

async function fetchSheetByGid(pubId: string, gid: string): Promise<string[][]> {
  const url = `${WORKER_URL}/sheets?pubId=${pubId}&gid=${gid}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseCSVText(await res.text());
}

function parseDateToYearMonth(raw: string): string | null {
  const s = raw.trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  const iso = s.match(/^(\d{4})-(\d{2})-\d{2}$/);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const us = s.match(/^(\d{1,2})\/\d{1,2}\/(\d{4})$/);
  if (us) return `${us[2]}-${us[1].padStart(2, "0")}`;
  const my = s.match(/^(\d{1,2})\/(\d{4})$/);
  if (my) return `${my[2]}-${my[1].padStart(2, "0")}`;
  const MONTHS: Record<string, string> = {
    jan:"01",feb:"02",mar:"03",apr:"04",may:"05",jun:"06",
    jul:"07",aug:"08",sep:"09",oct:"10",nov:"11",dec:"12",
  };
  const mon = s.match(/^([A-Za-z]+)\s+(\d{4})$/);
  if (mon) {
    const m = MONTHS[mon[1].toLowerCase().slice(0, 3)];
    if (m) return `${mon[2]}-${m}`;
  }
  return null;
}

function subtractMonths(yearMonth: string, n: number): string {
  const [y, m] = yearMonth.split("-").map(Number);
  const total = y * 12 + (m - 1) - n;
  const cy = Math.floor(total / 12);
  const cm = (total % 12) + 1;
  return `${cy}-${String(cm).padStart(2, "0")}`;
}

const SKIP_PLATFORMS = new Set(["Total", "total", "TOTAL", "Grand Total"]);

function parseNetworkTab(rows: string[][]) {
  const dataRows = rows.slice(1).filter((r) => r.length >= 3 && r[0] && r[1]);
  const dateMap: Map<string, Record<string, number>> = new Map();
  for (const row of dataRows) {
    const platform = row[0].trim();
    if (SKIP_PLATFORMS.has(platform)) continue;
    const date = parseDateToYearMonth(row[1]);
    const followers = parseInt(row[2].replace(/[^\d]/g, ""), 10);
    if (!platform || !date || isNaN(followers)) continue;
    if (!dateMap.has(date)) dateMap.set(date, {});
    dateMap.get(date)![platform] = followers;
  }
  const sortedDates = Array.from(dateMap.keys()).sort();
  const history = sortedDates.map((date) => ({ date, ...dateMap.get(date)! }));
  // delta is like-for-like: a platform not tracked last month is flagged isNew
  // and contributes 0, so newly tracked audiences don't count as growth.
  const platforms: Record<string, { value: number; delta: number; isNew: boolean }> = {};
  if (history.length > 0) {
    const latest = history[history.length - 1];
    const prev = history.length >= 2 ? history[history.length - 2] : null;
    for (const [key, val] of Object.entries(latest)) {
      if (key === "date") continue;
      const value = val as number;
      const tracked = !!prev && typeof prev[key] === "number";
      platforms[key] = { value, delta: tracked ? value - (prev![key] as number) : 0, isNew: !!prev && !tracked };
    }
  }
  const totalValue = Object.values(platforms).reduce((s, p) => s + p.value, 0);
  const totalDelta = Object.values(platforms).reduce((s, p) => s + p.delta, 0);
  return { history, platforms, totals: { value: totalValue, delta: totalDelta } };
}

function parsePagesTab(rows: string[][]) {
  return rows
    .slice(1)
    .filter((r) => r.length >= 4 && r[0] && r[1])
    .map((row) => ({
      platform: row[0].trim(),
      name: row[1].trim(),
      link: row[2]?.trim() || "",
      followers: parseInt(row[3]?.replace(/[^\d]/g, "") || "0", 10),
      latest: row[4]?.trim() || "",
      managed: row[5]?.trim().toLowerCase() === "true",
    }))
    .filter((p) => !isNaN(p.followers));
}

// ---- Artist roster (names/slugs only — all data comes from Sheets) ----
const STATIC_ARTISTS = [
  { slug: "apollored1", name: "ApolloRed1" },
  { slug: "destin-laurel", name: "Destin Laurel" },
  { slug: "destroy-lonely", name: "Destroy Lonely" },
  { slug: "hxg", name: "HXG" },
  { slug: "jim-legxacy", name: "Jim Legxacy" },
  { slug: "ken-carson", name: "Ken Carson" },
  { slug: "nettspend", name: "Nettspend" },
  { slug: "opium", name: "Opium" },
  { slug: "pierre-bourne", name: "Pi'erre Bourne" },
  { slug: "playboi-carti", name: "Playboi Carti" },
  { slug: "pz", name: "Pz'" },
  { slug: "rema", name: "Rema" },
  { slug: "untiljapan", name: "untiljapan" },
  { slug: "2hollis", name: "2hollis" },
];


const fmt = (n) => { if (n === undefined || n === null) return "—"; const abs = Math.abs(n); if (abs >= 1_000_000) return (n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 2) + "M"; if (abs >= 10_000) return (n / 1_000).toFixed(0) + "K"; if (abs >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, "") + "K"; return n.toLocaleString(); };
const fmtFull = (n) => (n ?? 0).toLocaleString();
// Percentage display: 1 decimal (trailing .0 dropped); values that would round
// to 0.0 expand until a significant digit shows (e.g. 0.02). Sign not included.
const fmtPct = (n) => { const abs = Math.abs(n); if (abs === 0) return "0"; if (abs >= 0.05) return n.toFixed(1).replace(/\.0$/, ""); for (let d = 2; d <= 6; d++) { if (/[1-9]/.test(n.toFixed(d).split(".")[1] ?? "")) return n.toFixed(d); } return n.toFixed(6); };

// Measure the rendered width (px) of a chart axis tick label using a hidden
// span styled exactly like the ticks (`.fng-axis` uppercase + 0.05em spacing,
// 11px/600 Satoshi). Real DOM layout captures the true font metrics, so this
// stays accurate where canvas measureText under-reports.
let _measureEl: HTMLSpanElement | null = null;
const axisLabelWidth = (text: string): number => {
  const upper = text.toUpperCase();
  if (typeof document === "undefined") return upper.length * 8; // SSR fallback
  if (!_measureEl) {
    _measureEl = document.createElement("span");
    _measureEl.style.cssText =
      "position:absolute;left:-9999px;top:-9999px;visibility:hidden;white-space:nowrap;" +
      "font-family:'SF Pro Text',-apple-system,BlinkMacSystemFont,ui-sans-serif,system-ui,sans-serif;" +
      "font-size:11px;font-weight:500;letter-spacing:0.05em;text-transform:uppercase;";
    document.body.appendChild(_measureEl);
  }
  _measureEl.textContent = upper;
  return _measureEl.getBoundingClientRect().width;
};

// YAxis width that fits the widest formatted tick label: the label itself plus
// the 10px tickMargin and a small left gutter so nothing touches the card edge.
const axisWidthFor = (values: number[]): number =>
  Math.ceil(Math.max(0, ...values.map((v) => axisLabelWidth(fmt(v))))) + 18;

// "Nice" 5-tick scale [0 .. rounded max] for a given data maximum.
const niceTicks = (maxVal: number): number[] => {
  const rawStep = Math.max(1, maxVal) / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const step = ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10].find((f) => f >= norm) ?? 10) * mag;
  return [0, step, step * 2, step * 3, step * 4];
};
const fmtPageDate = (s: string) => { const [m, d, y] = s.split("/").map(Number); const mon = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m - 1]; return y === new Date().getFullYear() ? `${mon} ${d}` : `${mon} ${d}, ${y}`; };
const monthLabel = (ym) => { const [y, m] = ym.split("-"); return new Date(parseInt(y), parseInt(m) - 1, 1).toLocaleString("en", { month: "short", year: "numeric" }); };

function platformShareData(artist) {
  return Object.entries(artist.platforms).map(([name, v]) => ({ name, value: v.value, fill: PLATFORMS[name]?.color || "#888" })).sort((a, b) => b.value - a.value);
}
// Month-over-month change counted like-for-like: a platform contributes only
// when it was tracked in both months, so starting to track a platform doesn't
// read as growth. Platforms first tracked in `row` are returned in `added`.
function monthChange(prev, row, plats) {
  const deltas = [];
  const added = [];
  for (const p of plats) {
    if (typeof row[p] !== "number") continue;
    if (typeof prev[p] !== "number") { added.push(p); continue; }
    deltas.push({ name: p, delta: row[p] - prev[p], fill: PLATFORMS[p]?.color || "#888" });
  }
  return { net: deltas.reduce((s, d) => s + d.delta, 0), deltas, added };
}

function monthlyVelocity(history, plats) {
  if (history.length < 2) return [];
  const latestYear = history[history.length - 1].date.slice(0, 4);
  const firstIdx = history.findIndex((r) => r.date >= `${latestYear}-01`);
  const startIdx = Math.max(0, (firstIdx === -1 ? history.length - 1 : firstIdx) - 1);
  const recent = history.slice(startIdx);
  return recent.slice(1).map((row, i) => {
    const { net, deltas, added } = monthChange(recent[i], row, plats);
    return {
      date: row.date,
      net,
      deltas: deltas.sort((a, b) => b.delta - a.delta),
      added: added.map((p) => ({ name: p, fill: PLATFORMS[p]?.color || "#888" })),
    };
  });
}

// ---- Components ----

// Filled SF-style diagonal arrows (arrow.up.forward / arrow.down.forward),
// tinted via currentColor. Used for the delta indicator inside pills.
function ArrowUpForward({ size = 12, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14.7974 14.419" fill="currentColor" stroke="currentColor" strokeWidth={0.5} strokeLinejoin="round" strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M0.27467 14.148C0.635999 14.4996 1.13405 14.5191 1.50514 14.148L11.4172 4.24565L13.4094 2.09722C13.7415 1.76519 13.7415 1.32573 13.4192 1.01323C13.0969 0.690967 12.6477 0.681202 12.3255 1.01323L10.177 3.00542L0.27467 12.9175C-0.0964233 13.2886-0.0866577 13.7867 0.27467 14.148ZM12.6575 7.2144L12.6575 10.8179C12.6575 11.2867 13.0676 11.7066 13.5462 11.7066C14.0149 11.7066 14.4348 11.316 14.4348 10.7789L14.4251 0.964405C14.4251 0.397999 14.054 0.0171393 13.4778 0.0171393L3.65358 0.0171393C3.1067 0.0171393 2.73561 0.427296 2.73561 0.896046C2.73561 1.3648 3.15553 1.76519 3.61451 1.76519L7.01295 1.76519L12.8919 1.56987Z" />
    </svg>
  );
}

function ArrowDownForward({ size = 12, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14.7974 14.4629" fill="currentColor" stroke="currentColor" strokeWidth={0.5} strokeLinejoin="round" strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M0.27467 0.332031C-0.0866577 0.683594-0.0964233 1.19141 0.27467 1.55273L10.177 11.4746L12.3255 13.4668C12.6477 13.7891 13.0969 13.7891 13.4192 13.4668C13.7415 13.1445 13.7415 12.7051 13.4094 12.3828L11.4172 10.2344L1.50514 0.332031C1.13405-0.0390625 0.635999-0.0195312 0.27467 0.332031ZM12.6575 7.26562L12.8919 12.9004L7.01295 12.7051L3.61451 12.7051C3.15553 12.7051 2.73561 13.1055 2.73561 13.5742C2.73561 14.043 3.1067 14.4629 3.65358 14.4629L13.4778 14.4629C14.054 14.4629 14.4251 14.0723 14.4251 13.5156L14.4348 3.69141C14.4348 3.16406 14.0149 2.76367 13.5462 2.76367C13.0676 2.76367 12.6575 3.19336 12.6575 3.65234Z" />
    </svg>
  );
}

function DeltaPill({ value, isNew = false }: { value: number | null | undefined; isNew?: boolean }) {
  if (value === null || value === undefined)
    return <span className="text-muted text-xs font-semibold">—</span>;
  if (isNew || value === 0)
    return (
      <span className="inline-flex items-center leading-none font-semibold tabular-nums rounded-full bg-[#f0f0f3] text-muted text-xs px-2.5 py-1">
        {isNew ? "New" : 0}
      </span>
    );
  const up = value > 0;
  return (
    <span className={`inline-flex items-center gap-1 leading-none font-semibold tabular-nums rounded-full text-xs px-2.5 py-1 ${up ? "bg-[#e8f5ea] text-pos" : "bg-[#fdecea] text-neg"}`}>
      {up ? "+" : ""}{fmtFull(value)}
      {up
        ? <ArrowUpForward size={8} className="shrink-0" />
        : <ArrowDownForward size={8} className="shrink-0" />}
    </span>
  );
}

const iconFor = (slug: string) => `./icons/${slug}.png`;

function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload || !payload.length) return null;
  const rows = payload
    .filter((p) => p.value !== null && p.value !== undefined)
    .slice()
    .sort((a, b) => b.value - a.value);
  if (!rows.length) return null;
  return (
    <div className="bg-white rounded-[var(--rad)] p-3.5 min-w-[184px]" style={{ boxShadow: "0 0 0 0.5px rgba(0,0,0,0.04), 0 1px 2px rgba(0,0,0,0.04), 0 8px 24px -6px rgba(0,0,0,0.12), 0 24px 56px -16px rgba(0,0,0,0.16)" }}>
      <div className="text-[11px] font-medium uppercase tracking-wider text-muted mb-3">
        {label && typeof label === "string" && label.includes("-") ? monthLabel(label) : label}
      </div>
      <div className="flex flex-col gap-2">
        {rows.map((p) => (
          <div key={p.dataKey || p.name} className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: p.color || p.fill }} />
            <span className="text-[14px] font-normal text-primary flex-1 whitespace-nowrap">{p.name}</span>
            <span className="text-[14px] font-semibold tabular-nums text-primary ml-6">{fmtFull(p.value)}</span>
          </div>
        ))}
        {rows.length > 1 && (
          <div className="flex items-center gap-2.5 pt-2 mt-0.5">
            <span className="w-2.5 h-2.5 shrink-0" />
            <span className="text-[14px] font-semibold text-primary flex-1">Total</span>
            <span className="text-[14px] font-bold tabular-nums text-primary ml-6">{fmtFull(rows.reduce((s, p) => s + (p.value || 0), 0))}</span>
          </div>
        )}
      </div>
    </div>
  );
}


// ---- Main dashboard ----

export default function FanDashboard() {
  const [selectedSlug, setSelectedSlug] = useState(STATIC_ARTISTS[0].slug);
  const [hiddenPlats, setHiddenPlats] = useState(new Set());
  const [yearRange, setYearRange] = useState("all");
  const [pagesPlatform, setPagesPlatform] = useState("Discord");
  const [pagesDropdownOpen, setPagesDropdownOpen] = useState(false);
  const [platDropdownOpen, setPlatDropdownOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [showStarredOnly, setShowStarredOnly] = useState(false);
  const [pagesSort, setPagesSort] = useState<{ key: "name" | "followers" | "latest"; dir: "asc" | "desc" }>({ key: "followers", dir: "desc" });
  const pagesListRef = React.useRef<HTMLDivElement>(null);
  const [pagesScrollable, setPagesScrollable] = useState(false);
  const [sbThumb, setSbThumb] = useState({ top: 0, height: 0, show: false });
  const sbDrag = React.useRef<{ startY: number; startScroll: number } | null>(null);
  const firstRowRef = React.useRef<HTMLDivElement>(null);
  const chartRowRef = React.useRef<HTMLDivElement>(null);
  const [sheetsData, setSheetsData] = useState<Record<string, any>>({});
  const [sheetsLoading, setSheetsLoading] = useState(true);
  const [syncedAt, setSyncedAt] = useState<Date | null>(null);
  const [, setNowTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setNowTick((t) => t + 1), 60000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadSnapshot(): Promise<boolean> {
      try {
        const res = await fetch(`./data.json`, { cache: "no-store" });
        if (!res.ok) return false;
        const json = await res.json();
        if (!json?.artists || Object.keys(json.artists).length === 0) return false;
        if (cancelled) return true;
        setSheetsData(json.artists);
        setSyncedAt(json.syncedAt ? new Date(json.syncedAt) : null);
        setSheetsLoading(false);
        return true;
      } catch {
        return false;
      }
    }

    async function loadFallback() {
      const cached = getCached<Record<string, any>>("fanIntel_sheets", CACHE_MS.sheets);
      if (cached) {
        if (cancelled) return;
        setSheetsData(cached.data);
        setSyncedAt(new Date(cached.ts));
        setSheetsLoading(false);
        return;
      }

      let gidMap: Record<string, string> = {};
      try {
        gidMap = await fetchGidMap(SHEET_ID);
      } catch (err) {
        console.error("[sheets] Could not read GID map:", err);
        setSheetsLoading(false);
        return;
      }
      if (cancelled) return;

      const results: Record<string, any> = {};
      await Promise.all(
        STATIC_ARTISTS.map(async (a) => {
          const tabs = sheetTabs(a.name);
          const networkGid = gidMap[tabs.network];
          const pagesGid = gidMap[tabs.pages];
          if (!networkGid || !pagesGid) {
            console.warn(`[sheets] ${a.name}: tab not found in GID map.`);
            return;
          }
          try {
            const [networkRows, pagesRows] = await Promise.all([
              fetchSheetByGid(SHEET_ID, networkGid),
              fetchSheetByGid(SHEET_ID, pagesGid),
            ]);
            const { history, platforms, totals } = parseNetworkTab(networkRows);
            const pages = parsePagesTab(pagesRows);
            results[a.slug] = { history, platforms, totals, pages };
          } catch (err) {
            console.warn(`[sheets] ${a.name}:`, err);
          }
        })
      );

      if (cancelled) return;
      if (Object.keys(results).length > 0) {
        setSheetsData(results);
        setSyncedAt(new Date());
        setCached("fanIntel_sheets", results);
      }
      setSheetsLoading(false);
    }

    loadSnapshot().then((ok) => {
      if (!ok && !cancelled) {
        loadFallback().catch((err) => {
          console.error("[sheets] fallback failed:", err);
          if (!cancelled) setSheetsLoading(false);
        });
      }
    });

    return () => { cancelled = true; };
  }, []);

  const artists = useMemo(
    () => STATIC_ARTISTS.map((a) => ({
      slug: a.slug,
      name: a.name,
      totals: { value: 0, delta: 0 },
      platforms: {},
      pages: [],
      ...(sheetsData[a.slug] || {}),
    })),
    [sheetsData]
  );

  const artist = artists.find((a) => a.slug === selectedSlug)!;

  useEffect(() => {
    setHiddenPlats(new Set());
  }, [selectedSlug]);

  const fullHistory = useMemo(
    () => sheetsData[selectedSlug]?.history || [],
    [sheetsData, selectedSlug]
  );

  const history = useMemo(() => {
    if (yearRange === "all") return fullHistory;
    const latest = fullHistory.length > 0 ? fullHistory[fullHistory.length - 1].date : "";
    const latestYear = latest.slice(0, 4);
    if (yearRange === "ytd") return fullHistory.filter((r) => r.date >= `${latestYear}-01`);
    if (yearRange === "12m") return fullHistory.filter((r) => r.date >= subtractMonths(latest, 12));
    if (yearRange === "6m") return fullHistory.filter((r) => r.date >= subtractMonths(latest, 6));
    if (yearRange === "3m") return fullHistory.filter((r) => r.date >= subtractMonths(latest, 3));
    return fullHistory.filter((r) => r.date.startsWith(yearRange));
  }, [fullHistory, yearRange]);

  // The growth chart shows every platform ever tracked for this artist, so a
  // platform that stopped being tracked keeps its line up to its last month.
  const chartPlats = useMemo(
    () => PLAT_ORDER.filter((p) => fullHistory.some((row) => typeof row[p] === "number")),
    [fullHistory]
  );

  const rangeStats = useMemo(() => {
    if (history.length < 2) return null;
    const first = history[0];
    const last = history[history.length - 1];
    // Start/end totals compare today's platforms so the arrow isn't dragged
    // down by platforms that later stopped being tracked.
    const plats = Object.keys(artist.platforms);
    const startTotal = plats.reduce((s, p) => s + (first[p] || 0), 0);
    const endTotal = plats.reduce((s, p) => s + (last[p] || 0), 0);
    // Net growth and best month sum like-for-like monthly changes across every
    // platform ever tracked, matching velocity: a platform counts only in months
    // it was tracked in both, so starting or stopping tracking isn't growth/loss.
    // The % is against everything tracked at the start of the range.
    const allStart = chartPlats.reduce((s, p) => s + ((first[p] as number) || 0), 0);
    let net = 0;
    let bestMonth = null;
    let bestGain = -Infinity;
    for (let i = 1; i < history.length; i++) {
      const gain = monthChange(history[i - 1], history[i], chartPlats).net;
      net += gain;
      if (gain > bestGain) { bestGain = gain; bestMonth = history[i].date; }
    }
    const pct = allStart > 0 ? ((net / allStart) * 100) : 0;
    return { startTotal, endTotal, net, pct, bestMonth, bestGain };
  }, [history, artist, chartPlats]);

  const orderedPlats = PLAT_ORDER.filter((p) => artist.platforms[p] !== undefined);

  // Non-stacked line chart data: blank out each platform's leading zeros so its
  // line begins cleanly at launch instead of running along 0 then spiking up.
  const chartHistory = useMemo(() => {
    const firstIdx: Record<string, number> = {};
    chartPlats.forEach((p) => { firstIdx[p] = history.findIndex((d) => ((d[p] as number) || 0) > 0); });
    return history.map((row, i) => {
      const next: any = { date: row.date };
      chartPlats.forEach((p) => { next[p] = firstIdx[p] === -1 || i < firstIdx[p] ? null : ((row[p] as number) || null); });
      return next;
    });
  }, [history, chartPlats]);

  const velocityData = useMemo(() => monthlyVelocity(fullHistory, chartPlats), [fullHistory, chartPlats]);

  const yScale = useMemo(() => {
    const active = chartPlats.filter((p) => !hiddenPlats.has(p));
    const maxVal = Math.max(1, ...history.map((d) => Math.max(0, ...active.map((p) => (d[p] as number) || 0))));
    const ticks = niceTicks(maxVal);
    return { ticks, max: ticks[ticks.length - 1] };
  }, [chartPlats, hiddenPlats, artist, history]);

  // Axis-label widths are measured against the Satoshi web font. Until it
  // loads, measureText falls back to a narrower system font and under-reserves
  // space, so recompute once fonts are ready.
  const [fontsReady, setFontsReady] = useState(false);
  useEffect(() => {
    const fonts = (document as any).fonts;
    if (fonts?.ready) fonts.ready.then(() => setFontsReady(true));
    else setFontsReady(true);
  }, []);

  // Reserve axis space per artist: base it on the artist's full-history max
  // across all platforms so the width stays stable across range/platform
  // toggles rather than jittering with the current view.
  const growthAxisWidth = useMemo(() => {
    const maxVal = Math.max(1, ...fullHistory.map((d) => Math.max(0, ...chartPlats.map((p) => (d[p] as number) || 0))));
    return axisWidthFor(niceTicks(maxVal));
  }, [fullHistory, chartPlats, fontsReady]);
  // Signed "nice" scale for the velocity bars. Recharts' default auto-domain
  // rounds the max up to a nice number that can leave large headroom (e.g. a
  // ~4.2K max ballooning to a 6K axis). This ceils/floors to the nearest step
  // instead, keeping the tallest bar close to the top edge.
  const velocityScale = useMemo(() => {
    const nets = velocityData.map((d) => d.net);
    const lo = Math.min(0, ...nets);
    const hi = Math.max(0, ...nets);
    const span = Math.max(1, hi - lo);
    const rawStep = span / 4;
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / mag;
    const step = ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10].find((f) => f >= norm) ?? 10) * mag;
    const niceLo = Math.floor(lo / step) * step;
    const niceHi = Math.ceil(hi / step) * step;
    const ticks: number[] = [];
    for (let t = niceLo; t <= niceHi + step * 1e-6; t += step) ticks.push(Math.round(t));
    return { ticks, min: niceLo, max: niceHi };
  }, [velocityData]);

  // Size the axis to the tick labels actually rendered (velocityScale.ticks),
  // not the raw net range — the scale ceils/floors to nice numbers, so the
  // widest label (e.g. "100" from a 95 max) can be wider than any net value.
  const velocityAxisWidth = useMemo(
    () => axisWidthFor(velocityScale.ticks),
    [velocityScale, fontsReady]
  );

  const fpAvailablePlatforms = useMemo(() => {
    const pages = showStarredOnly ? artist.pages.filter((p) => p.managed) : artist.pages;
    const set = new Set(pages.map((p) => p.platform).filter(Boolean));
    return PLAT_ORDER.filter((p) => set.has(p));
  }, [artist.pages, showStarredOnly]);

  const fpEffectivePlatform = fpAvailablePlatforms.includes(pagesPlatform)
    ? pagesPlatform
    : fpAvailablePlatforms.includes("Discord")
    ? "Discord"
    : fpAvailablePlatforms[0] || "Discord";

  const filteredPages = useMemo(() => {
    const pages = artist.pages.filter((p) => p.platform === fpEffectivePlatform && (!showStarredOnly || p.managed));
    const { key, dir } = pagesSort;
    const mul = dir === "asc" ? 1 : -1;
    return pages.sort((a, b) => {
      if (key === "name") {
        const firstAlnum = (s: string) => s.match(/[a-zA-Z0-9]/)?.[0] ?? "";
        const cls = (s: string) => /^[a-zA-Z]/i.test(firstAlnum(s)) ? 0 : 1;
        const ca = cls(a.name), cb = cls(b.name);
        if (ca !== cb) return mul * (ca - cb);
        return mul * a.name.localeCompare(b.name);
      }
      if (key === "followers") return mul * (a.followers - b.followers);
      if (key === "latest") {
        const ta = a.latest ? new Date(a.latest).getTime() : 0;
        const tb = b.latest ? new Date(b.latest).getTime() : 0;
        return mul * (ta - tb);
      }
      return 0;
    });
  }, [artist.pages, fpEffectivePlatform, showStarredOnly, pagesSort]);

  // Widest value/date across every platform of every artist, so the numeric
  // columns keep the same width when switching platforms or artists instead of
  // shifting.
  const fpColSizers = useMemo(() => {
    const all = artists.flatMap((a) => a.pages);
    const pages = showStarredOnly ? all.filter((p) => p.managed) : all;
    // Counts render tabular-nums, so equal-length strings are equal width and
    // the longest one is the widest. Dates carry month names of differing width
    // ("May" is wider than "Jun"), so length can't rank them — lay out every
    // distinct date instead and let the browser pick the widest.
    const widest = (vals: string[]) => vals.reduce((a, b) => (b.length > a.length ? b : a), "");
    return {
      followers: widest(pages.map((p) => fmtFull(p.followers))),
      latest: [...new Set(pages.map((p) => (p.latest ? fmtPageDate(p.latest) : "—")))],
    };
  }, [artists, showStarredOnly]);

  const fpEntityPlural = fpEffectivePlatform === "Discord" ? "servers"
    : fpEffectivePlatform === "Reddit" ? "subreddits"
    : fpEffectivePlatform === "Instagram Channels" ? "channels"
    : fpEffectivePlatform === "X Communities" ? "communities"
    : "pages";
  const fpEntitySingular = fpEffectivePlatform === "Discord" ? "server"
    : fpEffectivePlatform === "Reddit" ? "subreddit"
    : fpEffectivePlatform === "Instagram Channels" ? "channel"
    : fpEffectivePlatform === "X Communities" ? "community"
    : "page";

  const SB_INSET = 22; // px inset top & bottom for the custom scrollbar track

  const updateScrollbar = React.useCallback(() => {
    const el = pagesListRef.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    const trackH = clientHeight - SB_INSET * 2;
    const scrollable = scrollHeight > clientHeight + 4 && trackH > 24;
    setPagesScrollable(scrollHeight > clientHeight + 4);
    if (!scrollable) { setSbThumb((s) => (s.show ? { ...s, show: false } : s)); return; }
    const thumbH = Math.max(28, (clientHeight / scrollHeight) * trackH);
    const maxScroll = scrollHeight - clientHeight;
    const frac = maxScroll > 0 ? scrollTop / maxScroll : 0;
    const top = SB_INSET + frac * (trackH - thumbH);
    setSbThumb({ top, height: thumbH, show: true });
  }, []);

  useEffect(() => {
    const el = pagesListRef.current;
    if (!el) return;
    updateScrollbar();
    const ro = new ResizeObserver(updateScrollbar);
    ro.observe(el);
    return () => ro.disconnect();
  }, [filteredPages, fpEffectivePlatform, showStarredOnly, updateScrollbar]);

  // Cap the chart row at the height of the first row of panels (floored at the
  // 480px tooltip minimum) so the two chart panels grow to balance with the top
  // row but never exceed it. Published as a CSS var consumed only at lg+ (the grid
  // layout); below lg the chart panels keep stacking at their own min height.
  React.useLayoutEffect(() => {
    const first = firstRowRef.current;
    const chart = chartRowRef.current;
    if (!first || !chart) return;
    const apply = () => {
      const h = first.getBoundingClientRect().height;
      chart.style.setProperty("--first-row-h", `${Math.max(480, Math.round(h))}px`);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(first);
    return () => ro.disconnect();
  }, [sheetsLoading, sheetsData, selectedSlug]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const el = pagesListRef.current;
      if (!el || !sbDrag.current) return;
      const trackH = el.clientHeight - SB_INSET * 2;
      const thumbH = Math.max(28, (el.clientHeight / el.scrollHeight) * trackH);
      const maxScroll = el.scrollHeight - el.clientHeight;
      const dy = e.clientY - sbDrag.current.startY;
      const deltaScroll = (dy / (trackH - thumbH)) * maxScroll;
      el.scrollTop = sbDrag.current.startScroll + deltaScroll;
    };
    const onUp = () => { sbDrag.current = null; document.body.style.userSelect = ""; };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); };
  }, []);

  const togglePlat = (p) => {
    const next = new Set(hiddenPlats);
    if (next.has(p)) { next.delete(p); }
    else {
      const visibleCount = chartPlats.filter((x) => !next.has(x)).length;
      if (visibleCount <= 1) return;
      next.add(p);
    }
    setHiddenPlats(next);
  };

  // Show only `p`; if `p` is already the only one shown, show everything again.
  const soloPlat = (p) => {
    const isSolo = chartPlats.every((x) => x === p || hiddenPlats.has(x)) && !hiddenPlats.has(p);
    setHiddenPlats(isSolo ? new Set() : new Set(chartPlats.filter((x) => x !== p)));
  };

  const syncLabel = sheetsLoading
    ? "Syncing…"
    : syncedAt
    ? (() => {
        const mins = Math.floor((Date.now() - syncedAt.getTime()) / 60000);
        if (mins < 60) return `Synced ${mins || "<1"}m ago`;
        return `Synced ${Math.floor(mins / 60)}h ago`;
      })()
    : "Live";

  const hasData = Object.keys(sheetsData).length > 0;

  if (sheetsLoading || !hasData) {
    return (
      <div className="flex h-screen overflow-hidden bg-[#f5f5f7]" style={{ fontFamily: "'SF Pro Text', -apple-system, BlinkMacSystemFont, ui-sans-serif, system-ui, sans-serif" }}>
        <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <header className="px-[var(--pad)] pt-[var(--pad)] pb-[var(--pad)] flex items-center justify-end gap-4 shrink-0">
            <div className="flex items-center gap-[var(--pad)]">
              <div className="h-12 w-[130px] rounded-full bg-white" />
              <div className="h-12 w-[140px] rounded-full bg-white" />
            </div>
          </header>
          <div className="flex-1 min-h-0 px-[var(--pad)] overflow-y-auto">
            <div className="flex flex-col gap-[var(--pad)] pb-[22px] min-h-full">
            <div className="grid grid-cols-12 gap-[var(--pad)] items-stretch">
              <div className="col-span-12 lg:col-span-6 bg-white rounded-[var(--rad)] p-[var(--pad)]">
                <div className="mt-[var(--vlg)] mb-[var(--vlg)]" style={{ height: 36 }} />
                {[...Array(6)].map((_, i, arr) => (
                  <div key={i} className={i === arr.length - 1 ? "pt-[var(--vsm)]" : "py-[var(--vsm)]"} style={{ height: i === arr.length - 1 ? 36 : 50 }} />
                ))}
              </div>
              <div className="col-span-12 lg:col-span-3 min-h-[440px] lg:min-h-0 bg-white rounded-[var(--rad)]" />
              <div className="col-span-12 lg:col-span-3 flex flex-col gap-[var(--pad)]">
                <div className="flex-1 min-h-[140px] bg-white rounded-[var(--rad)]" />
                <div className="flex-1 min-h-[140px] bg-white rounded-[var(--rad)]" />
              </div>
            </div>
            <div className="grid grid-cols-12 gap-[var(--pad)] items-stretch">
              <div className="col-span-12 lg:col-span-8 min-h-[480px] bg-white rounded-[var(--rad)]" />
              <div className="col-span-12 lg:col-span-4 min-h-[480px] bg-white rounded-[var(--rad)]" />
            </div>
          </div>
          </div>
        </main>
      </div>
    );
  }

  // ---- Render ----
  return (
    <div
      className="flex h-screen overflow-hidden text-primary"
      style={{ fontFamily: "'SF Pro Text', -apple-system, BlinkMacSystemFont, ui-sans-serif, system-ui, sans-serif" }}
    >
      <style>{`
        .recharts-cartesian-axis-tick text { fill: #86868b; font-variant-numeric: tabular-nums; }
        .fng-axis .recharts-cartesian-axis-tick text { text-transform: uppercase; letter-spacing: 0.05em; }
        .recharts-cartesian-grid line { stroke: #e5e5ea; }
        button, [role="button"], a, select { cursor: pointer; }
        .no-scrollbar { scrollbar-width: none; }
        .no-scrollbar::-webkit-scrollbar { display: none; }
      `}</style>


      {/* ---- Main ---- */}
      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">

        {/* Header */}
        <header className="px-[var(--pad)] pt-[var(--pad)] pb-[var(--pad)] flex items-center justify-end gap-4 shrink-0">
          <div className="flex items-center gap-[var(--pad)] shrink-0 relative">
            {/* Sync status */}
            <div className="flex items-center gap-2.5 h-12 px-4 rounded-full bg-white text-[14px] font-normal text-primary">
              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${sheetsLoading ? "bg-[#ff9f0a]" : "bg-[#34c759] animate-pulse"}`} />
              <span className="leading-none">{syncLabel}</span>
            </div>

            {/* Artist switcher */}
            <div>
              {switcherOpen && (
                <div className="fixed inset-0 z-40 bg-black/10" onClick={() => setSwitcherOpen(false)} />
              )}
              <button
                onClick={() => { setPagesDropdownOpen(false); setPlatDropdownOpen(false); setSwitcherOpen((o) => !o); }}
                className="relative z-50 flex items-center gap-2.5 h-12 pl-1.5 pr-3 rounded-full bg-white hover:bg-[#ebebed] transition cursor-pointer"
              >
                <div className="w-9 h-9 rounded-full overflow-hidden shrink-0 bg-[#f0f0f3] flex items-center justify-center font-bold text-primary text-sm">
                  <img
                    src={iconFor(artist.slug)}
                    alt={artist.name}
                    className="w-full h-full object-cover"
                    onError={(e) => {
                      const el = e.target as HTMLImageElement;
                      el.style.display = "none";
                      if (el.parentElement) el.parentElement.textContent = artist.name.charAt(0);
                    }}
                  />
                </div>
                <div className="text-left leading-tight min-w-0">
                  <div className="text-[14px] font-normal text-primary truncate max-w-[150px]">{artist.name}</div>
                </div>
                <ChevronDown size={16} className={`text-muted transition-transform ${switcherOpen ? "rotate-180" : ""}`} />
              </button>

              {switcherOpen && (
                <div className="absolute left-0 right-0 top-full mt-2 z-50 bg-white rounded-[var(--rad)] p-1.5 max-h-[70vh] overflow-y-auto" style={{ scrollbarWidth: "thin" }}>
                  {artists.map((a) => {
                    const active = a.slug === selectedSlug;
                    return (
                      <button
                        key={a.slug}
                        onClick={() => { setSelectedSlug(a.slug); setSwitcherOpen(false); }}
                        className={`w-full flex items-center gap-2.5 py-1.5 px-2 rounded-xl transition text-left cursor-pointer ${active ? "bg-[#f5f5f7]" : "hover:bg-[#f5f5f7]"}`}
                      >
                        <div className="w-9 h-9 rounded-full overflow-hidden shrink-0 bg-[#f0f0f3] flex items-center justify-center font-bold text-xs text-primary">
                          <img
                            src={iconFor(a.slug)}
                            alt={a.name}
                            className="w-full h-full object-cover"
                            onError={(e) => {
                              const el = e.target as HTMLImageElement;
                              el.style.display = "none";
                              if (el.parentElement) el.parentElement.textContent = a.name.charAt(0);
                            }}
                          />
                        </div>
                        <span className="flex-1 min-w-0 text-[14px] font-normal text-primary truncate">{a.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Content */}
        <div className="flex-1 min-h-0 px-[var(--pad)] overflow-y-auto">
          {/* Inner wrapper carries the bottom padding so it survives scrolling
              (a scroll container's own padding-bottom is dropped by some browsers). */}
          <div className="flex flex-col gap-[var(--pad)] pb-[22px] min-h-full">

          {/* Top row: Reach Network + Fan Page Tracker + Fastest Movers */}
          <div ref={firstRowRef} className="grid grid-cols-12 gap-[var(--pad)] items-stretch">
          {/* Follower Network — combined platform totals + share */}
          {orderedPlats.length > 0 && (
            <div className={`col-span-12 lg:col-span-6 ${CARD} p-[var(--pad)] min-h-0 overflow-y-auto overflow-x-hidden`}>
              <div className="flex items-center gap-2.5">
                <PieIcon size={20} className="text-primary shrink-0" strokeWidth={2.25} />
                <h2 className="text-[14px] font-semibold text-primary whitespace-nowrap leading-none">Fan Community Reach</h2>
              </div>
              <div
                className="mt-[var(--vlg)] mb-[var(--vlg)] grid gap-x-[var(--cgap)] gap-y-[var(--vsm)]"
                style={{ gridTemplateColumns: "max-content max-content", justifyContent: "start" }}
              >
                <div className="text-[11px] font-medium uppercase tracking-wider text-muted leading-none">Total Reach</div>
                <div className="text-[11px] font-medium uppercase tracking-wider text-muted leading-none">Last Month</div>
                <div className="flex items-center h-[14px] text-[14px] font-semibold tabular-nums text-primary leading-none">{fmtFull(artist.totals.value)}</div>
                <div className="flex items-center h-[14px]"><DeltaPill value={artist.totals.delta} /></div>
              </div>

              {/* Per-platform ranked table with in-row share bars */}
              <div
                className="grid items-center gap-x-[var(--cgap)]"
                style={{ gridTemplateColumns: "max-content max-content max-content minmax(0,1fr) max-content" }}
              >
                <div
                  className="grid items-center gap-x-[var(--cgap)] pb-0 leading-none text-[11px] font-medium uppercase tracking-wider text-muted"
                  style={{ gridColumn: "1 / -1", gridTemplateColumns: "subgrid" }}
                >
                  <span>Platform</span>
                  <span className="text-right">Reach</span>
                  <span className="text-right">Last Month</span>
                  <span>Audience Share</span>
                  <span className="text-right">%</span>
                </div>
                {platformShareData(artist).map((d, i, arr) => {
                  const pd = artist.platforms[d.name];
                  const pctNum = artist.totals.value > 0 ? (d.value / artist.totals.value) * 100 : 0;
                  const pct = fmtPct(pctNum);
                  return (
                    <div
                      key={d.name}
                      className={`grid items-center gap-x-[var(--cgap)] ${i === arr.length - 1 ? "pt-[var(--vsm)]" : "py-[var(--vsm)]"}`}
                      style={{ gridColumn: "1 / -1", gridTemplateColumns: "subgrid" }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: d.fill }} />
                        <span className="text-[14px] font-normal text-primary whitespace-nowrap leading-none">{d.name}</span>
                      </div>
                      <span className="text-right text-[14px] font-semibold tabular-nums text-primary leading-none">{fmtFull(d.value)}</span>
                      <div className="flex justify-end items-center h-[14px]">{pd ? <DeltaPill value={pd.delta} isNew={pd.isNew} /> : null}</div>
                      <div className="h-2.5 rounded-full bg-[#f5f5f7] overflow-hidden">
                        <div className="h-full rounded-full" style={{ width: `${pctNum}%`, background: d.fill }} />
                      </div>
                      <span className="text-right text-[14px] font-semibold tabular-nums text-primary leading-none">{pct}%</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

            {/* Fan Page Tracker */}
            <div className="col-span-12 lg:col-span-3 relative min-h-[440px] lg:min-h-0">
            <div className={`absolute inset-0 ${CARD} flex flex-col overflow-hidden`}>
              <div className="px-[var(--pad)] pt-[var(--pad)] pb-[var(--vlg)] shrink-0 relative">
                <div className="flex items-center gap-2.5">
                  <LayoutList size={20} className="text-primary shrink-0" strokeWidth={2.25} />
                  <h2 className="text-[14px] font-semibold text-primary whitespace-nowrap leading-none">Fan Page Tracker</h2>
                </div>
                <div className="absolute top-[var(--pad)] right-[var(--pad)] flex items-center gap-[var(--vsm)]">
                  <button
                    onClick={() => setShowStarredOnly((o) => !o)}
                    className={`w-[34px] h-[34px] rounded-full flex items-center justify-center transition cursor-pointer ${
                      showStarredOnly ? "bg-[#FFF8E1]" : "bg-[#f5f5f7] hover:bg-[#ebebed]"
                    }`}
                    title="Show starred only"
                  >
                    <Star size={15} className={showStarredOnly ? "fill-[#FFCC00] text-[#FFCC00]" : "text-muted"} />
                  </button>
                  <div className="relative">
                    {pagesDropdownOpen && (
                      <div className="fixed inset-0 z-10" onClick={() => setPagesDropdownOpen(false)} />
                    )}
                    <button
                      onClick={() => { setSwitcherOpen(false); setPlatDropdownOpen(false); setPagesDropdownOpen((o) => !o); }}
                      className="relative z-20 flex items-center gap-2 h-[34px] pl-3 pr-2.5 rounded-full bg-[#f5f5f7] hover:bg-[#ebebed] transition cursor-pointer"
                    >
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: PLATFORMS[fpEffectivePlatform]?.color ?? "#8e8e93" }} />
                      <span className="text-[14px] font-normal text-primary whitespace-nowrap leading-none">{fpEffectivePlatform}</span>
                      <ChevronDown size={14} className="text-muted" />
                    </button>
                    {pagesDropdownOpen && (
                      <div className="absolute right-0 top-full mt-2 z-20 bg-white rounded-[var(--rad)] p-1.5 min-w-[200px]" style={{ boxShadow: "0 0 0 0.5px rgba(0,0,0,0.04), 0 1px 2px rgba(0,0,0,0.04), 0 8px 24px -6px rgba(0,0,0,0.12), 0 24px 56px -16px rgba(0,0,0,0.16)" }}>
                        {fpAvailablePlatforms.map((plat) => (
                          <button
                            key={plat}
                            onClick={() => {
                              setPagesPlatform(plat);
                              setPagesDropdownOpen(false);
                              if (pagesListRef.current) pagesListRef.current.scrollTop = 0;
                            }}
                            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[14px] font-normal transition cursor-pointer ${plat === fpEffectivePlatform ? "text-primary bg-[#f5f5f7] hover:bg-[#ebebed]" : "text-muted hover:bg-[#f5f5f7]"}`}
                          >
                            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: PLATFORMS[plat]?.color ?? "#8e8e93" }} />
                            <span className="leading-none">{plat}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="relative flex-1 min-h-0">
              <div
                ref={pagesListRef}
                className={`h-full overflow-y-auto overscroll-contain no-scrollbar pl-[var(--pad)] pb-[var(--vsm)] ${pagesScrollable ? "pr-[50px]" : "pr-[var(--pad)]"}`}
                onScroll={updateScrollbar}
              >
                {filteredPages.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-center text-[13px] text-muted">
                    {showStarredOnly
                      ? `No starred ${fpEffectivePlatform} ${fpEntityPlural}`
                      : `No ${fpEffectivePlatform} ${fpEntityPlural} tracked yet`}
                  </div>
                ) : (() => {
                  const unit = MEMBER_PLATFORMS.has(fpEffectivePlatform) ? "Members" : "Followers";
                  const entityCount = `${filteredPages.length} ${filteredPages.length === 1 ? fpEntitySingular : fpEntityPlural}`;
                  return (
                    <div className="grid grid-cols-[1fr_auto_auto] gap-x-[var(--cgap)]">
                      <div
                        aria-hidden
                        className="h-0 overflow-hidden invisible grid gap-x-[var(--cgap)]"
                        style={{ gridColumn: "1 / -1", gridTemplateColumns: "subgrid" }}
                      >
                        <div />
                        {(["Followers", "Last Post"] as const).map((label, ci) => (
                          <div key={label} className="flex flex-col items-end">
                            <span className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider whitespace-nowrap">
                              <span className="w-3 shrink-0" />
                              {label}
                            </span>
                            {(ci === 0 ? [fpColSizers.followers] : fpColSizers.latest).map((v) => (
                              <span key={v} className="text-[14px] font-semibold tabular-nums whitespace-nowrap">
                                {v}
                              </span>
                            ))}
                          </div>
                        ))}
                      </div>
                      <div className="sticky top-0 z-10 bg-white grid items-center gap-x-[var(--cgap)] pb-0 leading-none -mx-2.5 px-2.5 -translate-y-px" style={{ gridColumn: "1 / -1", gridTemplateColumns: "subgrid" }}>
                        {(["name", "followers", "latest"] as const).map((col, ci) => {
                          const labels = [entityCount, unit, "Last Post"];
                          const active = pagesSort.key === col;
                          const Arrow = pagesSort.dir === "asc" ? ChevronUp : ChevronDown;
                          const arrowSlot = (
                            <span className="w-3 flex justify-center shrink-0">
                              {active && <Arrow size={13} strokeWidth={2.75} className="text-primary" />}
                            </span>
                          );
                          return (
                            <button
                              key={col}
                              onClick={() => setPagesSort((s) => s.key === col ? { key: col, dir: s.dir === "asc" ? "desc" : "asc" } : { key: col, dir: col === "name" ? "asc" : "desc" })}
                              className={`flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider whitespace-nowrap transition-colors cursor-pointer ${active ? "text-primary" : "text-muted hover:text-primary"} ${ci > 0 ? "justify-end" : ""}`}
                            >
                              {ci > 0 && arrowSlot}
                              <span>{labels[ci]}</span>
                              {ci === 0 && arrowSlot}
                            </button>
                          );
                        })}
                      </div>
                      {filteredPages.map((p, i) => {
                        const Tag = p.link ? "a" : "div";
                        return (
                          <Tag
                            key={p.link || `${p.platform}-${p.name}-${i}`}
                            {...(p.link ? { href: p.link, target: "_blank", rel: "noopener noreferrer" } : {})}
                            className="grid items-center gap-x-[var(--cgap)] py-[var(--vsm)] no-underline rounded-xl px-2.5 -mx-2.5 hover:bg-[#f5f5f7] transition-colors"
                            style={{ gridColumn: "1 / -1", gridTemplateColumns: "subgrid" }}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="text-[14px] font-normal text-primary truncate leading-none pb-[4px] -mb-[4px]">{p.name}</span>
                              {p.managed && <Star size={12} className="shrink-0 text-[#FFCC00] fill-[#FFCC00]" />}
                            </div>
                            <span className="text-right text-[14px] font-semibold tabular-nums text-primary leading-none">{fmtFull(p.followers)}</span>
                            <span className="text-right text-[14px] font-semibold tabular-nums text-primary whitespace-nowrap leading-none">{p.latest ? fmtPageDate(p.latest) : "\u2014"}</span>
                          </Tag>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
              {sbThumb.show && (
                <>
                  <div className="absolute right-[22px] top-[22px] bottom-[22px] w-[6px] rounded-full bg-[#f5f5f7]" />
                  <div
                    className="absolute right-[22px] w-[6px] rounded-full bg-[#86868b] hover:bg-[#6e6e73] active:bg-[#5b5b60] transition-colors cursor-pointer"
                    style={{ top: sbThumb.top, height: sbThumb.height }}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      const el = pagesListRef.current;
                      if (!el) return;
                      sbDrag.current = { startY: e.clientY, startScroll: el.scrollTop };
                      document.body.style.userSelect = "none";
                    }}
                  />
                </>
              )}
              </div>
            </div>
            </div>

            {/* Fastest Movers — split into top gainers / biggest drops */}
            <div className="col-span-12 lg:col-span-3 flex flex-col gap-[var(--pad)]">
              {[
                { title: "Top Gains", icon: ArrowUpRight, list: artists.slice().filter((a) => a.totals.delta > 0).sort((a, b) => b.totals.delta - a.totals.delta).slice(0, 3), kind: "gains" },
                { title: "Top Drops", icon: ArrowDownRight, list: artists.slice().filter((a) => a.totals.delta < 0).sort((a, b) => a.totals.delta - b.totals.delta).slice(0, 3), kind: "drops" },
              ].map((grp) => {
                const Icon = grp.icon;
                return (
                  <div key={grp.title} className={`${CARD} p-[var(--pad)] flex flex-col overflow-hidden`}>
                    <div className="flex items-center gap-2.5 shrink-0 mb-[var(--vlg)]">
                      <Icon size={20} className="text-primary shrink-0" strokeWidth={2.25} />
                      <h2 className="text-[14px] font-semibold text-primary whitespace-nowrap leading-none">{grp.title}</h2>
                    </div>
                    {grp.list.length > 0 && (
                      <div className="flex items-center justify-between shrink-0 pb-[var(--vsm)] text-[11px] font-medium uppercase tracking-wider text-muted leading-none">
                        <span>Artist</span>
                        <span>Last Month</span>
                      </div>
                    )}
                    <div className="flex flex-col gap-[var(--pad)]">
                      {grp.list.length === 0 ? (
                        <div className="text-center text-[13px] text-muted py-4">No {grp.kind} last month</div>
                      ) : grp.list.map((a) => (
                          <div key={a.slug} className="w-full flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full overflow-hidden shrink-0 bg-[#f0f0f3] flex items-center justify-center font-bold text-xs text-primary">
                              <img
                                src={iconFor(a.slug)}
                                alt={a.name}
                                className="w-full h-full object-cover"
                                onError={(e) => {
                                  const el = e.target as HTMLImageElement;
                                  el.style.display = "none";
                                  if (el.parentElement) el.parentElement.textContent = a.name.charAt(0);
                                }}
                              />
                            </div>
                            <span className="flex-1 text-[14px] font-normal text-primary truncate">{a.name}</span>
                            <DeltaPill value={a.totals.delta} />
                          </div>
                        ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Lower row: Fan Community Growth + Velocity */}
          <div ref={chartRowRef} className="grid grid-cols-12 gap-[var(--pad)] items-stretch lg:h-[var(--first-row-h,480px)]">
            {/* Growth chart */}
            <div className={`col-span-12 lg:col-span-8 ${CARD} flex flex-col overflow-hidden min-h-[480px]`}>
              <div className="px-[var(--pad)] pt-[var(--pad)] pb-[var(--vlg)] shrink-0 relative">
                <div className="flex items-center gap-2.5">
                  <TrendingUp size={20} className="text-primary shrink-0" strokeWidth={2.25} />
                  <h2 className="text-[14px] font-semibold text-primary whitespace-nowrap leading-none">Fan Community Growth</h2>
                </div>
                <div className="absolute top-[var(--pad)] right-[var(--pad)] flex items-center gap-[var(--vsm)]">
                  <div className="flex items-center gap-1 bg-[#f5f5f7] p-1 rounded-full shrink-0">
                    {[
                      { key: "3m", label: "3M" },
                      { key: "6m", label: "6M" },
                      { key: "12m", label: "1Y" },
                      { key: "ytd", label: "YTD" },
                      { key: "all", label: "All" },
                    ].map((opt) => (
                      <button
                        key={opt.key}
                        onClick={() => setYearRange(opt.key)}
                        className={`text-[12px] font-medium px-3 py-1 rounded-full transition-all cursor-pointer ${
                          yearRange === opt.key
                            ? "bg-white text-primary"
                            : "text-muted hover:text-primary"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <div className="relative">
                    {platDropdownOpen && (
                      <div className="fixed inset-0 z-10" onClick={() => setPlatDropdownOpen(false)} />
                    )}
                    <button
                      onClick={() => { setSwitcherOpen(false); setPagesDropdownOpen(false); setPlatDropdownOpen((o) => !o); }}
                      className="relative z-20 w-[34px] h-[34px] rounded-full flex items-center justify-center transition cursor-pointer bg-[#f5f5f7] hover:bg-[#ebebed]"
                      title="Filter platforms"
                    >
                      <Filter size={15} className={hiddenPlats.size > 0 ? "text-primary" : "text-muted"} />
                    </button>
                    {platDropdownOpen && (
                      <div className="absolute right-0 top-full mt-2 z-20 bg-white rounded-[var(--rad)] p-1.5 min-w-[200px]" style={{ boxShadow: "0 0 0 0.5px rgba(0,0,0,0.04), 0 1px 2px rgba(0,0,0,0.04), 0 8px 24px -6px rgba(0,0,0,0.12), 0 24px 56px -16px rgba(0,0,0,0.16)" }}>
                        {chartPlats.map((p) => {
                          const off = hiddenPlats.has(p);
                          const solo = !off && chartPlats.every((x) => x === p || hiddenPlats.has(x));
                          return (
                            <div key={p} className="group relative">
                              <button
                                onClick={() => togglePlat(p)}
                                className={`w-full flex items-center gap-2.5 pl-2.5 pr-14 py-2 rounded-xl text-[14px] font-normal transition cursor-pointer ${off ? "text-muted hover:bg-[#f5f5f7]" : "text-primary hover:bg-[#f5f5f7]"}`}
                                title={off ? `Show ${p}` : `Hide ${p}`}
                              >
                                <span className="w-2.5 h-2.5 rounded-full shrink-0 transition-colors" style={{ background: off ? "#d2d2d7" : PLATFORMS[p].color }} />
                                <span className="leading-none flex-1 text-left whitespace-nowrap">{p}</span>
                              </button>
                              {chartPlats.length > 1 && (
                                <button
                                  onClick={() => soloPlat(p)}
                                  className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2 py-1 rounded-lg text-[12px] font-medium leading-none text-muted hover:text-primary hover:bg-[#ebebed] transition cursor-pointer opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                                  title={solo ? "Show all platforms" : `Show only ${p}`}
                                >
                                  {solo ? "All" : "Only"}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
                <div className="mt-[var(--vlg)] flex items-start gap-4">
                  {rangeStats && (
                    <div className="flex items-start flex-wrap gap-x-[var(--cgap)] gap-y-3 min-w-0">
                      <div>
                        <div className="text-[11px] font-medium uppercase tracking-wider text-muted leading-none mb-[var(--vsm)]">{monthLabel(history[0].date)}</div>
                        <div className="text-[14px] font-semibold tabular-nums text-primary leading-none">{fmtFull(rangeStats.startTotal)}</div>
                      </div>
                      <div className="flex items-center self-stretch -mx-[22px]" aria-hidden="true">
                        <ArrowRight size={16} strokeWidth={2.75} className="text-primary shrink-0" />
                      </div>
                      <div>
                        <div className="text-[11px] font-medium uppercase tracking-wider text-muted leading-none mb-[var(--vsm)]">{monthLabel(history[history.length - 1].date)}</div>
                        <div className="text-[14px] font-semibold tabular-nums text-primary leading-none">{fmtFull(rangeStats.endTotal)}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-medium uppercase tracking-wider text-muted leading-none mb-[var(--vsm)]">Net Growth</div>
                        <div className="flex items-center gap-[var(--vsm)] h-[14px]">
                          <span className="text-[14px] font-semibold tabular-nums text-primary leading-none">{rangeStats.pct >= 0 ? "+" : ""}{fmtPct(rangeStats.pct)}%</span>
                          <DeltaPill value={rangeStats.net} />
                        </div>
                      </div>
                      {rangeStats.bestGain > 0 && (
                        <div>
                          <div className="text-[11px] font-medium uppercase tracking-wider text-muted leading-none mb-[var(--vsm)]">Best Month</div>
                          <div className="flex items-center gap-[var(--vsm)] h-[14px]">
                            <span className="text-[14px] font-semibold tabular-nums text-primary whitespace-nowrap leading-none">{monthLabel(rangeStats.bestMonth)}</span>
                            <DeltaPill value={rangeStats.bestGain} />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Chart area — stacked gradient area */}
              <div className="fng-axis flex-1 min-h-0 pl-[var(--pad)] pr-[var(--pad)] pb-[var(--pad)]">
                {history.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-muted text-sm">No data in the selected range</div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartHistory} margin={{ top: 8, right: 32, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="#e5e5ea" />
                      <XAxis
                        dataKey="date"
                        tickFormatter={monthLabel}
                        interval={Math.max(0, Math.floor(history.length / 8))}
                        axisLine={false}
                        tickLine={false}
                        tickMargin={19}
                        height={36}
                        padding={{ left: 0, right: 0 }}
                        tick={{ fill: "#86868b", fontSize: 11, fontWeight: 500 }}
                      />
                      <YAxis
                        tickFormatter={fmt}
                        axisLine={false}
                        tickLine={false}
                        width={growthAxisWidth}
                        tickMargin={10}
                        ticks={yScale.ticks}
                        domain={[0, yScale.max]}
                        tick={{ fill: "#86868b", fontSize: 11, fontWeight: 500 }}
                      />
                      <Tooltip
                        content={<ChartTooltip />}
                        cursor={{ stroke: "#d2d2d7", strokeDasharray: "3 3" }}
                        wrapperStyle={{ transition: "none" }}
                      />
                      {chartPlats.map((p) => {
                        if (hiddenPlats.has(p)) return null;
                        return (
                          <Line
                            key={p}
                            type="linear"
                            dataKey={p}
                            name={p}
                            stroke={PLATFORMS[p].color}
                            strokeWidth={2}
                            dot={false}
                            activeDot={{ r: 4, strokeWidth: 2, stroke: "white" }}
                            isAnimationActive={false}
                            connectNulls={false}
                          />
                        );
                      })}
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Velocity */}
            <div className={`col-span-12 lg:col-span-4 ${CARD} p-[var(--pad)] flex flex-col overflow-hidden min-h-[480px]`}>
              <div className="flex items-center gap-2.5 shrink-0 mb-[var(--vlg)]">
                <Gauge size={20} className="text-primary shrink-0" strokeWidth={2.25} />
                <h2 className="text-[14px] font-semibold text-primary whitespace-nowrap leading-none">Velocity</h2>
              </div>
              {velocityData.length > 0 && (
                <div
                  className="shrink-0 mb-[var(--vlg)] grid gap-x-[var(--cgap)] gap-y-[var(--vsm)]"
                  style={{ gridTemplateColumns: "max-content max-content", justifyContent: "start" }}
                >
                  <div className="text-[11px] font-medium uppercase tracking-wider text-muted leading-none">Latest Month</div>
                  <div className="text-[11px] font-medium uppercase tracking-wider text-muted leading-none">Positive Months</div>
                  <div className="flex items-center h-[14px]"><DeltaPill value={velocityData[velocityData.length - 1].net} /></div>
                  <div className="flex items-center h-[14px] text-[14px] font-semibold tabular-nums text-primary leading-none">
                    {velocityData.filter((d) => d.net > 0).length}<span>/{velocityData.length}</span>
                  </div>
                </div>
              )}
              <div className="fng-axis flex-1 min-h-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={velocityData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="#e5e5ea" />
                    <XAxis
                      dataKey="date"
                      tickFormatter={(ym) => monthLabel(ym).split(" ")[0]}
                      axisLine={false} tickLine={false} interval={0}
                      tickMargin={19}
                      height={36}
                      padding={{ left: 22, right: 8 }}
                      tick={{ fill: "#86868b", fontSize: 11, fontWeight: 500 }}
                    />
                    <YAxis
                      tickFormatter={fmt} axisLine={false} tickLine={false} width={velocityAxisWidth} tickMargin={10}
                      ticks={velocityScale.ticks}
                      domain={[velocityScale.min, velocityScale.max]}
                      tick={{ fill: "#86868b", fontSize: 11, fontWeight: 500 }}
                    />
                    <Tooltip
                      content={({ active, payload, label }) => {
                        if (!active || !payload?.length) return null;
                        const point = payload[0].payload;
                        const deltas = point?.deltas ?? [];
                        const added = point?.added ?? [];
                        const signed = (v: number) => `${v > 0 ? "+" : ""}${fmtFull(v)}`;
                        return (
                          <div className="bg-white rounded-[var(--rad)] p-3.5 min-w-[184px]" style={{ boxShadow: "0 0 0 0.5px rgba(0,0,0,0.04), 0 1px 2px rgba(0,0,0,0.04), 0 8px 24px -6px rgba(0,0,0,0.12), 0 24px 56px -16px rgba(0,0,0,0.16)" }}>
                            <div className="text-[11px] font-medium uppercase tracking-wider text-muted mb-3">{monthLabel(label)}</div>
                            <div className="flex flex-col gap-2">
                              {deltas.map((d: any) => (
                                <div key={d.name} className="flex items-center gap-2.5">
                                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: d.fill }} />
                                  <span className="text-[14px] font-normal text-primary flex-1 whitespace-nowrap">{d.name}</span>
                                  <span className="text-[14px] font-semibold tabular-nums text-primary ml-6">{signed(d.delta)}</span>
                                </div>
                              ))}
                              {added.map((d: any) => (
                                <div key={d.name} className="flex items-center gap-2.5">
                                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: d.fill }} />
                                  <span className="text-[14px] font-normal text-primary flex-1 whitespace-nowrap">{d.name}</span>
                                  <span className="text-[14px] font-semibold text-muted ml-6">New</span>
                                </div>
                              ))}
                              <div className={`flex items-center gap-2.5 ${deltas.length || added.length ? "pt-2 mt-0.5" : ""}`}>
                                <span className="w-2.5 h-2.5 shrink-0" />
                                <span className="text-[14px] font-semibold text-primary flex-1">Net Change</span>
                                <span className="text-[14px] font-bold tabular-nums text-primary ml-6">{signed(point?.net ?? 0)}</span>
                              </div>
                            </div>
                          </div>
                        );
                      }}
                      cursor={{ fill: "#f5f5f7" }}
                      wrapperStyle={{ transition: "none" }}
                    />
                    <Bar dataKey="net" radius={[18, 18, 0, 0]} isAnimationActive={false}>
                      {velocityData.map((d, i) => (
                        <Cell key={i} fill={d.net >= 0 ? "#248a3d" : "#d70015"} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
          </div>

        </div>
      </main>
    </div>
  );
}