import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { ThreadMessage } from "@rakazo/contracts";
import { formatCompactDuration } from "@rakazo/core";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@rakazo/ui-web/components/ui/collapsible";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Fragment, useMemo, useState } from "react";
import { toolStepCount } from "../../lib/chat/tool-activity-view";
import { CodeModeDetails } from "./CodeModeActivity";
import { FileTypeBadge } from "./FileTypeIcon";

type ToolStep = Extract<ThreadMessage["blocks"][number], { kind: "steps" }>["steps"][number];

/** 运行中默认仅显示最近若干步，避免超长任务把聊天记录挤出视野；点击可展开全部更早步骤。 */
export const LIVE_TOOL_STEP_WINDOW = 6;

type StepCategory = "explore" | "command" | "edit" | "web" | "other";

const FILE_VERB_PATTERN =
  /^(Analyzed|Read|Reading|Wrote|Writing|Edited|Editing|Checked|Checking)\s+(.+)$/i;

const LINE_RANGE_PATTERN = /^(.+?)(?:\s+#(L\d+(?:-\d+)?)|:(L?\d+(?:-\d+)?))$/;

/** 判断步骤所属动作类别，用于生成二级可折叠摘要。 */
function classifyStep(label: string): StepCategory {
  const lower = label.toLowerCase();
  if (
    /\b(ran|run|running a command|running on your computer|running a script|shell|sandbox|command|diagnos|execute|exec)\b/.test(
      lower,
    )
  ) {
    return "command";
  }
  if (
    /\b(edit|edited|editing|write|wrote|writing|create|created|creating|update|updated|updating|delete|deleted|deleting|save_page|saving)\b/.test(
      lower,
    )
  ) {
    return "edit";
  }
  if (
    /\b(web|browser|opening page|reading the page|browsed|search the web|searching the web|fetch|url)\b/.test(
      lower,
    )
  ) {
    return "web";
  }
  if (
    /\b(read|reading|analyzed|analyzing|list|listing|checking files|search|searching|find|finding|recall|look|looking|inspect|check)\b/.test(
      lower,
    )
  ) {
    return "explore";
  }
  return "other";
}

/** 按出现顺序提取不重复的动作类别列表。 */
function summarizeCategories(steps: readonly ToolStep[]): StepCategory[] {
  const seen = new Set<StepCategory>();
  const ordered: StepCategory[] = [];
  for (const step of steps) {
    const category = classifyStep(step.label);
    if (!seen.has(category)) {
      seen.add(category);
      ordered.push(category);
    }
  }
  return ordered;
}

/** 将文件类步骤拆解为动词、文件名、行号与扩展名，用于渲染类似截图的简洁文件徽标行。 */
function parseFileStep(label: string): {
  verb: string;
  fileName: string;
  lineRange?: string;
  ext: string;
  fullTarget: string;
} | null {
  const match = FILE_VERB_PATTERN.exec(label.trim());
  if (!match?.[1] || !match[2]) return null;
  const verb = match[1];
  const rest = match[2].trim();
  const rangeMatch = LINE_RANGE_PATTERN.exec(rest);
  const pathPart = rangeMatch?.[1]?.trim() ?? rest;
  const rawRange = rangeMatch?.[2] ?? rangeMatch?.[3];
  // 只有看起来像真实文件路径或带常见代码/文档扩展名时才按文件徽标渲染。
  if (
    !pathPart.includes("/") &&
    !pathPart.includes("\\") &&
    !/\.[a-z0-9]{1,8}$/i.test(pathPart)
  ) {
    return null;
  }
  // 避免把域名（如 example.com）误判为文件。
  if (/\.(com|org|net|io|dev|cn|ai|app)$/i.test(pathPart) && !pathPart.includes("/")) {
    return null;
  }
  const fileName = pathPart.split(/[\\/]/).pop() || pathPart;
  const dotIndex = fileName.lastIndexOf(".");
  const ext = dotIndex > 0 ? fileName.slice(dotIndex + 1).toLowerCase() : "";
  const lineRange = rawRange
    ? rawRange.startsWith("L")
      ? `#${rawRange}`
      : `#L${rawRange}`
    : undefined;
  return { verb, fileName, lineRange, ext, fullTarget: rest };
}

function ToolStepRow({ step, isCurrent }: { step: ToolStep; isCurrent: boolean }) {
  const [open, setOpen] = useState(false);
  const outcomes = step.outcomes;
  const hasOutcomes = Boolean(
    outcomes && (outcomes.succeeded || outcomes.failed || outcomes.stopped),
  );
  const isFailedOnly = Boolean(
    !isCurrent && outcomes?.failed && !outcomes.succeeded && !outcomes.stopped,
  );
  const fileInfo = useMemo(() => parseFileStep(step.label), [step.label]);
  const isLongLabel = step.label.length > 56;
  const hasExpandableDetail = hasOutcomes || isLongLabel;
  const isCommandStyle = !fileInfo;

  // 仅在运行中当前步骤或全部失败时显示状态圆点，普通完成态保持与截图一致的干净留白。
  const statusIndicator = isCurrent ? (
    <span
      aria-label="running"
      data-testid="tool-step-running-dot"
      className="inline-block size-1.5 shrink-0 rounded-full bg-amber-400 motion-safe:animate-pulse"
    />
  ) : isFailedOnly ? (
    <span
      aria-label="failed"
      className="inline-block size-1.5 shrink-0 rounded-full bg-destructive"
    />
  ) : null;

  const content = fileInfo ? (
    <span
      className={`flex min-w-0 flex-1 items-center gap-1.5 truncate text-body-sm ${
        isCurrent ? "text-foreground" : "text-muted-foreground"
      }`}
      title={step.label}
    >
      <span className="shrink-0 text-muted-foreground">{fileInfo.verb}</span>
      <FileTypeBadge ext={fileInfo.ext} />
      <span className="truncate font-medium text-foreground/90">{fileInfo.fileName}</span>
      {fileInfo.lineRange ? (
        <span className="shrink-0 font-normal text-muted-foreground">{fileInfo.lineRange}</span>
      ) : null}
      {step.count > 1 ? <span className="shrink-0 text-muted-foreground">×{step.count}</span> : null}
    </span>
  ) : (
    <span
      className={`min-w-0 flex-1 truncate text-body-sm ${
        isCurrent ? "text-foreground" : "text-muted-foreground"
      }`}
      title={step.label}
    >
      {step.label}
      {step.count > 1 ? ` ×${step.count}` : ""}
    </span>
  );

  if (!hasExpandableDetail) {
    return (
      <div className="flex min-h-6 min-w-0 items-center gap-1.5 rounded-sm px-1 leading-5">
        {statusIndicator}
        {content}
      </div>
    );
  }

  return (
    <div className="min-w-0">
      <button
        type="button"
        className="flex min-h-6 w-fit max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-sm px-1 py-0 text-left leading-5 outline-none transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={open}
        data-testid="tool-step-toggle"
        onClick={() => setOpen((value) => !value)}
      >
        {statusIndicator}
        {content}
        {outcomes?.failed ? (
          <span className="shrink-0 text-label text-destructive">
            <Trans>{outcomes.failed} failed</Trans>
          </span>
        ) : null}
        {isCommandStyle || hasOutcomes ? (
          <ChevronRight
            aria-hidden
            size={12}
            strokeWidth={1.8}
            className={`shrink-0 text-muted-foreground/70 transition-transform duration-150 ${
              open ? "rotate-90" : ""
            } motion-reduce:transition-none`}
          />
        ) : null}
      </button>
      {open ? (
        <div
          className="ms-3 mt-1 space-y-1 border-s border-border/60 ps-2.5 text-label text-muted-foreground"
          data-testid="tool-step-details"
        >
          {isLongLabel ? (
            <div className="break-words font-mono text-[11px] text-foreground/80">
              {step.label}
            </div>
          ) : null}
          {outcomes?.succeeded ? (
            <div data-testid="tool-step-succeeded">
              <Trans>{outcomes.succeeded} succeeded</Trans>
            </div>
          ) : null}
          {outcomes?.failed ? (
            <div className="text-destructive" data-testid="tool-step-failed">
              <Trans>{outcomes.failed} failed</Trans>
            </div>
          ) : null}
          {outcomes?.stopped ? (
            <div data-testid="tool-step-stopped">
              <Trans>{outcomes.stopped} stopped</Trans>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** 渲染二级摘要文案，支持多语言拼接。 */
function CategorySummaryText({ categories }: { categories: readonly StepCategory[] }) {
  const { t } = useLingui();
  const labels = categories.map((cat, index) => {
    switch (cat) {
      case "explore":
        return index === 0 ? t`Explored files` : t`explored files`;
      case "command":
        return index === 0 ? t`Ran commands` : t`ran commands`;
      case "edit":
        return index === 0 ? t`Edited files` : t`edited files`;
      case "web":
        return index === 0 ? t`Browsed web` : t`browsed web`;
      default:
        return index === 0 ? t`Used tools` : t`used tools`;
    }
  });
  return <>{labels.join(", ")}</>;
}

export function ToolSteps({
  steps,
  currentIndex,
  limit,
  message,
}: {
  message?: Pick<ThreadMessage, "id" | "threadId">;
  steps: readonly ToolStep[];
  currentIndex?: number;
  /** 默认最多显示最近 `limit` 步，超出部分可点击一键展开全部。 */
  limit?: number;
}) {
  const [groupOpen, setGroupOpen] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const categories = useMemo(() => summarizeCategories(steps), [steps]);
  const hidden =
    !showAll && limit !== undefined && steps.length > limit ? steps.length - limit : 0;
  const shown = hidden > 0 ? steps.slice(hidden) : steps;

  return (
    <div className="mt-1.5 min-w-0" data-testid="tool-rows">
      {steps.length > 0 ? (
        <Collapsible open={groupOpen} onOpenChange={setGroupOpen} className="group/sub">
          <CollapsibleTrigger
            data-testid="tool-group-toggle"
            className="flex min-h-6 w-fit max-w-full cursor-pointer items-center gap-1 rounded-sm px-1 py-0.5 text-body-sm font-normal text-foreground/85 outline-none transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="truncate">
              <CategorySummaryText categories={categories} />
            </span>
            <ChevronDown
              aria-hidden
              size={13}
              strokeWidth={1.8}
              className="shrink-0 text-muted-foreground transition-transform duration-150 -rotate-90 group-data-panel-open/sub:rotate-0 motion-reduce:transition-none"
            />
          </CollapsibleTrigger>
          <CollapsibleContent hiddenUntilFound>
            <div className="ms-2.5 mt-1 space-y-1">
              {hidden > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowAll(true)}
                  className="flex min-h-5 w-fit cursor-pointer items-center rounded-sm px-1 text-label leading-5 text-muted-foreground outline-none transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid="tool-rows-hidden"
                >
                  <Plural value={hidden} one="+# earlier step" other="+# earlier steps" />
                </button>
              ) : showAll && limit !== undefined && steps.length > limit ? (
                <button
                  type="button"
                  onClick={() => setShowAll(false)}
                  className="flex min-h-5 w-fit cursor-pointer items-center rounded-sm px-1 text-label leading-5 text-muted-foreground outline-none transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid="tool-rows-collapse-earlier"
                >
                  <Trans>Show fewer</Trans>
                </button>
              ) : null}
              {message && steps.some((step) => step.viaCodeMode) ? (
                <CodeModeDetails key={message.id} message={message} />
              ) : null}
              {shown.map((step, offset) => {
                const index = hidden + offset;
                const isCurrent = index === currentIndex;
                return (
                  <Fragment key={index}>
                    {step.note ? (
                      <div
                        className="px-1 py-1 text-body-sm text-foreground/75"
                        data-testid="tool-step-note"
                      >
                        <ChatMarkdown>{step.note}</ChatMarkdown>
                      </div>
                    ) : null}
                    <ToolStepRow step={step} isCurrent={isCurrent} />
                  </Fragment>
                );
              })}
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  );
}

/**
 * 顶层胶囊式执行时间线组件：运行中与完成后均默认收起为胶囊摘要行（运行中显示「处理中… ⌄ ◦ N 个工具」，完成后显示「已工作 Xm ⌄ ◦ N/N steps」），
 * 支持顶层胶囊、二级摘要分组、三级单步详情与历史步骤的逐层手动展开与折叠。
 */
export function ToolActivityDisclosure({
  live,
  stepCount,
  durationMs,
  currentStep,
  children,
}: {
  live: boolean;
  stepCount: number;
  durationMs?: number;
  /** 运行中显示在计数后面的当前步骤名称。 */
  currentStep?: string;
  children: ReactNode;
}) {
  const duration = formatCompactDuration(durationMs)?.replace(/\s+00s$/, "");
  const toolCount = stepCount;
  return (
    <Collapsible
      key={live ? "working" : "actions"}
      defaultOpen={false}
      data-testid="tool-activity"
      data-live={live || undefined}
      className="group"
    >
      <div className="flex flex-wrap items-center gap-2">
        <CollapsibleTrigger
          className={`inline-flex min-h-7 w-fit cursor-pointer list-none items-center gap-1.5 rounded-lg border px-2.5 py-0.5 text-body-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
            live
              ? "border-border/70 bg-muted/70 text-foreground/85 hover:bg-muted"
              : "border-border/50 bg-muted/40 text-muted-foreground hover:bg-muted/70 hover:text-foreground/85"
          }`}
        >
          <span>
            {live ? (
              <Trans>Working…</Trans>
            ) : duration ? (
              <Trans>Worked for {duration}</Trans>
            ) : (
              <Trans>Done</Trans>
            )}
          </span>
          <ChevronDown
            aria-hidden
            size={13}
            strokeWidth={1.8}
            className="shrink-0 opacity-75 transition-transform duration-150 -rotate-90 group-data-panel-open:rotate-0 motion-reduce:transition-none"
          />
        </CollapsibleTrigger>
        <span className="inline-flex min-w-0 items-center gap-1.5 text-body-sm text-muted-foreground">
          <span
            aria-hidden
            className={`inline-block size-2 shrink-0 rounded-full border ${
              live
                ? "border-amber-400/80 bg-amber-400/30 motion-safe:animate-pulse"
                : "border-muted-foreground/60 bg-transparent"
            }`}
          />
          {live ? (
            <>
              <span className="shrink-0 tabular-nums text-muted-foreground/80">
                <Plural value={toolCount} one="# tool" other="# tools" />
              </span>
              {currentStep ? (
                <span
                  className="max-w-[16rem] truncate text-muted-foreground/70"
                  data-testid="tool-current-step"
                  title={currentStep}
                >
                  {currentStep}
                </span>
              ) : null}
            </>
          ) : toolCount > 0 ? (
            <span className="shrink-0 tabular-nums text-muted-foreground/80" data-testid="tool-step-count">
              {toolCount}/{toolCount}{" "}
              <Plural value={toolCount} one="step" other="steps" />
            </span>
          ) : null}
        </span>
      </div>
      <CollapsibleContent hiddenUntilFound>
        <div className="ms-1.5 mt-0.5 ps-1">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * 纯工具调用消息：以清爽的胶囊行展示，不使用聊天气泡包裹。
 */
export function StandaloneToolActivity({
  live,
  steps,
  stepCount,
  durationMs,
  message,
}: {
  message?: Pick<ThreadMessage, "id" | "threadId">;
  live: boolean;
  steps: readonly ToolStep[];
  stepCount: number;
  durationMs?: number;
}) {
  return (
    <div className="flex justify-start" dir="ltr" data-testid="tool-activity-line">
      <div className="max-w-full min-w-0 ps-1">
        <ToolActivityDisclosure
          live={live}
          stepCount={stepCount}
          durationMs={durationMs}
          currentStep={live ? steps.at(-1)?.label : undefined}
        >
          <ToolSteps
            message={live ? undefined : message}
            steps={steps}
            currentIndex={live ? steps.length - 1 : undefined}
            limit={live ? LIVE_TOOL_STEP_WINDOW : undefined}
          />
        </ToolActivityDisclosure>
      </div>
    </div>
  );
}

/**
 * 当前回合的实时思考过程：默认收起，展开后沿轻量层级线展示思考流。
 */
export function ThinkingDisclosure({ text, live }: { text: string; live: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-testid="thinking-activity"
      data-live={live || undefined}
      className="group"
    >
      <CollapsibleTrigger
        className={`flex min-h-6 w-fit cursor-pointer list-none items-center gap-1 rounded-md py-0.5 pe-1.5 text-body-sm font-medium outline-none hover:text-foreground/75 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
          live ? "text-foreground/75" : "text-muted-foreground"
        }`}
      >
        <ChevronRight
          aria-hidden
          size={14}
          strokeWidth={1.8}
          className="transition-transform duration-150 group-data-panel-open:rotate-90 motion-reduce:transition-none"
        />
        <span>{live ? <Trans>Thinking…</Trans> : <Trans>Thought</Trans>}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        {open ? (
          <div
            className="ms-[7px] mt-0.5 max-h-64 overflow-y-auto border-s border-border ps-3 text-body-sm text-muted-foreground"
            data-testid="thinking-content"
          >
            <ChatMarkdown streaming={live}>{text}</ChatMarkdown>
          </div>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** 气泡外的独立思考状态行。 */
export function StandaloneThinkingActivity({ text, live }: { text: string; live: boolean }) {
  return (
    <div className="flex justify-start" dir="ltr" data-testid="thinking-activity-line">
      <div className="max-w-full min-w-0 ps-1">
        <ThinkingDisclosure text={text} live={live} />
      </div>
    </div>
  );
}

/** 仅含工具调用或思考块的消息：按轻量时间线行渲染，不使用气泡。 */
export function ToolOnlyNarration({
  blocks,
  live,
  message,
}: {
  message?: Pick<ThreadMessage, "id" | "threadId">;
  blocks: readonly ThreadMessage["blocks"][number][];
  live: boolean;
}) {
  return (
    <div className="space-y-1">
      {blocks.map((block, i) =>
        block.kind === "steps" ? (
          <StandaloneToolActivity
            message={message}
            key={i}
            live={live}
            steps={block.steps}
            stepCount={toolStepCount(block.steps)}
            durationMs={block.durationMs}
          />
        ) : block.kind === "thinking" ? (
          <StandaloneThinkingActivity
            key={i}
            text={block.text}
            live={live && i === blocks.length - 1}
          />
        ) : null,
      )}
    </div>
  );
}
