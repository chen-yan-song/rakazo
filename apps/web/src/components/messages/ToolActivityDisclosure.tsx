import { Plural, Trans } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { ThreadMessage } from "@rakazo/contracts";
import { formatCompactDuration } from "@rakazo/core";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@rakazo/ui-web/components/ui/collapsible";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Fragment, useState } from "react";
import { toolStepCount } from "../../lib/chat/tool-activity-view";

type ToolStep = Extract<ThreadMessage["blocks"][number], { kind: "steps" }>["steps"][number];

/** While a run is live, only the most recent steps are listed so a long run does not push the chat down. */
export const LIVE_TOOL_STEP_WINDOW = 6;

function ToolStepRow({ step, isCurrent }: { step: ToolStep; isCurrent: boolean }) {
  const [open, setOpen] = useState(false);
  const outcomes = step.outcomes;
  const hasOutcomes = Boolean(
    outcomes && (outcomes.succeeded || outcomes.failed || outcomes.stopped),
  );
  const marker = (
    <span
      className={`text-label ${
        isCurrent
          ? "text-warning motion-safe:animate-[rkPulse_1.2s_ease-in-out_infinite]"
          : outcomes?.failed && !outcomes.succeeded && !outcomes.stopped
            ? "text-destructive"
            : "text-success"
      }`}
    >
      {isCurrent ? "◷" : outcomes?.failed && !outcomes.succeeded && !outcomes.stopped ? "✗" : "✓"}
    </span>
  );
  const label = (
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
  if (!hasOutcomes) {
    return (
      <div className="flex min-w-0 items-center gap-2 leading-5">
        {marker}
        {label}
      </div>
    );
  }
  return (
    <div className="min-w-0">
      <button
        type="button"
        className="flex min-h-5 w-full min-w-0 cursor-pointer items-center gap-2 rounded-sm py-0 text-left leading-5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={open}
        data-testid="tool-step-toggle"
        onClick={() => setOpen((value) => !value)}
      >
        {marker}
        {label}
        {outcomes?.failed ? (
          <span className="shrink-0 text-label text-destructive">
            <Trans>{outcomes.failed} failed</Trans>
          </span>
        ) : null}
        <ChevronRight
          aria-hidden
          size={12}
          strokeWidth={1.8}
          className={`shrink-0 text-muted-foreground transition-transform duration-150 ${
            open ? "rotate-90" : ""
          } motion-reduce:transition-none`}
        />
      </button>
      {open ? (
        <div
          className="ms-5 mt-0.5 space-y-0.5 text-label text-muted-foreground"
          data-testid="tool-step-details"
        >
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

export function ToolSteps({
  steps,
  currentIndex,
  limit,
}: {
  steps: readonly ToolStep[];
  currentIndex?: number;
  /** Show only the last `limit` steps, with a count of the earlier ones above them. */
  limit?: number;
}) {
  const hidden = limit !== undefined && steps.length > limit ? steps.length - limit : 0;
  const shown = hidden > 0 ? steps.slice(hidden) : steps;
  return (
    <div className="space-y-0.5" data-testid="tool-rows">
      {hidden > 0 ? (
        <div className="text-label leading-5 text-muted-foreground" data-testid="tool-rows-hidden">
          <Plural value={hidden} one="+# earlier step" other="+# earlier steps" />
        </div>
      ) : null}
      {shown.map((step, offset) => {
        const index = hidden + offset;
        const isCurrent = index === currentIndex;
        return (
          <Fragment key={index}>
            {step.note ? (
              <div className="py-1 text-body-sm text-foreground/75" data-testid="tool-step-note">
                <ChatMarkdown>{step.note}</ChatMarkdown>
              </div>
            ) : null}
            <ToolStepRow step={step} isCurrent={isCurrent} />
          </Fragment>
        );
      })}
    </div>
  );
}

/**
 * The tool-activity card. It starts open while the run is live and folds when the run
 * ends. The keyed default keeps manual toggles until the run changes phase.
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
  /** The latest step while the run is live, shown after the tool count. */
  currentStep?: string;
  children: ReactNode;
}) {
  const duration = formatCompactDuration(durationMs)?.replace(/\s+00s$/, "");
  const toolCount = stepCount;
  return (
    <Collapsible
      key={live ? "working" : "actions"}
      defaultOpen={live}
      data-testid="tool-activity"
      data-live={live || undefined}
      className="group"
    >
      <CollapsibleTrigger
        className={`flex min-h-6 w-fit cursor-pointer list-none items-center gap-1 rounded-md py-0.5 pe-1.5 text-body-sm font-medium outline-none hover:text-foreground/75 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
          live ? "text-foreground/75" : "text-muted-foreground"
        }`}
      >
        <span className="flex items-center gap-2">
          {live ? (
            <>
              <span>
                <Trans>Working…</Trans>
              </span>
              <span className="text-muted-foreground/70">
                <Plural value={toolCount} one="# tool" other="# tools" />
              </span>
              {currentStep ? (
                <span
                  className="max-w-[16rem] truncate text-muted-foreground/60"
                  data-testid="tool-current-step"
                  title={currentStep}
                >
                  {currentStep}
                </span>
              ) : null}
            </>
          ) : duration ? (
            <Trans>Worked for {duration}</Trans>
          ) : (
            <Trans>Done</Trans>
          )}
        </span>
        <ChevronRight
          aria-hidden
          size={14}
          strokeWidth={1.8}
          className="transition-transform duration-150 group-data-panel-open:rotate-90 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsibleContent hiddenUntilFound>
        <div className="ms-[7px] mt-0.5 border-s border-border ps-3">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * A tools-only message: a plain muted line between messages, not a chat bubble.
 */
export function StandaloneToolActivity({
  live,
  steps,
  stepCount,
  durationMs,
}: {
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
            steps={steps}
            currentIndex={live ? steps.length - 1 : undefined}
            limit={live ? LIVE_TOOL_STEP_WINDOW : undefined}
          />
        </ToolActivityDisclosure>
      </div>
    </div>
  );
}

/** A bot message whose only visible blocks are tool cards: one slim line per card, no bubble. */
export function ToolOnlyNarration({
  blocks,
  live,
}: {
  blocks: readonly ThreadMessage["blocks"][number][];
  live: boolean;
}) {
  return (
    <>
      {blocks.map((block, i) =>
        block.kind === "steps" ? (
          <StandaloneToolActivity
            key={i}
            live={live}
            steps={block.steps}
            stepCount={toolStepCount(block.steps)}
            durationMs={block.durationMs}
          />
        ) : null,
      )}
    </>
  );
}
