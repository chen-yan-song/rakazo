import { Trans, useLingui } from "@lingui/react/macro";
import { PageIcon } from "@rakazo/chat-ui/web";
import type { BotLibraryEntryKind, PageVisibility } from "@rakazo/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  ListSearchInput,
  OptionSelect,
  SectionHeading,
  Spinner,
} from "@rakazo/ui-web";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import {
  AppWindow,
  BookOpen,
  ChevronRight,
  File,
  FileText,
  FileType,
  ImageIcon,
  Link2,
  MoreHorizontal,
  Plus,
  Presentation,
  Sheet,
  Star,
  Video,
} from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import { useOpenPage } from "../../lib/pages/pages";
import { createStoredPreference } from "../../lib/preferences/stored-preference";
import { queryClient, useSpaceQueries } from "../../lib/query/query";
import type { LibraryItem, LibraryKind, LibrarySort } from "./library-items";
import {
  computerItem,
  entryItem,
  fileItem,
  LIBRARY_KINDS,
  libraryView,
  pageItem,
} from "./library-items";

/** 每次向服务端各取这么多页面和文件；「显示更多」再取下一批。 */
const BATCH_SIZE = 60;
/** 面板首页的预览只露出这几条，其余留给完整视图。 */
const PREVIEW_COUNT = 3;
/** 电脑上的文件只翻到这一层，免得把整个家目录展开。 */
const COMPUTER_DEPTH = 1;
/** 目录再多就不翻了：依赖、缓存和版本库翻下去只会淹没 bot 真正产出的文件。 */
const COMPUTER_MAX_DIRS = 20;
const COMPUTER_MAX_FILES = 200;
const COMPUTER_SKIP = new Set([
  "node_modules",
  ".git",
  ".cache",
  ".local",
  ".npm",
  ".pnpm-store",
  ".bun",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  "dist",
  "build",
  "target",
]);

const SORTS: readonly LibrarySort[] = ["date-desc", "date-asc", "name-asc", "name-desc", "type"];

/** 星标只存在本设备上，按「来源:id」记录，所有 bot 共用一份。 */
const starsPreference = createStoredPreference<readonly string[]>({
  key: "rakazo:library-stars",
  parse: (raw) => {
    try {
      const value: unknown = JSON.parse(raw ?? "[]");
      return Array.isArray(value) ? value.filter((key) => typeof key === "string") : [];
    } catch {
      return [];
    }
  },
  serialize: (keys) => (keys.length ? JSON.stringify(keys) : null),
});

const sortPreference = createStoredPreference<LibrarySort>({
  key: "rakazo:library-sort",
  parse: (raw) => (SORTS.includes(raw as LibrarySort) ? (raw as LibrarySort) : "date-desc"),
  serialize: (sort) => sort,
});

const KIND_ICONS: Record<LibraryKind, LucideIcon | null> = {
  page: null,
  link: Link2,
  reference: BookOpen,
  app: AppWindow,
  doc: FileText,
  spreadsheet: Sheet,
  presentation: Presentation,
  image: ImageIcon,
  video: Video,
  markdown: FileType,
  file: File,
};

function useKindLabels(): Record<LibraryKind, string> {
  const { t } = useLingui();
  return {
    page: t`Pages`,
    link: t`Links`,
    reference: t`References`,
    app: t`Apps`,
    doc: t`Docs`,
    spreadsheet: t`Spreadsheets`,
    presentation: t`Presentations`,
    image: t`Images`,
    video: t`Videos`,
    markdown: t`Markdown`,
    file: t`Other files`,
  };
}

/** 一行里只放得下几个字，完整的说法留在条目的无障碍名称上。 */
function useVisibilityLabels(): Record<PageVisibility, string> {
  const { t } = useLingui();
  return {
    private: t`Private`,
    people: t`Members`,
    link: t`Link`,
  };
}

/**
 * Bot 电脑上的文件：从家目录往下翻一到两层，跳过依赖和缓存目录。
 * 电脑还没建、没权限或没启动时，这里的列表就是空的。
 */
