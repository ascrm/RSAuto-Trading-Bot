import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useSystemStore } from "@/stores/useSystemStore";
import type { MarketType, WatchlistGroup, WatchlistItem, WatchlistSymbolRef } from "@/types/market";
import { DEFAULT_WATCHLIST_GROUP_ID, DEFAULT_WATCHLIST_GROUP_NAME } from "@/utils/constants";
import { normalizeBinanceSymbol } from "@/utils/format";

export { DEFAULT_WATCHLIST_GROUP_ID, DEFAULT_WATCHLIST_GROUP_NAME };

const MAX_GROUPS = 20;
const MAX_GROUP_ITEMS = 100;

export type WatchlistSyncHandler = (groups: WatchlistGroup[]) => Promise<void>;

let syncHandler: WatchlistSyncHandler | null = null;
let syncQueue: Promise<void> = Promise.resolve();

export function setWatchlistSyncHandler(handler: WatchlistSyncHandler | null): void {
  syncHandler = handler;
}

function cloneGroups(groups: WatchlistGroup[]): WatchlistGroup[] {
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    isDefault: Boolean(g.isDefault),
    items: g.items.map((ref) => ({ symbol: ref.symbol, market: ref.market })),
  }));
}

function enqueueSync(
  groups: WatchlistGroup[],
  onStatus: (error: string | null) => void
): void {
  if (useSystemStore.getState().mockMode || !syncHandler) return;
  const payload = cloneGroups(groups);
  const handler = syncHandler;
  syncQueue = syncQueue
    .catch(() => undefined)
    .then(async () => {
      try {
        await handler(payload);
        onStatus(null);
      } catch (err) {
        onStatus(err instanceof Error ? err.message : "同步自选分组失败");
      }
    });
}

function normalizeGroups(rawGroups: WatchlistGroup[]): WatchlistGroup[] {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  let defaultFound = false;
  const out: WatchlistGroup[] = [];

  for (const raw of rawGroups) {
    const isDefault =
      !defaultFound && (raw.id === DEFAULT_WATCHLIST_GROUP_ID || Boolean(raw.isDefault));
    let id = raw.id.trim();
    let name = raw.name.trim();
    if (isDefault) {
      defaultFound = true;
      id = DEFAULT_WATCHLIST_GROUP_ID;
      name = DEFAULT_WATCHLIST_GROUP_NAME;
    } else {
      if (!name || name.length > 12) continue;
      if (!id || id === DEFAULT_WATCHLIST_GROUP_ID || seenIds.has(id)) {
        id = makeGroupId();
      }
    }
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) continue;
    seenIds.add(id);
    seenNames.add(nameKey);

    const seenPairs = new Set<string>();
    const items: WatchlistSymbolRef[] = [];
    for (const ref of raw.items ?? []) {
      const symbol = normalizeBinanceSymbol(ref.symbol);
      const market: MarketType = ref.market === "spot" ? "spot" : "futures";
      const key = `${market}:${symbol}`;
      if (!symbol || seenPairs.has(key)) continue;
      if (items.length >= MAX_GROUP_ITEMS) break;
      seenPairs.add(key);
      items.push({ symbol, market });
    }
    out.push({ id, name, isDefault, items });
  }

  if (!defaultFound) {
    out.unshift({
      id: DEFAULT_WATCHLIST_GROUP_ID,
      name: DEFAULT_WATCHLIST_GROUP_NAME,
      isDefault: true,
      items: [],
    });
  }
  return out;
}

