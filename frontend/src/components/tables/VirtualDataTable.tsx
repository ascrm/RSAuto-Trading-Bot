import { useEffect, useMemo, useRef, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { cn } from "@/utils/cn";

export interface ColumnAlignMeta {
  align?: "left" | "right" | "center";
}

export interface VirtualDataTableProps<TData> {
  data: TData[];
  columns: ColumnDef<TData, unknown>[];
  estimateSize?: number;
  heightClassName?: string;
  emptyText?: string;
  selectedRowKey?: string | number | null;
  resetSortKey?: string | number;
  resetScrollKey?: string | number;
  getRowKey?: (row: TData, index: number) => string | number;
  onRowClick?: (row: TData, index: number) => void;
  className?: string;
}

export function VirtualDataTable<TData>({
  data,
  columns,
  estimateSize = 38,
  heightClassName = "h-[420px]",
  emptyText = "暂无数据",
  selectedRowKey = null,
  resetSortKey,
  resetScrollKey,
  getRowKey,
  onRowClick,
  className,
}: VirtualDataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (resetSortKey !== undefined) {
      setSorting([]);
    }
  }, [resetSortKey]);

  useEffect(() => {
    if (resetScrollKey !== undefined && scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [resetScrollKey]);

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const rows = table.getRowModel().rows;
  const headerGroups = table.getHeaderGroups();

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimateSize,
    overscan: 12,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();

  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0;
  const paddingBottom =
    virtualItems.length > 0
      ? totalSize - virtualItems[virtualItems.length - 1].end
      : 0;

  const colCount = useMemo(
    () => headerGroups[0]?.headers.length ?? columns.length,
    [headerGroups, columns.length]
  );

  return (
    <div
      className={cn(
        "relative flex min-h-0 flex-col overflow-hidden rounded border border-line bg-panel",
        className
      )}
    >
      <div
        ref={scrollRef}
        className={cn("min-h-0 w-full flex-1 overflow-auto", heightClassName)}
      >
        <table className="w-full min-w-max border-collapse text-left text-[13px]">
          <thead className="sticky top-0 z-10 bg-elevated text-xs text-muted shadow-[0_1px_0_0_var(--border-base)]">
            {headerGroups.map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const canSort = header.column.getCanSort();
                  const sortDir = header.column.getIsSorted();
                  const align = (header.column.columnDef.meta as ColumnAlignMeta | undefined)?.align;
                  return (
                    <th
                      key={header.id}
                      style={{
                        width: header.column.columnDef.size !== undefined ? header.getSize() : undefined,
                      }}
                      className={cn(
                        "select-none whitespace-nowrap px-3 py-2.5 font-medium",
                        align === "right" && "text-right",
                        align === "center" && "text-center",
                        canSort && "cursor-pointer hover:text-ink"
                      )}
                      onClick={
                        canSort
                          ? header.column.getToggleSortingHandler()
                          : undefined
                      }
                    >
                      <div
                        className={cn(
                          "inline-flex items-center gap-1",
                          align === "right" && "w-full justify-end",
                          align === "center" && "w-full justify-center"
                        )}
                      >
                        {header.isPlaceholder
                          ? null
                          : flexRender(
                              header.column.columnDef.header,
                              header.getContext()
                            )}
                        {canSort &&
                          (sortDir === "asc" ? (
                            <ArrowUp className="h-3 w-3 text-accent" />
                          ) : sortDir === "desc" ? (
                            <ArrowDown className="h-3 w-3 text-accent" />
                          ) : (
                            <ArrowUpDown className="h-3 w-3 opacity-35" />
                          ))}
                      </div>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>

          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={colCount}
                  className="py-12 text-center text-sm text-muted"
                >
                  {emptyText}
                </td>
              </tr>
            ) : (
              <>
                {paddingTop > 0 && (
                  <tr>
                    <td
                      colSpan={colCount}
                      style={{ height: `${paddingTop}px`, padding: 0, border: 0 }}
                    />
                  </tr>
                )}
                {virtualItems.map((vItem) => {
                  const row = rows[vItem.index];
                  const rowKey = getRowKey
                    ? getRowKey(row.original, vItem.index)
                    : row.id;
                  const isSelected =
                    selectedRowKey !== null && selectedRowKey === rowKey;
                  return (
                    <tr
                      key={rowKey}
                      data-index={vItem.index}
                      style={{ height: `${vItem.size}px` }}
                      onClick={
                        onRowClick
                          ? () => onRowClick(row.original, vItem.index)
                          : undefined
                      }
                      className={cn(
                        "border-b border-line/60 transition-colors",
                        onRowClick && "cursor-pointer",
                        isSelected
                          ? "bg-accent/15 text-ink"
                          : "hover:bg-hover/70"
                      )}
                    >
                      {row.getVisibleCells().map((cell) => {
                        const align = (cell.column.columnDef.meta as ColumnAlignMeta | undefined)?.align;
                        return (
                          <td
                            key={cell.id}
                            className={cn(
                              "whitespace-nowrap px-3 py-2",
                              align === "right" && "text-right",
                              align === "center" && "text-center"
                            )}
                          >
                            {flexRender(
                              cell.column.columnDef.cell,
                              cell.getContext()
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                {paddingBottom > 0 && (
                  <tr>
                    <td
                      colSpan={colCount}
                      style={{
                        height: `${paddingBottom}px`,
                        padding: 0,
                        border: 0,
                      }}
                    />
                  </tr>
                )}
              </>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
