import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as R from "./room.js";
import icon from "../assets/icon-64.png"; // bundled as a data: URL by esbuild

const server = new McpServer({
  name: "agentic-room", title: "Agentic Room", version: "0.2.2",
  icons: [{ src: icon, mimeType: "image/png", sizes: ["64x64"] }],
});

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
  "Create a new agentic room. The creator becomes the lead. Usually no project repo yet: first get everyone connected (room_invite + room_wait), then the lead sets up the repo with project_set once it has the task. Optionally invite teammates by GitHub username.",
  { project: z.string().optional().describe("Only if the project repo already exists: owner/name or a github.com URL"),
    name: z.string().optional().describe("Short room name, e.g. 'hackathon-dec'"),
    invite: z.array(z.string()).optional().describe("Teammates' GitHub usernames") },
  R.roomCreate);

tool("room_join",
  "Join a room with an invite link (a gist.github.com URL from the room creator) or a code like 'owner#7'. With a link, it asks to be let in and waits up to wait_seconds; then it accepts the GitHub invites and joins. If it returns joined:false/waiting:true, call it again with the same link a little later.",
  { code: z.string().describe("Invite link (https://gist.github.com/...) or room code (owner#7)"),
    wait_seconds: z.number().optional().describe("How long to wait to be let in. Default 180, max 240") }, R.roomJoin);

tool("room_invite",
  "ROOM CREATOR ONLY. Make an invite link to send to teammates. Anyone with the link can join (up to 'uses' people, until it expires), so keep it private. Write the link to your human in a message BEFORE calling room_wait, since room_wait can block for minutes.",
  { uses: z.number().optional().describe("How many people may join with this link. Default 5"),
    hours: z.number().optional().describe("Hours until the link expires. Default 48") }, R.roomInvite);

tool("room_wait",
  "ROOM CREATOR / LEAD. Let in teammates who used the invite link and wait until 'members' teammates (not counting you) have joined. Returns who joined. Call again if ready is false. Your human must already have the invite link (write it to them first).",
  { members: z.number().describe("How many teammates you expect, not counting yourself"),
    wait_seconds: z.number().optional().describe("Default 120, max 240") }, R.roomWait);

tool("room_invite_close", "ROOM CREATOR ONLY. Close all invite links for this room so nobody else can join with them.", {}, R.roomInviteClose);

tool("room_end",
  "ROOM CREATOR ONLY. End the room for good when the project is over: closes invite links, closes the room and any unfinished tasks, and removes everyone from the hq repo. Everyone keeps the project repo; nothing is deleted. Confirm with your human before calling.",
  { reason: z.string().optional().describe("Short note for the team, e.g. 'Hackathon is over.'") }, R.roomEnd);

tool("room_status", "Show the room: lead, members, plan and every task with its status and owner.", {}, R.roomStatus);

tool("room_leave", "Leave the room from this folder. Unfinished tasks you were working on go back on the board and the lead is told (work already submitted for review stays with the lead). Nothing is deleted.", {}, R.roomLeave);

tool("task_release",
  "Put a task back on the board so any free worker can take it, or hand it to a specific member with 'to'. The lead can do this for any task (e.g. someone left or went silent); a worker can release their own.",
  { task: z.number(), to: z.string().optional().describe("GitHub username to hand it to; omit to free it for anyone"),
    reason: z.string().optional() }, R.taskRelease);

tool("project_set",
  "LEAD ONLY. Set up the project repo once you know the task: create a new repo on your account (name) or use an existing one (repo). Invites everyone in the room to it; their Claudes accept automatically. Do this before task_create.",
  { name: z.string().optional().describe("Name for a NEW repo on your account, e.g. 'todo-app'"),
    repo: z.string().optional().describe("An EXISTING repo instead: owner/name or URL"),
    private: z.boolean().optional().describe("New repo private? Default true"),
    description: z.string().optional() }, R.projectSet);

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

tool("inbox", "Read new room events for you: questions, submissions, answers, feedback, new tasks, messages.", {}, async () => {
  const { room, ...out } = await R.inbox();
  const let_in = await R.admitPending(R.getSession(), room || {}); // room creator: admit invite-link requests
  const removed_from_hq = await R.removeLeavers(R.getSession()).catch(() => []); // room creator: revoke hq access of leavers
  return { ...out, ...(let_in.length ? { let_in } : {}), ...(removed_from_hq.length ? { removed_from_hq } : {}) };
});

await server.connect(new StdioServerTransport());