function deriveItems(groups: WatchlistGroup[]): WatchlistItem[] {
  const seen = new Set<string>();
  const out: WatchlistItem[] = [];
  for (const g of groups) {
    for (const ref of g.items) {
      const key = `${ref.market}:${ref.symbol}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        symbol: ref.symbol,
        market: ref.market,
        label: "",
        tagIds: [],
        addedAtTs: 0,
      });
    }
  }
  return out;
}

function makeGroupId(): string {
  const rand = Math.random().toString(16).slice(2, 8);
  return `grp_${Date.now().toString(36)}_${rand}`;
}

export interface GroupMutationResult {
  ok: boolean;
  error?: string;
  group?: WatchlistGroup;
}

export interface SymbolRemovalLocation {
  groupId: string;
  index: number;
}

export interface ToggleDefaultFavoriteResult {
  added: boolean;
  removedFrom: SymbolRemovalLocation[];
}

interface WatchlistState {
  groups: WatchlistGroup[];
  items: WatchlistItem[];
  activeGroupId: string;
  mockGroups: WatchlistGroup[];
  hydrated: boolean;
  syncError: string | null;
  setActiveGroupId: (id: string) => void;
  hydrateGroups: (rawGroups: WatchlistGroup[]) => void;
  loadMockCache: (fallbackMockGroups?: WatchlistGroup[]) => void;
  retrySync: () => void;
  addSymbolToGroup: (groupId: string, symbol: string, market: MarketType) => boolean;
  removeSymbolFromGroup: (
    groupId: string,
    symbol: string,
    market: MarketType
  ) => { removed: boolean; index: number };
  restoreSymbolToGroup: (
    groupId: string,
    symbol: string,
    market: MarketType,
    index?: number
  ) => void;
  toggleDefaultFavorite: (symbol: string, market: MarketType) => ToggleDefaultFavoriteResult;
  restoreMultiGroupFavorite: (
    symbol: string,
    market: MarketType,
    locations: SymbolRemovalLocation[]
  ) => void;
  reorderSymbolInGroup: (groupId: string, fromIndex: number, toIndex: number) => void;
  createGroup: (rawName: string) => GroupMutationResult;
  renameGroup: (groupId: string, rawName: string) => GroupMutationResult;
  moveGroup: (groupId: string, direction: "up" | "down") => void;
  reorderGroups: (fromIndex: number, toIndex: number) => void;
  deleteGroup: (groupId: string) => GroupMutationResult;
}

const emptyDefaultGroups: WatchlistGroup[] = [
  {
    id: DEFAULT_WATCHLIST_GROUP_ID,
    name: DEFAULT_WATCHLIST_GROUP_NAME,
    isDefault: true,
    items: [],
  },
];

export const useWatchlistStore = create<WatchlistState>()(
  persist(
    (set, get) => {
      const reportSyncError = (error: string | null) => {
        set({ syncError: error });
      };

      const commit = (nextGroups: WatchlistGroup[], nextActiveGroupId?: string) => {
        const cleanGroups = normalizeGroups(nextGroups);
        const cleanItems = deriveItems(cleanGroups);
        const candidateActive = nextActiveGroupId ?? get().activeGroupId;
        const resolvedActive = cleanGroups.some((g) => g.id === candidateActive)
          ? candidateActive
          : DEFAULT_WATCHLIST_GROUP_ID;

        if (useSystemStore.getState().mockMode) {
          set({
            groups: cleanGroups,
            items: cleanItems,
            activeGroupId: resolvedActive,
            mockGroups: cloneGroups(cleanGroups),
            hydrated: true,
            syncError: null,
          });
        } else {
          set({
            groups: cleanGroups,
            items: cleanItems,
            activeGroupId: resolvedActive,
            hydrated: true,
          });
          enqueueSync(cleanGroups, reportSyncError);
        }
      };

      const applyMockGroups = (raw: WatchlistGroup[]) => {
        const cleanGroups = normalizeGroups(cloneGroups(raw));
        const cleanItems = deriveItems(cleanGroups);
        const curActive = get().activeGroupId;
        const resolvedActive = cleanGroups.some((g) => g.id === curActive)
          ? curActive
          : DEFAULT_WATCHLIST_GROUP_ID;
        set({
          groups: cleanGroups,
          items: cleanItems,
          activeGroupId: resolvedActive,
          mockGroups: cloneGroups(cleanGroups),
          hydrated: true,
          syncError: null,
        });
      };

      return {
        groups: emptyDefaultGroups,
        items: [],
        activeGroupId: DEFAULT_WATCHLIST_GROUP_ID,
        mockGroups: [],
        hydrated: false,
        syncError: null,

        setActiveGroupId: (id) => {
          const { groups } = get();
          if (groups.some((g) => g.id === id)) {
            set({ activeGroupId: id });
          }
        },

        hydrateGroups: (rawGroups) => {
          const cleanGroups = normalizeGroups(rawGroups);
          const cleanItems = deriveItems(cleanGroups);
          const curActive = get().activeGroupId;
          const resolvedActive = cleanGroups.some((g) => g.id === curActive)
            ? curActive
            : DEFAULT_WATCHLIST_GROUP_ID;
          set({
            groups: cleanGroups,
            items: cleanItems,
            activeGroupId: resolvedActive,
            hydrated: true,
            syncError: null,
          });
        },

        loadMockCache: (fallbackMockGroups) => {
          const existing = get().mockGroups;
          if (existing.length > 0) {
            applyMockGroups(existing);
            return;
          }
          if (fallbackMockGroups && fallbackMockGroups.length > 0) {
            applyMockGroups(fallbackMockGroups);
            return;
          }
          void import("@/api/mock/mockData").then(({ MOCK_WATCHLIST_GROUPS }) => {
            if (!useSystemStore.getState().mockMode) return;
            const current = get().mockGroups;
            applyMockGroups(current.length > 0 ? current : MOCK_WATCHLIST_GROUPS);
          });
        },

        retrySync: () => {
          if (useSystemStore.getState().mockMode) return;
          enqueueSync(get().groups, reportSyncError);
        },

        addSymbolToGroup: (groupId, symbol, market) => {
          const normSym = normalizeBinanceSymbol(symbol);
          const { groups } = get();
          const target = groups.find((g) => g.id === groupId);
          if (!target) return false;
          if (target.items.some((r) => r.symbol === normSym && r.market === market)) {
            return false;
          }
          if (target.items.length >= MAX_GROUP_ITEMS) return false;
          const next = groups.map((g) =>
            g.id === groupId
              ? { ...g, items: [...g.items, { symbol: normSym, market }] }
              : g
          );
          commit(next);
          return true;
        },

        removeSymbolFromGroup: (groupId, symbol, market) => {
          const normSym = normalizeBinanceSymbol(symbol);
          const { groups } = get();
          const target = groups.find((g) => g.id === groupId);
          if (!target) return { removed: false, index: -1 };
          const index = target.items.findIndex((r) => r.symbol === normSym && r.market === market);
          if (index < 0) return { removed: false, index: -1 };
          const next = groups.map((g) =>
            g.id === groupId
              ? { ...g, items: g.items.filter((_, i) => i !== index) }
              : g
          );
          commit(next);
          return { removed: true, index };
        },

        restoreSymbolToGroup: (groupId, symbol, market, index) => {
          const normSym = normalizeBinanceSymbol(symbol);
          const { groups } = get();
          const target = groups.find((g) => g.id === groupId);
          if (!target) return;
          if (target.items.some((r) => r.symbol === normSym && r.market === market)) return;
          const items = [...target.items];
          const insertAt =
            index !== undefined && index >= 0 && index <= items.length ? index : items.length;
          items.splice(insertAt, 0, { symbol: normSym, market });
          commit(groups.map((g) => (g.id === groupId ? { ...g, items } : g)));
        },

        toggleDefaultFavorite: (symbol, market) => {
          const normSym = normalizeBinanceSymbol(symbol);
          const { groups } = get();
          const locations: SymbolRemovalLocation[] = [];
          for (const g of groups) {
            const idx = g.items.findIndex((r) => r.symbol === normSym && r.market === market);
            if (idx >= 0) {
              locations.push({ groupId: g.id, index: idx });
            }
          }
          if (locations.length > 0) {
            const next = groups.map((g) => ({
              ...g,
              items: g.items.filter((r) => !(r.symbol === normSym && r.market === market)),
            }));
            commit(next);
            return { added: false, removedFrom: locations };
          }
          const next = groups.map((g) =>
            g.id === DEFAULT_WATCHLIST_GROUP_ID
              ? { ...g, items: [...g.items, { symbol: normSym, market }] }
              : g
          );
          commit(next);
          return { added: true, removedFrom: [] };
        },

        restoreMultiGroupFavorite: (symbol, market, locations) => {
          const normSym = normalizeBinanceSymbol(symbol);
          const { groups } = get();
          const locMap = new Map(locations.map((loc) => [loc.groupId, loc.index]));
          const next = groups.map((g) => {
            if (!locMap.has(g.id)) return g;
            if (g.items.some((r) => r.symbol === normSym && r.market === market)) return g;
            const items = [...g.items];
            const rawIdx = locMap.get(g.id) ?? items.length;
            const insertAt = rawIdx >= 0 && rawIdx <= items.length ? rawIdx : items.length;
            items.splice(insertAt, 0, { symbol: normSym, market });
            return { ...g, items };
          });
          commit(next);
        },

        reorderSymbolInGroup: (groupId, fromIndex, toIndex) => {
          if (fromIndex === toIndex) return;
          const { groups } = get();
          const target = groups.find((g) => g.id === groupId);
          if (!target) return;
          if (
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= target.items.length ||
            toIndex >= target.items.length
          ) {
            return;
          }
          const items = [...target.items];
          const [moved] = items.splice(fromIndex, 1);
          items.splice(toIndex, 0, moved);
          commit(groups.map((g) => (g.id === groupId ? { ...g, items } : g)));
        },

        createGroup: (rawName) => {
          const name = rawName.trim();
          if (!name) return { ok: false, error: "分组名称不能为空" };
          if (name.length > 12) return { ok: false, error: "分组名称须为 1–12 个字符" };
          const { groups } = get();
          if (groups.length >= MAX_GROUPS) return { ok: false, error: `最多支持 ${MAX_GROUPS} 个分组` };
          if (groups.some((g) => g.name.toLowerCase() === name.toLowerCase())) {
            return { ok: false, error: "分组名称已存在" };
          }
          const newGroup: WatchlistGroup = {
            id: makeGroupId(),
            name,
            isDefault: false,
            items: [],
          };
          commit([...groups, newGroup], newGroup.id);
          return { ok: true, group: newGroup };
        },

        renameGroup: (groupId, rawName) => {
          const name = rawName.trim();
          if (!name) return { ok: false, error: "分组名称不能为空" };
          if (name.length > 12) return { ok: false, error: "分组名称须为 1–12 个字符" };
          const { groups } = get();
          const target = groups.find((g) => g.id === groupId);
          if (!target) return { ok: false, error: "未找到该分组" };
          if (target.isDefault || target.id === DEFAULT_WATCHLIST_GROUP_ID) {
            return { ok: false, error: `「${DEFAULT_WATCHLIST_GROUP_NAME}」分组不支持重命名` };
          }
          if (groups.some((g) => g.id !== groupId && g.name.toLowerCase() === name.toLowerCase())) {
            return { ok: false, error: "分组名称已存在" };
          }
          commit(groups.map((g) => (g.id === groupId ? { ...g, name } : g)));
          return { ok: true };
        },

        moveGroup: (groupId, direction) => {
          const { groups } = get();
          const idx = groups.findIndex((g) => g.id === groupId);
          if (idx < 0) return;
          const swapIdx = direction === "up" ? idx - 1 : idx + 1;
          if (swapIdx < 0 || swapIdx >= groups.length) return;
          const next = [...groups];
          const [moved] = next.splice(idx, 1);
          next.splice(swapIdx, 0, moved);
          commit(next);
        },

        reorderGroups: (fromIndex, toIndex) => {
          if (fromIndex === toIndex) return;
          const { groups } = get();
          if (fromIndex < 0 || toIndex < 0 || fromIndex >= groups.length || toIndex >= groups.length) {
            return;
          }
          const next = [...groups];
          const [moved] = next.splice(fromIndex, 1);
          next.splice(toIndex, 0, moved);
          commit(next);
        },

        deleteGroup: (groupId) => {
          const { groups, activeGroupId } = get();
          const target = groups.find((g) => g.id === groupId);
          if (!target) return { ok: false, error: "未找到该分组" };
          if (target.isDefault || target.id === DEFAULT_WATCHLIST_GROUP_ID) {
            return { ok: false, error: `「${DEFAULT_WATCHLIST_GROUP_NAME}」分组不可删除` };
          }
          const next = groups.filter((g) => g.id !== groupId);
          const nextActive =
            activeGroupId === groupId ? DEFAULT_WATCHLIST_GROUP_ID : activeGroupId;
          commit(next, nextActive);
          return { ok: true };
        },
      };
    },
    {
      name: "quant-terminal-watchlist-v2",
      partialize: (state) => ({
        mockGroups: state.mockGroups,
        activeGroupId: state.activeGroupId,
      }),
    }
  )
);
