export interface User {
  id: string;
  name: string;
  email: string;
  role: "attendee" | "admin";
}

export interface Event {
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

export interface Booking {
  id: string;
  eventId: string;
  tickets: number;
  totalPrice: number;
  bookedAt: string;
  status: "confirmed" | "cancelled";
  eventCode: string;
  eventName: string;
  venue: string;
  category: string;
  startsAt: string;
  currentPrice: number;
  seatsAvailable: number;
}

const apiBase = import.meta.env.VITE_API_URL ?? "/api";

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body) headers.set("Content-Type", "application/json");
  const token = localStorage.getItem("ticket-token");
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(`${apiBase}${path}`, { ...options, headers });
  const rawBody = await response.text();
  let payload: unknown;
  try {
    payload = rawBody ? JSON.parse(rawBody) : undefined;
  } catch {
    throw new Error(`The server returned an invalid response (${response.status})`);
  }
  if (!response.ok) {
    const errorMessage =
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : `Request failed (${response.status})`;
    throw new Error(errorMessage);
  }
  return payload as T;
}

export function saveSession(token: string, user: User) {
  localStorage.setItem("ticket-token", token);
  localStorage.setItem("ticket-user", JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem("ticket-token");
  localStorage.removeItem("ticket-user");
}

export function readSession(): { token: string; user: User } | null {
  const token = localStorage.getItem("ticket-token");
  const rawUser = localStorage.getItem("ticket-user");
  if (!token || !rawUser) return null;
  try {
    const user = JSON.parse(rawUser) as User;
    if (!user.id || !user.email || !user.name) return null;
    return { token, user };
  } catch {
    return null;
  }
}
