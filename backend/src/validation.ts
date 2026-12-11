import { z } from "zod";

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

const startsAtSchema = z
  .string()
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());

export const eventSchema = z.object({
  eventCode: z.string().trim().min(2).max(32).transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  venue: z.string().trim().min(2).max(120),
  category: z.string().trim().min(2).max(60),
  startsAt: startsAtSchema,
  price: z
    .number()
    .finite()
    .min(0)
    .max(1_000_000)
    .refine(
      (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
      "Price can have at most two decimal places",
    ),
  seatsAvailable: z.number().int().min(0).max(1_000_000),
});

export const eventUpdateSchema = eventSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  "Provide at least one event field to update",
);

export const ticketsSchema = z.object({
  tickets: z.number().int().min(1).max(10_000),
});

export const seatsSchema = z.object({
  seats: z.number().int().min(1).max(1_000_000),
});
