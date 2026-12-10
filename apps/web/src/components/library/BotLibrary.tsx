import { Trans, useLingui } from "@lingui/react/macro";
import { PageIcon } from "@rakazo/chat-ui/web";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ListSearchInput,
  OptionSelect,
  SectionHeading,
  Spinner,
} from "@rakazo/ui-web";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import {
  AppWindow,
  ChevronRight,
  File,
  FileText,
  FileType,
  ImageIcon,
  MoreHorizontal,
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
import { useSpaceQueries } from "../../lib/query/query";
import type { LibraryItem, LibraryKind, LibrarySort } from "./library-items";
import { fileItem, LIBRARY_KINDS, libraryView, pageItem } from "./library-items";

/** 每次向服务端各取这么多页面和文件；「显示更多」再取下一批。 */
const BATCH_SIZE = 60;
/** 面板首页的预览只露出这几条，其余留给完整视图。 */
const PREVIEW_COUNT = 3;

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

/**
 * 资料库：一个 bot 做出来的页面、应用和文件汇总在一处，可搜索、按类型筛选、排序和加星标。
 * 每个 bot 单独挂载，切换 bot 时不会短暂显示上一个的内容。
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

  const allItems = useMemo(
    () => [
      ...(pages.data?.pages ?? []).flatMap((read) => read.items.map(pageItem)),
      ...(files.data?.pages ?? []).flatMap((read) => read.items.map(fileItem)),
    ],
    [pages.data, files.data],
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
  const failed = (pages.isError || files.isError) && allItems.length === 0;

  const toggleStar = (item: LibraryItem) =>
    starsPreference.set(
      starredKeys.has(item.key) ? stars.filter((key) => key !== item.key) : [...stars, item.key],
    );
  const open = (item: LibraryItem) =>
    item.source === "page" ? openPage(item.id) : navigate(`/app/artifacts/${item.id}`);
  const retry = () => {
    if (pages.isError) void pages.refetch();
    if (files.isError) void files.refetch();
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
            <span className="flex items-center gap-1 text-label text-muted-foreground">
              <span>{kindLabels[item.kind]}</span>
              <span aria-hidden="true">·</span>
              <span>{formatRelativeTime(item.updatedAt)}</span>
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
              <Trans>Open</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => toggleStar(item)}>
              {isStarred ? <Trans>Remove star</Trans> : <Trans>Star</Trans>}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </li>
    );
  };

  const emptyText = (
    <p className="px-1 py-2 text-body-sm text-muted-foreground">
      <Trans>Pages, files and apps this bot makes show up here.</Trans>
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
    </div>
  );
}
