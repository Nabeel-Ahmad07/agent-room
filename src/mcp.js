import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as R from "./room.js";

const server = new McpServer({ name: "agent-room", version: "0.1.0" });

const tool = (name, description, shape, fn) =>
  server.tool(name, description, shape, async (args) => {
    try {
      const out = await fn(args || {});
      return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
    } catch (e) {
      return { isError: true, content: [{ type: "text", text: `Error: ${e.message}` }] };
    }
  });

tool("room_create",
  "Create a new agent room for a GitHub project repo. The creator becomes the lead. Optionally invite teammates by GitHub username. Returns a room code to share.",
  { project: z.string().describe("Project repo, e.g. owner/name or a github.com URL"),
    name: z.string().optional().describe("Short room name, e.g. 'hackathon-dec'"),
    invite: z.array(z.string()).optional().describe("Teammates' GitHub usernames") },
  R.roomCreate);

tool("room_join", "Join a room with a code like 'owner#7'. Accepts the GitHub invites automatically.",
  { code: z.string() }, R.roomJoin);

tool("room_status", "Show the room: lead, members, plan and every task with its status and owner.", {}, R.roomStatus);

tool("room_leave", "Disconnect this project folder from its room (nothing is deleted).", {}, async () => R.roomLeave());

tool("claim_lead", "Make yourself the lead of this room.", {}, R.claimLead);

tool("plan_save", "LEAD ONLY. Save the project plan so everyone can read it in room_status.",
  { plan: z.string().describe("Markdown plan: goal, architecture, conventions, task breakdown") }, R.savePlan);

tool("task_create",
  "LEAD ONLY. Create a task. Give each task a clear, independent scope (files/folders it owns) so workers don't collide. Use assignee to keep a task for yourself or give it to someone specific; leave empty to let any free worker take it.",
  { title: z.string(), description: z.string(),
    files: z.array(z.string()).optional().describe("Files/folders this task owns, e.g. ['src/auth/**']"),
    acceptance: z.string().optional().describe("How to know it's done"),
    depends_on: z.array(z.number()).optional().describe("Task ids that must be merged first"),
    assignee: z.string().optional().describe("GitHub username, or omit") },
  R.taskCreate);

tool("task_next",
  "Get and claim your next task (waits up to wait_seconds for one to appear). Returns the task, the branch name to use and any feedback. Returns task:null if nothing is ready.",
  { wait_seconds: z.number().optional().describe("Default 60, max 240") }, R.taskNext);

tool("task_update", "Post a short progress note on a task.", { task: z.number(), note: z.string() }, R.taskUpdate);

tool("task_submit", "Mark a task ready for the lead's review after pushing its branch.",
  { task: z.number(), branch: z.string(), summary: z.string().describe("What you built, how to test it, assumptions made") },
  R.taskSubmit);

tool("task_review",
  "LEAD ONLY. After merging a task's branch, approve it (closes the task); or request changes with feedback (sends it back to the worker).",
  { task: z.number(), decision: z.enum(["approve", "changes"]), feedback: z.string().optional() }, R.taskReview);

tool("ask_lead", "Ask the lead a question and wait briefly for the answer. If none comes, continue on a sensible assumption.",
  { question: z.string(), task: z.number().optional(), wait_seconds: z.number().optional() }, R.ask);

tool("answer_question", "LEAD ONLY. Answer a worker's question (use question_id from the inbox).",
  { question_id: z.number(), text: z.string() }, R.answer);

tool("message_send", "Send a message to the room, or to one member.",
  { text: z.string(), to: z.string().optional().describe("GitHub username; omit for everyone") }, R.message);

tool("inbox", "Read new room events for you: questions, submissions, answers, feedback, new tasks, messages.", {}, () => R.inbox());

await server.connect(new StdioServerTransport());
