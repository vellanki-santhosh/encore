import "dotenv/config";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createDatabase } from "./database.js";

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;
if (
  !email ||
  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
  !password ||
  password.length < 12
) {
  throw new Error("Set ADMIN_EMAIL and an ADMIN_PASSWORD with at least 12 characters");
}

const database = createDatabase(
  process.env.DB_FILE ?? fileURLToPath(new URL("../data/events.sqlite", import.meta.url)),
);
try {
  const existing = database.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) throw new Error("An account with ADMIN_EMAIL already exists");

  const name = process.env.ADMIN_NAME?.trim() || "Event administrator";
  database
    .prepare(
      "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)",
    )
    .run(randomUUID(), name, email, await bcrypt.hash(password, 12), new Date().toISOString());
  console.log(`Seeded administrator account for ${email}`);
} finally {
  database.close();
}
