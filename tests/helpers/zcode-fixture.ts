import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Build a synthetic ZCode home matching the schema verified on a real
 * install (session/message/part/todo/permission/dwf_* WAL database).
 */
export function createZcodeHome(home: string, sessions = 3): string {
  const root = path.join(home, ".zcode");
  fs.mkdirSync(path.join(root, "cli", "db"), { recursive: true });
  fs.mkdirSync(path.join(root, "v2"), { recursive: true });
  fs.mkdirSync(path.join(root, "skills", "demo"), { recursive: true });
  fs.mkdirSync(path.join(root, "cli", "artifacts", "sess_test-1"), { recursive: true });

  fs.writeFileSync(path.join(root, "skills", "demo", "SKILL.md"), "# demo skill\n");
  fs.writeFileSync(path.join(root, "cli", "config.json"), JSON.stringify({ ok: true }));
  fs.writeFileSync(
    path.join(root, "v2", "credentials.json"),
    JSON.stringify({ token: "secret" }),
  );
  fs.writeFileSync(path.join(root, "cli", "artifacts", "sess_test-1", "blob.txt"), "artifact");

  const db = new DatabaseSync(path.join(root, "cli", "db", "db.sqlite"));
  db.exec("PRAGMA journal_mode=WAL");
  db.exec(`
    CREATE TABLE session (
      id text primary key, project_id text, workspace_id text, parent_id text,
      slug text, directory text, path text, title text, version text,
      time_created integer, time_updated integer,
      task_type text default 'interactive', owner_project_path text
    );
    CREATE TABLE message (
      id text primary key,
      session_id text references session(id) on delete cascade,
      time_created integer, time_updated integer, data text
    );
    CREATE TABLE part (
      id text primary key,
      message_id text references message(id) on delete cascade,
      session_id text, time_created integer, time_updated integer,
      data text, sequence integer
    );
    CREATE TABLE todo (
      session_id text, content text, status text, priority text, position integer,
      time_created integer, time_updated integer, primary key(session_id, position)
    );
    CREATE TABLE permission (
      project_id text primary key, time_created integer, time_updated integer, data text
    );
    CREATE TABLE dwf_run (id text primary key, cwd text, time_updated integer);
    CREATE TABLE input_history (id text primary key, project_id text, text text, time_created integer);
    CREATE TABLE session_entry (id text primary key, session_id text, type text, time_created integer);
  `);

  const now = Date.now();
  for (let i = 0; i < sessions; i++) {
    const sid = `sess_${i}`;
    const dir = path.join(home, "projects", `p${i}`);
    db.prepare(
      "INSERT INTO session (id, project_id, slug, directory, path, title, version, time_created, time_updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(sid, `proj_${i}`, `slug-${i}`, dir, dir, `Session ${i}`, "1.0.0", now, now);
    db.prepare(
      "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)",
    ).run(`msg_${i}`, sid, now, now, JSON.stringify({ role: "user" }));
    db.prepare(
      "INSERT INTO part (id, message_id, session_id, time_created, time_updated, data, sequence) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(`part_${i}`, `msg_${i}`, sid, now, now, JSON.stringify({ type: "text" }), 0);
  }
  db.prepare(
    "INSERT INTO permission (project_id, time_created, time_updated, data) VALUES (?, ?, ?, ?)",
  ).run(path.join(home, "projects", "p0"), now, now, "{}");
  db.prepare("INSERT INTO dwf_run (id, cwd, time_updated) VALUES (?, ?, ?)").run(
    "run1",
    path.join(home, "projects", "p0"),
    now,
  );
  db.close();
  return root;
}
