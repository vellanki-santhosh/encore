import bcrypt from "bcryptjs";
import cors from "cors";
import express, {
  type ErrorRequestHandler,
  type Request,
  type RequestHandler,
} from "express";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { ZodError } from "zod";
import type { Database } from "./database.js";
import type { AuthUser, UserRole } from "./types.js";
import {
  eventSchema,
  eventUpdateSchema,
  loginSchema,
  registerSchema,
  seatsSchema,
  ticketsSchema,
} from "./validation.js";

class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function isUniqueConstraint(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "SQLITE_CONSTRAINT_UNIQUE"
  );
}

interface EventRecord {
  id: string;
  eventCode: string;
  name: string;
  venue: string;
  category: string;
  startsAt: string;
  price: number;
  seatsAvailable: number;
  createdAt: string;
}

const eventSelect = `
  SELECT id, event_code AS eventCode, name, venue, category,
         starts_at AS startsAt, price, seats_available AS seatsAvailable,
         created_at AS createdAt
  FROM events
`;

function currentUser(request: Request): AuthUser {
  if (!request.user) throw new HttpError(401, "Authentication required");
  return request.user;
}

function createAuthMiddleware(database: Database, secret: string): RequestHandler {
  return (request, _response, next) => {
    const header = request.header("authorization");
    const token = header?.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token) return next(new HttpError(401, "A bearer token is required"));

    let payload: jwt.JwtPayload | string;
    try {
      payload = jwt.verify(token, secret);
    } catch (error) {
      if (error instanceof jwt.JsonWebTokenError) {
        return next(new HttpError(401, "Invalid or expired authentication token"));
      }
      return next(error);
    }
    if (typeof payload === "string" || typeof payload.sub !== "string") {
      return next(new HttpError(401, "Invalid authentication token"));
    }

    const row = database
      .prepare("SELECT id, name, email, role FROM users WHERE id = ?")
      .get(payload.sub) as AuthUser | undefined;
    if (!row) return next(new HttpError(401, "Authentication account no longer exists"));
    request.user = row;
    return next();
  };
}

function requireAdmin(request: Request): AuthUser {
  const user = currentUser(request);
  if (user.role !== "admin") throw new HttpError(403, "Administrator access required");
  return user;
}

function getEvent(database: Database, id: string): EventRecord {
  const event = database.prepare(`${eventSelect} WHERE id = ?`).get(id) as
    | EventRecord
    | undefined;
  if (!event) throw new HttpError(404, "Event not found");
  return event;
}

function parseDateQuery(value: unknown, label: string): string | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  const date = new Date(
    label === "to" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? `${value}T23:59:59.999Z`
      : value,
  );
  if (Number.isNaN(date.getTime())) throw new HttpError(400, `${label} must be a valid date`);
  return date.toISOString();
}

function parsePriceQuery(value: unknown, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new HttpError(400, `${label} must be a non-negative number`);
  if (value.trim().length === 0) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new HttpError(400, `${label} must be a non-negative number`);
  }
  return parsed;
}

