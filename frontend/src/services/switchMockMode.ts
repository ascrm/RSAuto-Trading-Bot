import type { QueryClient } from "@tanstack/react-query";
import { fetchTradingSnapshot, fetchWatchlist } from "@/api/endpoints";
import { wsClient } from "@/services/wsClient";
import { useMarketStore } from "@/stores/useMarketStore";
import { useSystemStore } from "@/stores/useSystemStore";
import { useTradingStore } from "@/stores/useTradingStore";
import { useWatchlistStore } from "@/stores/useWatchlistStore";

export function switchMockMode(next: boolean, queryClient: QueryClient): void {
  const sys = useSystemStore.getState();
  const market = useMarketStore.getState();

  sys.setMockMode(next);
  sys.setMockDisconnectMode("ONLINE");
  market.clearTickers();

  if (next) {
    useWatchlistStore.getState().loadMockCache();
  } else {
    void fetchWatchlist()
      .then((res) => {
        if (res.groups && res.groups.length > 0) {
          useWatchlistStore.getState().hydrateGroups(res.groups);
        }
      })
      .catch(() => undefined);
  }

  wsClient.reconnectNow();

  void fetchTradingSnapshot()
    .then((snap) => {
      useTradingStore.getState().applySnapshot(snap);
    })
    .catch(() => undefined);

  void queryClient.invalidateQueries();
}
