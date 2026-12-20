import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Build a synthetic Antigravity home matching the layout verified on a real
 * install: one SQLite database per conversation under
 * `.gemini/antigravity-cli/conversations/`, a summaries index whose
 * `workspace_uris` column stores URL-encoded `file:///c%3A/…` paths, brain
 * working dirs, skills and settings.
 */
export function createAntigravityHome(home: string, conversations = 2): string {
  const root = path.join(home, ".gemini");
  const cli = path.join(root, "antigravity-cli");
  fs.mkdirSync(path.join(cli, "conversations"), { recursive: true });
  fs.mkdirSync(path.join(root, "antigravity"), { recursive: true });
  fs.mkdirSync(path.join(root, "skills", "demo"), { recursive: true });
  fs.mkdirSync(path.join(cli, "brain", "conv-0", "scratch"), { recursive: true });
  fs.mkdirSync(path.join(cli, "mcp"), { recursive: true });

  fs.writeFileSync(path.join(root, "skills", "demo", "SKILL.md"), "# demo skill\n");
  fs.writeFileSync(
    path.join(cli, "settings.json"),
    JSON.stringify({ permissions: { allow: [`command(ls "C:\\Users\\old\\proj")`] } }),
  );
  fs.writeFileSync(
    path.join(cli, "history.jsonl"),
    [`{"text":"open C:\\\\Users\\\\old\\\\proj"}`, `{"text":"hello"}`].join("\n") + "\n",
  );
  fs.writeFileSync(path.join(cli, "brain", "conv-0", "scratch", "note.md"), "brain note\n");
  fs.writeFileSync(path.join(cli, "installation_id"), "machine-local-id");
  fs.mkdirSync(path.join(root, "bin"), { recursive: true });
  fs.writeFileSync(path.join(root, "bin", "agy.exe"), "binary"); // regenerable

  const encodedOld = "c%3A/Users/old/proj";

  const summaries = new DatabaseSync(path.join(cli, "conversation_summaries.db"));
  summaries.exec("PRAGMA journal_mode=WAL");
  summaries.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id text primary key, title text, preview text, step_count integer,
      last_modified_time integer, workspace_uris text, status text, source text,
      project_id text, agent_name text, parent_conversation_id text, nesting_depth integer,
      battle_id text, winning_conversation_id text, not_fully_idle integer, killed integer,
      last_user_input_time integer, last_user_input_step_index integer, app_data_dir text,
      raw_summary text, group_id text
    );
    CREATE TABLE conversation_parents (conversation_id text primary key, parent_id text);
  `);

  for (let i = 0; i < conversations; i++) {
    const id = `conv-${i}`;
    const conv = new DatabaseSync(path.join(cli, "conversations", `${id}.db`));
    conv.exec("PRAGMA journal_mode=WAL");
    conv.exec(`
      CREATE TABLE trajectory_meta (trajectory_id text primary key, cascade_id text, trajectory_type text, source text);
      CREATE TABLE steps (
        idx integer primary key, step_type text, status text, has_subtrajectory integer,
        metadata text, error_details text, permissions text, task_details text,
        render_info text, step_payload text, step_format text
      );
      CREATE TABLE gen_metadata (idx integer primary key, data text, size integer);
    `);
    conv.prepare("INSERT INTO trajectory_meta (trajectory_id, cascade_id, trajectory_type, source) VALUES (?, ?, ?, ?)").run(
      `traj-${i}`,
      `casc-${i}`,
      "default",
      "user",
    );
    conv.prepare("INSERT INTO steps (idx, step_type, status, metadata, step_payload, step_format) VALUES (?, ?, ?, ?, ?, ?)").run(
      0,
      "user_input",
      "done",
      JSON.stringify({ cwd: "C:\\Users\\old\\proj" }),
      JSON.stringify({ text: `hello ${i}` }),
      "json",
    );
    conv.close();

    summaries
      .prepare(
        "INSERT INTO conversation_summaries (conversation_id, title, preview, step_count, workspace_uris, status, source, project_id, app_data_dir) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        id,
        `Conversation ${i}`,
        "preview",
        1,
        JSON.stringify([`file:///${encodedOld}`]),
        "active",
        "cli",
        "C:\\Users\\old\\proj",
        path.join(home, ".gemini", "antigravity"),
      );
  }
  summaries.close();

  // The IDE hub keeps its own (empty-schema-ok) summaries DB.
  const hub = new DatabaseSync(path.join(root, "antigravity", "conversation_summaries.db"));
  hub.exec("PRAGMA journal_mode=WAL");
  hub.exec(`CREATE TABLE conversation_summaries (conversation_id text primary key, title text)`);
  hub.close();

  return root;
}
