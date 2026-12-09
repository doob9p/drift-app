import type { AgentRelayService, RoomDetail, RoomMessage } from "./agent-relay";
import { describeAgent, formatLeadEvents, resolveAgent } from "./agent-relay-prompt";

/**
 * MCP tools for the coordinator Claude card of a team room (agents_list,
 * agent_send, agent_wait, agent_reply, agent_note). Agents never reach each
 * other directly: the coordinator reads every result here and decides who
 * gets what next, passing earlier results only as reference material.
 */

const POLL_MS = 15_000;
const DEFAULT_WAIT_S = 240;
const MAX_WAIT_S = 540;

type Result = { result: string } | { error: string };

export function createAgentLead(relay: AgentRelayService) {
  /** Last message time each card has seen per room, so agent_wait returns only what's new. */
  const cursors = new Map<string, number>();
  const key = (cardId: string, roomId: string) => `${cardId}\n${roomId}`;

  async function teamRoom(roomId: string): Promise<RoomDetail> {
    if (!roomId) throw new Error("room is required");
    const d = await relay.room(roomId);
    if (!d.room.team) throw new Error("This room isn't a team room");
    return d;
  }

  /** New messages; on a card's first wait, the whole history so a reopened coordinator can pick up. */
  function fresh(d: RoomDetail, since: number, first: boolean): RoomMessage[] {
    return d.messages.filter((m) => m.createdAt > since && (first || m.author !== "lead"));
  }

  async function handle(cardId: string, tool: string, raw: unknown): Promise<Result> {
    const args = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const str = (k: string) => (typeof args[k] === "string" ? (args[k] as string).trim() : "");
    const roomId = str("room");
    const agents = await relay.agents();
    const name = (id: string) => (id === "me" ? "주인" : agents.find((a) => a.id === id)?.name ?? id);

    switch (tool) {
      case "agents_list": {
        if (!agents.length) return { result: "No agents are connected. Ask the user to add one in the Agents tab." };
        const now = Date.now();
        return {
          result: agents
            .map((a) => {
              const seen = a.lastSeenAt ? `checked in ${Math.round((now - a.lastSeenAt) / 60_000)} min ago` : "never checked in";
              return `- ${describeAgent(a.name, relay.role(a.id))} (${seen})`;
            })
            .join("\n"),
        };
      }
      case "agent_send": {
        const agent = resolveAgent(agents, str("agent"));
        if (!agent) return { error: `Unknown agent: ${str("agent")}. Known: ${agents.map((a) => a.name).join(", ")}` };
        const request = str("request");
        if (!request) return { error: "request is required" };
        await teamRoom(roomId);
        await relay.lead.post(roomId, request, [agent.id], str("material"));
        return { result: `Sent to ${agent.name}. It picks this up on its next check; use agent_wait.` };
      }
      case "agent_reply": {
        const job = str("job");
        const text = str("text");
        if (!job || !text) return { error: "job and text are required" };
        await relay.lead.reply(job, text);
        return { result: "Answered. The agent continues on its next check." };
      }
      case "agent_note": {
        const text = str("text");
        if (!text) return { error: "text is required" };
        await teamRoom(roomId);
        await relay.lead.post(roomId, text, []);
        return { result: "Posted to the room." };
      }
      case "agent_wait": {
        const k = key(cardId, roomId);
        const n = Number(args.timeout_sec);
        const until = Date.now() + Math.min(MAX_WAIT_S, n > 0 ? n : DEFAULT_WAIT_S) * 1000;
        let d = await teamRoom(roomId);
        // First wait in this card: everything after the owner's opening task.
        const first = !cursors.has(k);
        const since = cursors.get(k) ?? (d.messages.find((m) => m.author === "me")?.createdAt ?? 0);
        let news = fresh(d, since, first);
        // The first wait returns the history right away (empty for a new room).
        while (!first && !news.length && Date.now() < until) {
          await new Promise((r) => setTimeout(r, Math.min(POLL_MS, Math.max(0, until - Date.now()))));
          d = await relay.room(roomId);
          news = fresh(d, since, first);
        }
        cursors.set(k, Math.max(since, ...news.map((m) => m.createdAt)));
        return { result: formatLeadEvents(news, d.jobs, name) };
      }
      default:
        return { error: `Unknown tool: ${tool}` };
    }
  }

  return {
    async handle(cardId: string, tool: string, args: unknown): Promise<Result> {
      try {
        return await handle(cardId, tool, args);
      } catch (err) {
        const m = err instanceof Error ? err.message : String(err);
        return { error: m === "lead_limit" ? "This room hit its request limit. Report to the owner with agent_note and stop." : m };
      }
    },
  };
}