export function createApp(database: Database, jwtSecret: string) {
  const app = express();
  const authenticate = createAuthMiddleware(database, jwtSecret);
  app.use(cors());
  app.use(express.json({ limit: "32kb" }));

  app.post("/api/auth/register", async (request, response) => {
    const input = registerSchema.parse(request.body);
    const email = input.email.toLowerCase();
    const existing = database.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (existing) throw new HttpError(409, "An account with this email already exists");

    const user: AuthUser = {
      id: randomUUID(),
      name: input.name,
      email,
      role: "attendee",
    };
    const passwordHash = await bcrypt.hash(input.password, 12);
    try {
      database
        .prepare(
          "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(user.id, user.name, user.email, passwordHash, user.role, new Date().toISOString());
    } catch (error) {
      if (isUniqueConstraint(error)) {
        throw new HttpError(409, "An account with this email already exists");
      }
      throw error;
    }

    const token = jwt.sign({ role: user.role }, jwtSecret, {
      subject: user.id,
      expiresIn: "2h",
    });
    response.status(201).json({ token, user });
  });

  app.post("/api/auth/login", async (request, response) => {
    const input = loginSchema.parse(request.body);
    const row = database
      .prepare("SELECT id, name, email, password_hash AS passwordHash, role FROM users WHERE email = ?")
      .get(input.email.toLowerCase()) as
      | (AuthUser & { passwordHash: string })
      | undefined;
    if (!row || !(await bcrypt.compare(input.password, row.passwordHash))) {
      throw new HttpError(401, "Email or password is incorrect");
    }

    const user: AuthUser = {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role as UserRole,
    };
    const token = jwt.sign({ role: user.role }, jwtSecret, {
      subject: user.id,
      expiresIn: "2h",
    });
    response.json({ token, user });
  });

  app.get("/api/events/search", authenticate, (request, response) => {
    const clauses = ["starts_at > ?"];
    const parameters: (string | number)[] = [new Date().toISOString()];
    const filters = [
      ["name", request.query.name],
      ["venue", request.query.venue],
      ["category", request.query.category],
    ] as const;
    for (const [field, value] of filters) {
      if (typeof value === "string" && value.trim()) {
        clauses.push(`${field} LIKE ? COLLATE NOCASE`);
        parameters.push(`%${value.trim()}%`);
      }
    }

    const from = parseDateQuery(request.query.from, "from");
    const to = parseDateQuery(request.query.to, "to");
    if (from) {
      clauses.push("starts_at >= ?");
      parameters.push(from);
    }
    if (to) {
      clauses.push("starts_at <= ?");
      parameters.push(to);
    }
    const minPrice = parsePriceQuery(request.query.minPrice, "minPrice");
    const maxPrice = parsePriceQuery(request.query.maxPrice, "maxPrice");
    if (minPrice !== undefined) {
      clauses.push("price >= ?");
      parameters.push(minPrice);
    }
    if (maxPrice !== undefined) {
      clauses.push("price <= ?");
      parameters.push(maxPrice);
    }
    if (from && to && from > to) throw new HttpError(400, "from must be earlier than to");
    if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
      throw new HttpError(400, "minPrice must not exceed maxPrice");
    }

    const events = database
      .prepare(`${eventSelect} WHERE ${clauses.join(" AND ")} ORDER BY starts_at ASC`)
      .all(...parameters);
    response.json(events);
  });

  app.get("/api/events", authenticate, (_request, response) => {
    const events = database
      .prepare(`${eventSelect} WHERE starts_at > ? ORDER BY starts_at ASC`)
      .all(new Date().toISOString());
    response.json(events);
  });

  app.post("/api/events", authenticate, (request, response) => {
    requireAdmin(request);
    const input = eventSchema.parse(request.body);
    const duplicate = database
      .prepare("SELECT id FROM events WHERE event_code = ? COLLATE NOCASE")
      .get(input.eventCode);
    if (duplicate) throw new HttpError(409, "An event with this event code already exists");

    const id = randomUUID();
    const createdAt = new Date().toISOString();
    try {
      database
        .prepare(
          "INSERT INTO events (id, event_code, name, venue, category, starts_at, price, seats_available, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          id,
          input.eventCode,
          input.name,
          input.venue,
          input.category,
          input.startsAt,
          input.price,
          input.seatsAvailable,
          createdAt,
        );
    } catch (error) {
      if (isUniqueConstraint(error)) {
        throw new HttpError(409, "An event with this event code already exists");
      }
      throw error;
    }
    response.status(201).json(getEvent(database, id));
  });

  app.put("/api/events/:id", authenticate, (request, response) => {
    requireAdmin(request);
    const input = eventUpdateSchema.parse(request.body);
    getEvent(database, request.params.id);
    if (input.eventCode) {
      const duplicate = database
        .prepare("SELECT id FROM events WHERE event_code = ? COLLATE NOCASE AND id != ?")
        .get(input.eventCode, request.params.id);
      if (duplicate) throw new HttpError(409, "An event with this event code already exists");
    }

    const columns: Record<string, string> = {
      eventCode: "event_code",
      name: "name",
      venue: "venue",
      category: "category",
      startsAt: "starts_at",
      price: "price",
      seatsAvailable: "seats_available",
    };
    const entries = Object.entries(input);
    try {
      database
        .prepare(
          `UPDATE events SET ${entries.map(([key]) => `${columns[key]} = ?`).join(", ")} WHERE id = ?`,
        )
        .run(
          ...entries.map(([key, value]) => (key === "eventCode" ? String(value).toUpperCase() : value)),
          request.params.id,
        );
    } catch (error) {
      if (isUniqueConstraint(error)) {
        throw new HttpError(409, "An event with this event code already exists");
      }
      throw error;
    }
    response.json(getEvent(database, request.params.id));
  });

  app.delete("/api/events/:id", authenticate, (request, response) => {
    requireAdmin(request);
    getEvent(database, request.params.id);
    const bookingCount = database
      .prepare("SELECT COUNT(*) AS count FROM bookings WHERE event_id = ?")
      .get(request.params.id) as { count: number };
    if (bookingCount.count > 0) {
      throw new HttpError(409, "Events with booking history cannot be deleted");
    }
    database.prepare("DELETE FROM events WHERE id = ?").run(request.params.id);
    response.status(204).end();
  });

  app.post("/api/events/:id/add-seats", authenticate, (request, response) => {
    requireAdmin(request);
    const { seats } = seatsSchema.parse(request.body);
    getEvent(database, request.params.id);
    database
      .prepare("UPDATE events SET seats_available = seats_available + ? WHERE id = ?")
      .run(seats, request.params.id);
    response.json(getEvent(database, request.params.id));
  });

  app.post("/api/events/:id/book", authenticate, (request, response) => {
    const user = currentUser(request);
    const { tickets } = ticketsSchema.parse(request.body);
    const createBooking = database.transaction(() => {
      const event = getEvent(database, request.params.id);
      if (event.startsAt <= new Date().toISOString()) {
        throw new HttpError(400, "Tickets cannot be booked after the event has started");
      }
      if (tickets > event.seatsAvailable) {
        throw new HttpError(400, "Requested tickets exceed the available seats");
      }
      const now = new Date().toISOString();
      const booking = {
        id: randomUUID(),
        userId: user.id,
        eventId: event.id,
        tickets,
        totalPrice: Math.round(event.price * tickets * 100) / 100,
        bookedAt: now,
        status: "confirmed",
      };
      const update = database
        .prepare(
          "UPDATE events SET seats_available = seats_available - ? WHERE id = ? AND seats_available >= ?",
        )
        .run(tickets, event.id, tickets);
      if (update.changes !== 1) throw new HttpError(400, "Requested tickets exceed the available seats");
      database
        .prepare(
          "INSERT INTO bookings (id, user_id, event_id, tickets, total_price, booked_at, status) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          booking.id,
          booking.userId,
          booking.eventId,
          booking.tickets,
          booking.totalPrice,
          booking.bookedAt,
          booking.status,
        );
      return booking;
    });
    response.status(201).json(createBooking());
  });

  app.get("/api/bookings/me", authenticate, (request, response) => {
    const user = currentUser(request);
    const bookings = database
      .prepare(
        `SELECT b.id, b.event_id AS eventId, b.tickets, b.total_price AS totalPrice,
                b.booked_at AS bookedAt, b.status, e.event_code AS eventCode,
                e.name AS eventName, e.venue, e.category, e.starts_at AS startsAt,
                e.price AS currentPrice, e.seats_available AS seatsAvailable
         FROM bookings b JOIN events e ON e.id = b.event_id
         WHERE b.user_id = ? ORDER BY b.booked_at DESC`,
      )
      .all(user.id);
    response.json(bookings);
  });

  app.post("/api/bookings/:id/cancel", authenticate, (request, response) => {
    const user = currentUser(request);
    const cancelBooking = database.transaction(() => {
      const booking = database
        .prepare(
          "SELECT id, user_id AS userId, event_id AS eventId, tickets, status FROM bookings WHERE id = ?",
        )
        .get(request.params.id) as
        | {
            id: string;
            userId: string;
            eventId: string;
            tickets: number;
            status: string;
          }
        | undefined;
      if (!booking) throw new HttpError(404, "Booking not found");
      if (booking.userId !== user.id) throw new HttpError(403, "You can only cancel your own bookings");
      if (booking.status !== "confirmed") throw new HttpError(400, "Booking is already cancelled");
      const event = getEvent(database, booking.eventId);
      if (event.startsAt <= new Date().toISOString()) {
        throw new HttpError(400, "Bookings cannot be cancelled after the event has started");
      }

      database.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(booking.id);
      database
        .prepare("UPDATE events SET seats_available = seats_available + ? WHERE id = ?")
        .run(booking.tickets, booking.eventId);
      return { ...booking, status: "cancelled" };
    });
    response.json(cancelBooking());
  });

  const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
    if (error instanceof ZodError) {
      response.status(400).json({
        error: "Validation failed",
        details: error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      });
      return;
    }
    if (error instanceof HttpError) {
      response.status(error.status).json({ error: error.message });
      return;
    }
    if (error instanceof SyntaxError && "body" in error) {
      response.status(400).json({ error: "Request body contains invalid JSON" });
      return;
    }
    console.error("Unhandled API error", error);
    response.status(500).json({ error: "An unexpected server error occurred" });
  };
  app.use(errorHandler);
  return app;
}
