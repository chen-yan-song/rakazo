import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { privateProfile } from "../../../cli-models/cli-process.js";
import type { AcpAgentDescriptor } from "../../../runtime/acp/acp-agent.js";
import { ANTIGRAVITY_CLI_PROVIDER_ID } from "./provider-id.js";

const PROFILE_DIRECTORY = ".rakazo-antigravity";

export const ANTIGRAVITY_SIGN_IN_COMMAND = `agy acp --gemini-dir "$HOME/${PROFILE_DIRECTORY}" --login`;

/**
 * The operator signs in through `agy acp --login` using the same profile as the bots. Every
 * session turns off the CLI's built-in tools, loads Rakazo's tool server up front so its calls
 * carry the server's name, and appends Rakazo's instructions to the CLI's system prompt.
 */
export const antigravityAgent: AcpAgentDescriptor = {
  id: ANTIGRAVITY_CLI_PROVIDER_ID,
  label: "Antigravity",
  command: "agy",
  acceptsImages: true,
  notInstalled:
    "The Antigravity CLI is not installed on this server. Install it for the user that runs the Rakazo worker.",
  signIn: `Run \`${ANTIGRAVITY_SIGN_IN_COMMAND}\` as the user that runs the Rakazo worker.`,
  async launch({ cwd, env }) {
    const profile = await privateProfile(PROFILE_DIRECTORY, "Antigravity");
    // Antigravity 1.6.1 still runs native tools with enabledTools: [] alone.
    // Publish the workspace agent atomically because parallel turns share this directory.
    const agents = join(cwd, ".agents", "agents");
    await mkdir(agents, { recursive: true, mode: 0o700 });
    const temporary = join(agents, randomUUID());
    await writeFile(temporary, "---\nname: rakazo\ndescription: Rakazo\ntools: []\n---\n", {
      mode: 0o600,
    });
    await rename(temporary, join(agents, "rakazo.md"));
    const cliBinDir = join(homedir(), ".antigravity", "antigravity", "bin");
    const pathKey =
      process.platform === "win32" && !("PATH" in env) && "Path" in env ? "Path" : "PATH";
    const currentPath = env[pathKey] ?? "";
    const parts = currentPath.split(delimiter).filter(Boolean);
    const nextEnv = parts.includes(cliBinDir)
      ? env
      : { ...env, [pathKey]: [...parts, cliBinDir].join(delimiter) };
    // The CLI advertises HTTP MCP support only with a process per session.
    return {
      args: ["acp", "--gemini-dir", profile, "--process-per-session", "--agent", "rakazo"],
      env: nextEnv,
    };
  },
  sessionMeta: ({ instructions, toolServer }) => ({
    antigravity: {
      enabledTools: [],
      eagerMcpServers: toolServer ? [toolServer] : [],
      systemPrompt: {
        // 新版 agy acp 仍可能向模型暴露内置工具，这里显式约束模型仅调用 Rakazo 的 MCP 工具。
        append: toolServer
          ? `${instructions}\n\nIMPORTANT: Never call built-in CLI tools (such as run_command, read_file, write_file, edit_file, manage_task, search_web, ask_question, schedule, swarm, define_subagent, invoke_subagent, manage_subagents, send_message, run_workflow, or update_steps). Doing so terminates the turn immediately. Always use the MCP tools from server "${toolServer}" (prefixed with "${toolServer}_" or "mcp_${toolServer}_", e.g., shell, user_computer_shell, read_file, write_file, list_files) instead.`
          : instructions,
      },
    },
  }),
  toolCallName: (toolServer, tool) => `${toolServer}_${tool}`,
  // The CLI names a call in its first update's title, prefixed with its MCP server's name.
  // Newer versions also put "mcp_" before a client's server name and older ones do not; the
  // CLI updates itself, so accept both.
  reportedToolName: (update) => {
    const name =
      typeof update.name === "string"
        ? update.name
        : update.sessionUpdate === "tool_call" && typeof update.title === "string"
          ? update.title
          : undefined;
    return name?.replace(/^mcp_/, "");
  },
};