function useComputerFiles(botId: string) {
  const queries = useSpaceQueries();
  // 查询键带上空间：换空间时不会把上一个空间的文件当成这个 bot 的。
  const rootKey = queries.computer.files.queryKey({ input: { botId, path: "/" } });
  return useQuery({
    queryKey: [...rootKey, "walk"],
    staleTime: 30_000,
    retry: false,
    queryFn: async () => {
      const read = (path: string) =>
        queryClient.fetchQuery(queries.computer.files.queryOptions({ input: { botId, path } }));
      const items: LibraryItem[] = [];
      const seen = new Set<string>();
      let dirs = 0;
      const walk = async (path: string, depth: number): Promise<void> => {
        if (items.length >= COMPUTER_MAX_FILES) return;
        let entries: Awaited<ReturnType<typeof read>>;
        try {
          entries = await read(path);
        } catch {
          return;
        }
        const subdirs: string[] = [];
        for (const entry of entries) {
          if (items.length >= COMPUTER_MAX_FILES) break;
          if (entry.kind === "dir") {
            const name = entry.path.split("/").pop() ?? "";
            if (depth > 0 && name && !name.startsWith(".") && !COMPUTER_SKIP.has(name)) {
              subdirs.push(entry.path);
            }
            continue;
          }
          const item = computerItem(entry.path);
          if (seen.has(item.key)) continue;
          seen.add(item.key);
          items.push(item);
        }
        for (const dir of subdirs) {
          if (dirs >= COMPUTER_MAX_DIRS || items.length >= COMPUTER_MAX_FILES) return;
          dirs += 1;
          await walk(dir, depth - 1);
        }
      };
      await walk("/", COMPUTER_DEPTH);
      return items;
    },
  });
}

/**
 * 资料库：一个 bot 做出来的页面、应用和文件，加上它电脑上的文件，汇总在一处，
 * 可搜索、按类型筛选、排序和加星标。每个 bot 单独挂载，切换 bot 时不会短暂显示上一个的内容。
 */
export function BotLibrary({
  botId,
  preview,
}: {
  botId: string;
  /** 面板首页的精简版：只列最新几条，`onOpenAll` 打开完整视图。 */
  preview?: { onOpenAll: () => void };
}) {
  return <Library key={botId} botId={botId} preview={preview} />;
}

