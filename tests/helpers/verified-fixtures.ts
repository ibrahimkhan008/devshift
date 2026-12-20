import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Synthetic homes for the Codex / OpenCode / Claude Code adapters, matching
 * the layouts verified on live installs (schemas trimmed to what the
 * adapters read; content is minimal but structurally faithful).
 */

function sqliteWith(dbPath: string, ddl: string): DatabaseSync {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode=WAL");
  db.exec(ddl);
  return db;
}

export function createCodexHome(home: string): string {
  const root = path.join(home, ".codex");
  const thread = sqliteWith(
    path.join(root, "thread_history_1.sqlite"),
    `CREATE TABLE thread_turns (id text primary key, cwd text);
     CREATE TABLE thread_items (id text primary key, kind text);`,
  );
  thread.prepare("INSERT INTO thread_turns (id, cwd) VALUES (?, ?)").run("t1", "C:\\old\\proj");
  thread.prepare("INSERT INTO thread_items (id, kind) VALUES (?, ?)").run("i1", "message");
  thread.close();

  const state = sqliteWith(
    path.join(root, "state_5.sqlite"),
    `CREATE TABLE threads (id text primary key, cwd text, rollout_path text);
     CREATE TABLE projects (id text primary key, name text);
     CREATE TABLE project_roots (project_id text, position integer, path text);`,
  );
  state.prepare("INSERT INTO projects (id, name) VALUES (?, ?)").run("p1", "proj");
  state
    .prepare("INSERT INTO threads (id, cwd, rollout_path) VALUES (?, ?, ?)")
    .run("th1", "C:\\old\\proj", "C:\\old\\.codex\\sessions\\x.jsonl");
  state.prepare("INSERT INTO project_roots (project_id, position, path) VALUES (?, ?, ?)").run(
    "p1",
    0,
    "C:\\old\\proj",
  );
  state.close();

  for (const name of ["goals_1.sqlite", "memories_1.sqlite", "queue_1.sqlite"]) {
    const db = sqliteWith(path.join(root, name), "CREATE TABLE marker (id text primary key);");
    db.prepare("INSERT INTO marker (id) VALUES (?)").run("m");
    db.close();
  }

  fs.mkdirSync(path.join(root, "sessions", "2026", "12", "21"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "sessions", "2026", "12", "21", "rollout-a.jsonl"),
    '{"cwd":"C:\\\\old\\\\proj"}\n',
  );
  fs.mkdirSync(path.join(root, "skills", "demo"), { recursive: true });
  fs.writeFileSync(path.join(root, "skills", "demo", "SKILL.md"), "# demo\n");
  fs.writeFileSync(path.join(root, "config.toml"), '[projects."C:\\old\\proj"]\ntrust = "full"\n');
  fs.writeFileSync(path.join(root, "history.jsonl"), '{"text":"cd C:\\\\old\\\\proj"}\n');
  fs.writeFileSync(path.join(root, "session_index.jsonl"), "{}\n");
  fs.writeFileSync(path.join(root, "auth.json"), '{"token":"secret"}');
  fs.mkdirSync(path.join(root, "packages", "dl"), { recursive: true });
  fs.writeFileSync(path.join(root, "packages", "dl", "pkg.bin"), "binary");
  return root;
}

export function createOpencodeHome(home: string, sessions = 2): string {
  const share = path.join(home, ".local", "share", "opencode");
  const config = path.join(home, ".config", "opencode");
  fs.mkdirSync(config, { recursive: true });

  const main = sqliteWith(
    path.join(share, "opencode.db"),
    `CREATE TABLE session (id text primary key, directory text, path text, title text);
     CREATE TABLE message (id text primary key, session_id text, data text);
     CREATE TABLE part (id text primary key, message_id text, data text);
     CREATE TABLE project (id text primary key, name text);
     CREATE TABLE project_directory (project_id text, directory text);
     CREATE TABLE credential (id text primary key, data text);`,
  );
  for (let i = 0; i < sessions; i++) {
    main
      .prepare("INSERT INTO session (id, directory, path, title) VALUES (?, ?, ?, ?)")
      .run(`s${i}`, "C:\\old\\proj", "C:\\old\\proj", `Session ${i}`);
  }
  main.prepare("INSERT INTO project (id, name) VALUES (?, ?)").run("p1", "proj");
  main
    .prepare("INSERT INTO project_directory (project_id, directory) VALUES (?, ?)")
    .run("p1", "C:\\old\\proj");
  main.prepare("INSERT INTO credential (id, data) VALUES (?, ?)").run("c1", "provider-secret");
  main.close();

  const dash = sqliteWith(path.join(share, "opencode-.db"), "CREATE TABLE credential (id text primary key, data text);");
  dash.prepare("INSERT INTO credential (id, data) VALUES (?, ?)").run("c2", "workspace-secret");
  dash.close();

  fs.writeFileSync(path.join(share, "auth.json"), '{"token":"secret"}');
  fs.mkdirSync(path.join(share, "snapshot"), { recursive: true });
  fs.writeFileSync(path.join(share, "snapshot", "f.txt"), "snap");
  fs.mkdirSync(path.join(share, "storage"), { recursive: true });
  fs.writeFileSync(path.join(share, "storage", "x.json"), '{"p":"C:\\\\old\\\\proj"}');
  fs.mkdirSync(path.join(share, "log"), { recursive: true });
  fs.writeFileSync(path.join(share, "log", "a.log"), "log");

  fs.writeFileSync(path.join(config, "opencode.json"), '{"model":"x","dir":"C:\\\\old\\\\proj"}');
  fs.writeFileSync(path.join(config, "AGENTS.md"), "# agents\n");
  fs.writeFileSync(path.join(config, "service.json"), '{"secret":"rotate-me"}');
  fs.mkdirSync(path.join(config, "skills", "demo"), { recursive: true });
  fs.writeFileSync(path.join(config, "skills", "demo", "SKILL.md"), "# demo\n");
  return share;
}

export function createClaudeHome(home: string, transcripts = 2): string {
  const root = path.join(home, ".claude");
  const projects = path.join(root, "projects", "C--old--proj");
  fs.mkdirSync(projects, { recursive: true });
  for (let i = 0; i < transcripts; i++) {
    fs.writeFileSync(
      path.join(projects, `session-${i}.jsonl`),
      JSON.stringify({ type: "user", cwd: "C:\\old\\proj", message: `hi ${i}` }) + "\n",
    );
  }
  fs.mkdirSync(path.join(root, "skills", "demo"), { recursive: true });
  fs.writeFileSync(path.join(root, "skills", "demo", "SKILL.md"), "# demo\n");
  fs.mkdirSync(path.join(root, "todos"), { recursive: true });
  fs.writeFileSync(path.join(root, "todos", "t1.json"), "{}");
  fs.writeFileSync(path.join(root, ".credentials.json"), '{"token":"secret"}');
  fs.writeFileSync(
    path.join(home, ".claude.json"),
    JSON.stringify({ mcpServers: {}, projects: { "C:\\old\\proj": {} } }),
  );
  return root;
}
