import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { createApp } from "./app.js";
import { createDatabase, type Database } from "./database.js";

describe("Event Ticket Booking API", () => {
  let database: Database;
  let app: ReturnType<typeof createApp>;
  let attendeeToken: string;
  let otherToken: string;
  let adminToken: string;

  beforeEach(async () => {
    database = createDatabase(":memory:");
    app = createApp(database, "test-secret");
    attendeeToken = await register("attendee@example.com");
    otherToken = await register("other@example.com");
    database
      .prepare(
        "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(
        randomUUID(),
        "Admin",
        "admin@example.com",
        bcrypt.hashSync("password123", 4),
        "admin",
        new Date().toISOString(),
      );
    const login = await request(app).post("/api/auth/login").send({
      email: "admin@example.com",
      password: "password123",
    });
    adminToken = login.body.token as string;
  });

  afterEach(() => database.close());

  async function register(email: string): Promise<string> {
    const response = await request(app).post("/api/auth/register").send({
      name: email.split("@")[0],
      email,
      password: "password123",
    });
    expect(response.status).toBe(201);
    return response.body.token as string;
  }

  async function createEvent(overrides: Record<string, unknown> = {}) {
    return request(app)
      .post("/api/events")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        eventCode: `EVT-${Math.random().toString(36).slice(2, 8)}`,
        name: "Summer Live",
        venue: "Central Hall",
        category: "concert",
        startsAt: "2030-07-12T19:00:00.000Z",
        price: 25,
        seatsAvailable: 4,
        ...overrides,
      });
  }

  it("does not allow public registration to assign the admin role", async () => {
    const response = await request(app).post("/api/auth/register").send({
      name: "Self Promoted",
      email: "self@example.com",
      password: "password123",
      role: "admin",
    });

    expect(response.status).toBe(201);
    expect(response.body.user.role).toBe("attendee");
  });

  it("rejects fractional and over-capacity bookings without changing inventory", async () => {
    const event = await createEvent();
    const eventId = event.body.id as string;

    const fractional = await request(app)
      .post(`/api/events/${eventId}/book`)
      .set("Authorization", `Bearer ${attendeeToken}`)
      .send({ tickets: 1.5 });
    const overCapacity = await request(app)
      .post(`/api/events/${eventId}/book`)
      .set("Authorization", `Bearer ${attendeeToken}`)
      .send({ tickets: 5 });

    expect(fractional.status).toBe(400);
    expect(overCapacity.status).toBe(400);
    const listed = await request(app)
      .get("/api/events")
      .set("Authorization", `Bearer ${attendeeToken}`);
    expect(listed.body[0].seatsAvailable).toBe(4);
  });

  it("keeps the booking price and restores seats only for its owner once", async () => {
    const event = await createEvent();
    const eventId = event.body.id as string;
    const bookingResponse = await request(app)
      .post(`/api/events/${eventId}/book`)
      .set("Authorization", `Bearer ${attendeeToken}`)
      .send({ tickets: 2 });
    expect(bookingResponse.status).toBe(201);
    expect(bookingResponse.body.totalPrice).toBe(50);

    await request(app)
      .put(`/api/events/${eventId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ price: 40 });

    const bookingId = bookingResponse.body.id as string;
    const denied = await request(app)
      .post(`/api/bookings/${bookingId}/cancel`)
      .set("Authorization", `Bearer ${otherToken}`);
    const cancelled = await request(app)
      .post(`/api/bookings/${bookingId}/cancel`)
      .set("Authorization", `Bearer ${attendeeToken}`);
    const cancelledAgain = await request(app)
      .post(`/api/bookings/${bookingId}/cancel`)
      .set("Authorization", `Bearer ${attendeeToken}`);

    expect(denied.status).toBe(403);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe("cancelled");
    expect(cancelledAgain.status).toBe(400);
    const listed = await request(app)
      .get("/api/events")
      .set("Authorization", `Bearer ${attendeeToken}`);
    expect(listed.body[0].seatsAvailable).toBe(4);
  });

  it("rejects duplicate event codes during create and update", async () => {
    const first = await createEvent({ eventCode: "DUP-1" });
    await createEvent({ eventCode: "DUP-2" });
    const duplicateCreate = await createEvent({ eventCode: "DUP-1" });
    const duplicateUpdate = await request(app)
      .put(`/api/events/${first.body.id as string}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ eventCode: "DUP-2" });

    expect(duplicateCreate.status).toBe(409);
    expect(duplicateUpdate.status).toBe(409);
  });

  it("protects event and booking endpoints and restricts administration", async () => {
    const event = await createEvent();
    const publicList = await request(app).get("/api/events");
    const attendeeCreate = await request(app)
      .post("/api/events")
      .set("Authorization", `Bearer ${attendeeToken}`)
      .send({ name: "Not allowed" });
    const attendeeAddSeats = await request(app)
      .post(`/api/events/${event.body.id as string}/add-seats`)
      .set("Authorization", `Bearer ${attendeeToken}`)
      .send({ seats: 2 });

    expect(publicList.status).toBe(401);
    expect(attendeeCreate.status).toBe(403);
    expect(attendeeAddSeats.status).toBe(403);
  });

  it("rejects booking after the event starts without changing seats", async () => {
    const event = await createEvent({ startsAt: "2000-01-01T19:00:00.000Z" });
    const booking = await request(app)
      .post(`/api/events/${event.body.id as string}/book`)
      .set("Authorization", `Bearer ${attendeeToken}`)
      .send({ tickets: 1 });
    const events = await request(app)
      .get("/api/events")
      .set("Authorization", `Bearer ${attendeeToken}`);

    expect(booking.status).toBe(400);
    expect(events.body).toHaveLength(0);
  });

  it("includes the full end date in date-range search and supports price filtering", async () => {
    await createEvent({
      eventCode: "RANGE-1",
      startsAt: "2030-07-12T19:00:00.000Z",
      price: 25,
    });
    const response = await request(app)
      .get("/api/events/search?from=2030-07-12&to=2030-07-12&minPrice=20&maxPrice=30")
      .set("Authorization", `Bearer ${attendeeToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(1);
    expect(response.body[0].eventCode).toBe("RANGE-1");
  });

  it("adds seats only for admins and prevents cancellation after the event starts", async () => {
    const event = await createEvent();
    const booking = await request(app)
      .post(`/api/events/${event.body.id as string}/book`)
      .set("Authorization", `Bearer ${attendeeToken}`)
      .send({ tickets: 1 });
    const update = await request(app)
      .put(`/api/events/${event.body.id as string}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ startsAt: "2000-01-01T19:00:00.000Z" });
    const cancellation = await request(app)
      .post(`/api/bookings/${booking.body.id as string}/cancel`)
      .set("Authorization", `Bearer ${attendeeToken}`);
    const addSeats = await request(app)
      .post(`/api/events/${event.body.id as string}/add-seats`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ seats: 3 });

    expect(update.status).toBe(200);
    expect(cancellation.status).toBe(400);
    expect(addSeats.body.seatsAvailable).toBe(6);
  });

  it("calculates booking totals to the nearest cent", async () => {
    const event = await createEvent({ price: 19.99 });
    const booking = await request(app)
      .post(`/api/events/${event.body.id as string}/book`)
      .set("Authorization", `Bearer ${attendeeToken}`)
      .send({ tickets: 3 });

    expect(booking.body.totalPrice).toBe(59.97);
  });

  it("returns a conflict when concurrent registrations use the same email", async () => {
    const registerPayload = {
      name: "Racing Signup",
      email: "racing@example.com",
      password: "password123",
    };
    const responses = await Promise.all([
      request(app).post("/api/auth/register").send(registerPayload),
      request(app).post("/api/auth/register").send(registerPayload),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
  });
});