function Library({ botId, preview }: { botId: string; preview?: { onOpenAll: () => void } }) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const openPage = useOpenPage();
  const navigate = useNavigate();
  const kindLabels = useKindLabels();
  const visibilityLabels = useVisibilityLabels();
  const stars = starsPreference.use();
  const sort = sortPreference.use();
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim());
  const [kind, setKind] = useState<LibraryKind | "all">("all");

  const pages = useInfiniteQuery(
    queries.pages.list.infiniteOptions({
      input: (cursor: string | null) => ({
        botId,
        limit: BATCH_SIZE,
        ...(cursor ? { cursor } : {}),
      }),
      initialPageParam: null as string | null,
      getNextPageParam: (page) => page.nextCursor,
    }),
  );
  const files = useInfiniteQuery(
    queries.artifacts.listSpace.infiniteOptions({
      input: (cursor: string | undefined) => ({
        botId,
        madeByBots: true,
        limit: BATCH_SIZE,
        ...(cursor ? { cursor } : {}),
      }),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (page) => page.nextCursor ?? undefined,
    }),
  );
  const computer = useComputerFiles(botId);
  const entries = useQuery(queries.library.list.queryOptions({ input: { botId } }));
  const download = useMutation(queries.computer.downloadFile.mutationOptions());
  const removeEntry = useMutation(queries.library.remove.mutationOptions());
  const [viewing, setViewing] = useState<LibraryItem | null>(null);
  const [adding, setAdding] = useState(false);

  const allItems = useMemo(
    () => [
      ...(pages.data?.pages ?? []).flatMap((read) => read.items.map(pageItem)),
      ...(files.data?.pages ?? []).flatMap((read) => read.items.map(fileItem)),
      ...(computer.data ?? []),
      ...(entries.data ?? []).map(entryItem),
    ],
    [pages.data, files.data, computer.data, entries.data],
  );
  const shown = useMemo(
    () =>
      libraryView(allItems, { query, kind: preview ? "all" : kind, sort }, i18n.locale),
    [allItems, query, kind, sort, preview, i18n.locale],
  );
  const starredKeys = new Set(stars);
  const starred = shown.filter((item) => starredKeys.has(item.key));
  const rest = shown.filter((item) => !starredKeys.has(item.key));
  const presentKinds = LIBRARY_KINDS.filter((entry) => allItems.some((item) => item.kind === entry));
  const hasMore = pages.hasNextPage || files.hasNextPage;
  const loading = pages.isPending || files.isPending;
  const failed =
    (pages.isError || files.isError || entries.isError) && allItems.length === 0;

  const toggleStar = (item: LibraryItem) =>
    starsPreference.set(
      starredKeys.has(item.key) ? stars.filter((key) => key !== item.key) : [...stars, item.key],
    );
  const openComputerFile = async (item: LibraryItem) => {
    if (!item.path) return;
    const read = await download.mutateAsync({ botId, path: item.path });
    const bytes = Uint8Array.from(atob(read.contentBase64), (char) => char.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes]));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = item.name;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const deleteEntry = async (item: LibraryItem) => {
    await removeEntry.mutateAsync({ entryId: item.id });
    await queryClient.invalidateQueries({
      queryKey: queries.library.list.queryKey({ input: { botId } }),
    });
  };
  const open = (item: LibraryItem) => {
    if (item.source === "page") openPage(item.id);
    else if (item.source === "file") navigate(`/app/artifacts/${item.id}`);
    else if (item.source === "entry" && item.kind === "link" && item.url) {
      window.open(item.url, "_blank", "noopener,noreferrer");
    } else if (item.source === "entry") setViewing(item);
    else void openComputerFile(item);
  };
  const retry = () => {
    if (pages.isError) void pages.refetch();
    if (files.isError) void files.refetch();
    if (entries.isError) void entries.refetch();
  };
  const loadMore = () => {
    if (pages.hasNextPage && !pages.isFetchingNextPage) void pages.fetchNextPage();
    if (files.hasNextPage && !files.isFetchingNextPage) void files.fetchNextPage();
  };

  const row = (item: LibraryItem) => {
    const Icon = KIND_ICONS[item.kind];
    const isStarred = starredKeys.has(item.key);
    return (
      <li key={item.key} className="flex items-center rounded-md hover:bg-accent">
        <button
          type="button"
          onClick={() => open(item)}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-sm bg-muted text-foreground">
            {Icon ? (
              <Icon aria-hidden="true" className="size-4" strokeWidth={1.8} />
            ) : (
              <PageIcon className="h-5 w-4" />
            )}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body text-foreground" dir="auto">
              {item.name}
            </span>
            <span className="flex min-w-0 items-center gap-1 text-label text-muted-foreground">
              <span className="shrink-0">{kindLabels[item.kind]}</span>
              <span aria-hidden="true">·</span>
              {item.updatedAt ? (
                <span className="shrink-0">{formatRelativeTime(item.updatedAt)}</span>
              ) : (
                <span className="truncate" dir="auto" title={item.path}>
                  {item.path}
                </span>
              )}
              {item.visibility ? (
                <span className="shrink-0 rounded-sm border border-border px-1">
                  {visibilityLabels[item.visibility]}
                </span>
              ) : null}
            </span>
          </span>
        </button>
        {isStarred ? (
          <Star
            aria-label={t`Starred`}
            className="size-3.5 shrink-0 fill-current text-amber-500"
            strokeWidth={1.8}
          />
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={t`Actions for ${item.name}`}
            className="me-1 grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-accent"
          >
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onClick={() => open(item)}>
              {item.source === "computer" ? <Trans>Download</Trans> : <Trans>Open</Trans>}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => toggleStar(item)}>
              {isStarred ? <Trans>Remove star</Trans> : <Trans>Star</Trans>}
            </DropdownMenuItem>
            {item.source === "entry" ? (
              <DropdownMenuItem onClick={() => void deleteEntry(item)}>
                <Trans>Remove from library</Trans>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </li>
    );
  };

  const emptyText = (
    <p className="px-1 py-2 text-body-sm text-muted-foreground">
      <Trans>Pages, files and apps this bot makes show up here, along with files on its computer.</Trans>
    </p>
  );
  const errorBlock = (
    <div role="alert" className="flex flex-col items-start gap-2 px-1 py-2">
      <p className="text-body-sm text-muted-foreground">
        <Trans>Couldn't load the library.</Trans>
      </p>
      <Button size="sm" variant="outline" onClick={retry}>
        <Trans>Try again</Trans>
      </Button>
    </div>
  );

  if (preview) {
    const ordered = [...starred, ...rest];
    const more = ordered.length > PREVIEW_COUNT || hasMore;
    return (
      <section data-testid="bot-library">
        <SectionHeading variant="label" className="mb-2 flex min-h-6 items-center">
          {allItems.length > 0 ? (
            <button
              type="button"
              onClick={preview.onOpenAll}
              className="flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Trans>Library</Trans>
              {more ? (
                <span className="text-muted-foreground">
                  {hasMore ? `${allItems.length}+` : allItems.length}
                </span>
              ) : null}
              <ChevronRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
            </button>
          ) : (
            <Trans>Library</Trans>
          )}
        </SectionHeading>
        {loading ? null : failed ? (
          errorBlock
        ) : ordered.length === 0 ? (
          emptyText
        ) : (
          <ul className="flex flex-col">{ordered.slice(0, PREVIEW_COUNT).map(row)}</ul>
        )}
        <ReferenceDialog item={viewing} onClose={() => setViewing(null)} />
      </section>
    );
  }

  if (loading) {
    return (
      <div className="grid place-items-center py-6 text-muted-foreground">
        <Spinner />
      </div>
    );
  }
  if (failed) return errorBlock;
  if (allItems.length === 0) return emptyText;

  // 按类型排序时顺带分组，每组带一个类型标题。
  const groups =
    sort === "type"
      ? LIBRARY_KINDS.map((entry) => ({
          key: entry,
          label: kindLabels[entry],
          items: rest.filter((item) => item.kind === entry),
        })).filter((group) => group.items.length > 0)
      : [{ key: "all", label: null, items: rest }];

  return (
    <div data-testid="bot-library" className="flex flex-col gap-3">
      <ListSearchInput
        query={search}
        setQuery={setSearch}
        label={t`Search files`}
        placeholder={t`Search files`}
      />
      <div className="flex flex-wrap gap-2">
        <OptionSelect
          aria-label={t`Filter by type`}
          className="w-fit"
          size="sm"
          value={kind}
          onValueChange={setKind}
          options={[
            { value: "all" as const, label: t`All types` },
            ...presentKinds.map((entry) => ({ value: entry, label: kindLabels[entry] })),
          ]}
        />
        <OptionSelect
          aria-label={t`Sort by`}
          className="w-fit"
          size="sm"
          value={sort}
          onValueChange={(next) => sortPreference.set(next)}
          options={[
            { value: "date-desc", label: t`Newest first` },
            { value: "date-asc", label: t`Oldest first` },
            { value: "name-asc", label: t`Name A–Z` },
            { value: "name-desc", label: t`Name Z–A` },
            { value: "type", label: t`Group by type` },
          ]}
        />
        <Button
          size="sm"
          variant="outline"
          className="ms-auto"
          onClick={() => setAdding(true)}
        >
          <Plus aria-hidden="true" className="size-3.5" />
          <Trans>Add</Trans>
        </Button>
      </div>
      {shown.length === 0 ? (
        <p className="px-2 py-1 text-body-sm text-muted-foreground">
          <Trans>Nothing matches.</Trans>
        </p>
      ) : null}
      {starred.length ? (
        <section>
          <SectionHeading variant="label" className="mb-1 px-2">
            <Trans>Starred</Trans>
          </SectionHeading>
          <ul className="flex flex-col">{starred.map(row)}</ul>
        </section>
      ) : null}
      {groups.map((group) => (
        <section key={group.key}>
          {group.label ? (
            <SectionHeading variant="label" className="mb-1 px-2">
              {group.label}
            </SectionHeading>
          ) : null}
          <ul className="flex flex-col">{group.items.map(row)}</ul>
        </section>
      ))}
      {pages.isError || files.isError ? errorBlock : null}
      {hasMore ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          disabled={pages.isFetchingNextPage || files.isFetchingNextPage}
          onClick={loadMore}
        >
          <Trans>Show more</Trans>
        </Button>
      ) : null}
      <ReferenceDialog item={viewing} onClose={() => setViewing(null)} />
      <AddEntryDialog botId={botId} open={adding} onOpenChange={setAdding} />
    </div>
  );
}

/** 参考资料没有可以打开的页面，就在这里把备注读完。 */
function ReferenceDialog({ item, onClose }: { item: LibraryItem | null; onClose: () => void }) {
  return (
    <Dialog
      open={item !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="break-words">{item?.name}</DialogTitle>
        </DialogHeader>
        {item?.description ? (
          <p className="whitespace-pre-wrap text-body text-foreground">{item.description}</p>
        ) : (
          <p className="text-body-sm text-muted-foreground">
            <Trans>No description.</Trans>
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 往这个 bot 的资料库里存一条链接或一份参考资料。 */
function AddEntryDialog({
  botId,
  open,
  onOpenChange,
}: {
  botId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const add = useMutation(queries.library.add.mutationOptions());
  const [kind, setKind] = useState<BotLibraryEntryKind>("link");
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const busy = add.isPending;
  const submit = async () => {
    setError(null);
    if (!title.trim()) {
      setError(t`Give it a title.`);
      return;
    }
    if (kind === "link" && !url.trim()) {
      setError(t`A link needs a URL.`);
      return;
    }
    try {
      await add.mutateAsync({
        botId,
        kind,
        title: title.trim(),
        ...(kind === "link" ? { url: url.trim() } : {}),
        ...(kind === "reference" && note.trim() ? { description: note.trim() } : {}),
      });
      await queryClient.invalidateQueries({
        queryKey: queries.library.list.queryKey({ input: { botId } }),
      });
      setTitle("");
      setUrl("");
      setNote("");
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t`Couldn't save it.`);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <Trans>Add to library</Trans>
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <OptionSelect
            aria-label={t`Kind`}
            className="w-fit"
            size="sm"
            value={kind}
            onValueChange={setKind}
            options={[
              { value: "link" as const, label: t`Link` },
              { value: "reference" as const, label: t`Reference` },
            ]}
          />
          <label className="flex flex-col gap-1 text-label text-muted-foreground">
            <Trans>Title</Trans>
            <Input
              value={title}
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          {kind === "link" ? (
            <label className="flex flex-col gap-1 text-label text-muted-foreground">
              <Trans>URL</Trans>
              <Input
                value={url}
                inputMode="url"
                placeholder="https://"
                onChange={(event) => setUrl(event.target.value)}
              />
            </label>
          ) : (
            <label className="flex flex-col gap-1 text-label text-muted-foreground">
              <Trans>What it covers</Trans>
              <textarea
                value={note}
                maxLength={4000}
                onChange={(event) => setNote(event.target.value)}
                className="min-h-24 w-full rounded-md border border-input bg-transparent px-3 py-2 text-body text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>
          )}
          {error ? (
            <p role="alert" className="text-body-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            <Trans>Cancel</Trans>
          </Button>
          <Button disabled={busy} onClick={() => void submit()}>
            <Trans>Save</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
